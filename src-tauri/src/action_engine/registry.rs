//! WP-AE-06 / WP-AE-07 / WP-AE-08 · 统一应用动作注册表（ActionRegistry）与本地确定性检索。
//!
//! 承接 A-SYS-I-P-01 §3.10（TERM-SYS-006 ActionRegistry / BR-SYS-DATA-010）与
//! A-SYS-I-P-02 §5.3（BR-SYS-VERIFY-003）：
//! - 合并所有后端 `ActionProvider` 自注册动作与前端 `FrontendUi` 静态动作表；
//! - 维护前端经 `sys_sync_ui_action_availability` 上报的实时挂载态；
//! - 提供 100% 本地确定性中英文分词检索（< 5ms，零云端依赖）。

use crate::action_engine::handles::{
    ActionHandler, S0ReadFn, S1ReversibleFn, S2ProposalFn, S3DecisionFn,
};
use crate::action_engine::spec::{
    ActionCatalogEntry, ActionDomain, ActionRuntime, AppActionSpec, SideEffectTier,
    UiActionAvailabilitySyncV1,
};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::RwLock;

/// 并行任务零耦合接入 Trait：任何业务模块实现本 Trait 并注册进 `ActionRegistry`，
/// 即可自动获得 `discover_actions` 可发现性与 `ActionPolicyEngine` 分级授权，零修改 `ag/` 调度。
pub trait ActionProvider: Send + Sync {
    fn provider_id(&self) -> &'static str;
    fn register_actions(&self, registry: &mut ActionRegistry) -> Result<(), String>;
}

#[derive(Clone)]
pub struct RegisteredAction {
    pub spec: AppActionSpec,
    pub handler: ActionHandler,
}

/// 统一应用动作注册表（TERM-SYS-006 ActionRegistry）。
#[derive(Default)]
pub struct ActionRegistry {
    actions: BTreeMap<String, RegisteredAction>,
}

impl ActionRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    fn insert_checked(
        &mut self,
        spec: AppActionSpec,
        handler: ActionHandler,
    ) -> Result<(), String> {
        let id = spec.action_id.trim();
        if id.is_empty() {
            return Err("action_id 不能为空".to_string());
        }
        if self.actions.contains_key(id) {
            return Err(format!("重复注册 action_id: `{id}`"));
        }
        if !handler.matches_tier(spec.effect_tier) {
            return Err(format!(
                "action `{id}` 声明的 effect_tier ({}) 与编译期句柄不匹配（违反 X-FORBID-013）",
                spec.effect_tier.as_str()
            ));
        }
        self.actions
            .insert(id.to_string(), RegisteredAction { spec, handler });
        Ok(())
    }

    /// 注册 `S0_PureRead` 后端动作（编译期强制绑定 `S0ReadHandle`）。
    pub fn register_s0(&mut self, mut spec: AppActionSpec, handler: S0ReadFn) -> Result<(), String> {
        spec.runtime = ActionRuntime::BackendRust;
        spec.effect_tier = SideEffectTier::S0PureRead;
        spec.reversible = true;
        self.insert_checked(spec, ActionHandler::S0Read(handler))
    }

    /// 注册 `S1_ReversibleLocal` 后端动作（编译期强制绑定 `S1ReversibleHandle`）。
    pub fn register_s1(
        &mut self,
        mut spec: AppActionSpec,
        handler: S1ReversibleFn,
    ) -> Result<(), String> {
        spec.runtime = ActionRuntime::BackendRust;
        spec.effect_tier = SideEffectTier::S1ReversibleLocal;
        spec.reversible = true;
        self.insert_checked(spec, ActionHandler::S1Reversible(handler))
    }

    /// 注册 `S2_ContentProposal` 后端动作（编译期强制绑定 `S2ProposalHandle`）。
    pub fn register_s2(
        &mut self,
        mut spec: AppActionSpec,
        handler: S2ProposalFn,
    ) -> Result<(), String> {
        spec.runtime = ActionRuntime::BackendRust;
        spec.effect_tier = SideEffectTier::S2ContentProposal;
        spec.reversible = true;
        self.insert_checked(spec, ActionHandler::S2Proposal(handler))
    }

    /// 注册 `S3_DestructiveOrExternal` 后端动作（编译期强制绑定 `S3DecisionHandle`）。
    pub fn register_s3(
        &mut self,
        mut spec: AppActionSpec,
        handler: S3DecisionFn,
    ) -> Result<(), String> {
        spec.runtime = ActionRuntime::BackendRust;
        spec.effect_tier = SideEffectTier::S3DestructiveOrExternal;
        self.insert_checked(spec, ActionHandler::S3Decision(handler))
    }

    /// 注册前端 `FrontendUi` 动作（仅允许 S0/S1 纯视图、导航与导览，经 `UiAgentBridge` 转发）。
    pub fn register_frontend_ui(
        &mut self,
        mut spec: AppActionSpec,
        ui_command_id: impl Into<String>,
    ) -> Result<(), String> {
        spec.runtime = ActionRuntime::FrontendUi;
        if !matches!(
            spec.effect_tier,
            SideEffectTier::S0PureRead | SideEffectTier::S1ReversibleLocal
        ) {
            return Err(format!(
                "FrontendUi 动作 `{}` 仅允许 S0_PureRead 或 S1_ReversibleLocal（X-FORBID-012）",
                spec.action_id
            ));
        }
        spec.reversible = true;
        self.insert_checked(
            spec,
            ActionHandler::FrontendUi {
                ui_command_id: ui_command_id.into(),
            },
        )
    }

    /// 注册 `GuideOnly` 受保护导览条目（如账号/订阅/密钥设置：可发现可带路，绝不执行）。
    pub fn register_guide_only(&mut self, mut spec: AppActionSpec) -> Result<(), String> {
        spec.runtime = ActionRuntime::GuideOnly;
        spec.effect_tier = SideEffectTier::S0PureRead;
        spec.reversible = true;
        self.insert_checked(spec, ActionHandler::GuideOnly)
    }

    pub fn register_provider(&mut self, provider: &dyn ActionProvider) -> Result<(), String> {
        provider.register_actions(self)
    }

    pub fn get(&self, action_id: &str) -> Option<&RegisteredAction> {
        self.actions.get(action_id)
    }

    pub fn len(&self) -> usize {
        self.actions.len()
    }

    pub fn is_empty(&self) -> bool {
        self.actions.is_empty()
    }

    pub fn all_specs(&self) -> Vec<&AppActionSpec> {
        self.actions.values().map(|a| &a.spec).collect()
    }

    /**
     * @GOV
     * codes:    BR-SYS-DATA-010-QUERY-SYS-SYS-ACTION-BUS-004
     * type:     QUERY
     * chain:    SYS-ACTION-BUS
     * rules:    BR-SYS-DATA-010
     * term_ref: TERM-SYS-006
     * boundary: in=DiscoveryQueryDomainFilterAndUiAvailabilitySnapshot | out=DeterministicTopKActionCatalogEntriesWithRealMountedState | does_not=call_cloud_api_or_execute_action
     */
    /// 本地确定性中英文分词检索：按动作 ID、关键词、摘要与域加权排序返回 Top-K。
    pub fn discover(
        &self,
        query: &str,
        domain: Option<ActionDomain>,
        include_guide_only: bool,
        limit: usize,
        ui_availability: Option<&UiAvailabilitySnapshot>,
    ) -> Vec<ActionCatalogEntry> {
        let clamped_limit = limit.clamp(1, 8);
        let q_lower = query.trim().to_ascii_lowercase();
        let tokens = tokenize_bilingual(&q_lower);

        let mut scored: Vec<(u32, ActionCatalogEntry)> = Vec::new();
        for registered in self.actions.values() {
            let spec = &registered.spec;
            if let Some(d) = domain {
                if spec.domain != d {
                    continue;
                }
            }
            if !include_guide_only && spec.runtime == ActionRuntime::GuideOnly {
                continue;
            }

            let score = score_action(spec, &q_lower, &tokens, domain.is_some());
            if !q_lower.is_empty() && score == 0 {
                continue;
            }

            let mounted = is_action_mounted(registered, ui_availability);
            scored.push((
                score,
                ActionCatalogEntry {
                    action_id: spec.action_id.clone(),
                    domain: spec.domain,
                    runtime: spec.runtime,
                    summary: spec.summary.clone(),
                    effect_tier: spec.effect_tier,
                    reversible: spec.reversible,
                    mounted,
                    policy_hint: spec.effect_tier.policy_hint(spec.runtime).to_string(),
                    params_schema: spec.params_schema.clone(),
                    example_args: spec.example_args.clone(),
                    ui_anchor: spec.ui_anchor.clone(),
                    follow_up_action_ids: spec.follow_up_action_ids.clone(),
                    score,
                },
            ));
        }

        // 确定性排序：得分降序，同分按 action_id 升序。
        scored.sort_by(|(sa, a), (sb, b)| sb.cmp(sa).then_with(|| a.action_id.cmp(&b.action_id)));
        scored
            .into_iter()
            .take(clamped_limit)
            .map(|(_, entry)| entry)
            .collect()
    }
}

/// 前端挂载可用性只读快照。
#[derive(Debug, Clone, Default)]
pub struct UiAvailabilitySnapshot {
    pub has_synced: bool,
    pub revision: u64,
    pub mounted_action_ids: BTreeSet<String>,
    pub mounted_anchors: BTreeSet<String>,
}

impl UiAvailabilitySnapshot {
    pub fn apply_sync(&mut self, sync: UiActionAvailabilitySyncV1) {
        if self.has_synced && sync.revision < self.revision {
            return;
        }
        self.has_synced = true;
        self.revision = sync.revision;
        self.mounted_action_ids = sync.mounted_action_ids.into_iter().collect();
        self.mounted_anchors = sync.mounted_anchors.into_iter().collect();
    }
}

pub fn is_action_mounted(
    registered: &RegisteredAction,
    ui_availability: Option<&UiAvailabilitySnapshot>,
) -> bool {
    match &registered.handler {
        ActionHandler::FrontendUi { ui_command_id } => match ui_availability {
            Some(avail) if avail.has_synced => {
                avail.mounted_action_ids.contains(&registered.spec.action_id)
                    || avail.mounted_action_ids.contains(ui_command_id)
            }
            // 未收到前端首次同步前，默认认为已声明但尚未确认挂载（若为 ui.guide.spotlight 则允许降级提示）
            _ => true,
        },
        ActionHandler::GuideOnly => match (&registered.spec.ui_anchor, ui_availability) {
            (Some(anchor), Some(avail)) if avail.has_synced => {
                avail.mounted_anchors.contains(anchor)
            }
            _ => true,
        },
        _ => true,
    }
}

/// 托管在 Tauri `AppState` 旁的全局 `ActionRegistryHub`（零持久化，支持并发读与实时 UI 同步）。
pub struct ActionRegistryHub {
    registry: RwLock<ActionRegistry>,
    ui_availability: RwLock<UiAvailabilitySnapshot>,
}

impl ActionRegistryHub {
    pub fn new(registry: ActionRegistry) -> Self {
        Self {
            registry: RwLock::new(registry),
            ui_availability: RwLock::new(UiAvailabilitySnapshot::default()),
        }
    }

    pub fn new_with_builtin_providers() -> Self {
        let mut reg = ActionRegistry::new();
        crate::ag::action_providers::register_all_builtin_providers(&mut reg)
            .expect("built-in ActionProviders must register cleanly without conflicts");
        Self::new(reg)
    }

    /**
     * @GOV
     * codes:    BR-SYS-VERIFY-003-EFFECT-SYS-SYS-ACTION-BUS-005
     * type:     EFFECT
     * chain:    SYS-ACTION-BUS
     * rules:    BR-SYS-VERIFY-003
     * term_ref: TERM-SYS-006
     * boundary: in=UiActionAvailabilitySyncV1FromFrontendWorkbench | out=UpdatedMountedActionAndAnchorStateInMemory | does_not=persist_to_disk_or_grant_write_permissions
     */
    /// 前端 `sys_sync_ui_action_availability` 上报已挂载 UI 动作与导览锚点。
    pub fn sync_ui_availability(&self, sync: UiActionAvailabilitySyncV1) -> (usize, usize, u64) {
        if let Ok(mut guard) = self.ui_availability.write() {
            guard.apply_sync(sync);
            (
                guard.mounted_action_ids.len(),
                guard.mounted_anchors.len(),
                guard.revision,
            )
        } else {
            (0, 0, 0)
        }
    }

    pub fn ui_availability_snapshot(&self) -> UiAvailabilitySnapshot {
        self.ui_availability
            .read()
            .map(|g| g.clone())
            .unwrap_or_default()
    }

    pub fn register_provider(&self, provider: &dyn ActionProvider) -> Result<(), String> {
        let mut reg = self
            .registry
            .write()
            .map_err(|_| "ActionRegistry 写锁不可用".to_string())?;
        reg.register_provider(provider)
    }

    pub fn get_action(&self, action_id: &str) -> Option<(RegisteredAction, bool)> {
        let avail = self.ui_availability_snapshot();
        let reg = self.registry.read().ok()?;
        let found = reg.get(action_id)?.clone();
        let mounted = is_action_mounted(&found, Some(&avail));
        Some((found, mounted))
    }

    pub fn discover(
        &self,
        query: &str,
        domain: Option<ActionDomain>,
        include_guide_only: bool,
        limit: usize,
    ) -> (Vec<ActionCatalogEntry>, usize) {
        let avail = self.ui_availability_snapshot();
        match self.registry.read() {
            Ok(reg) => (
                reg.discover(query, domain, include_guide_only, limit, Some(&avail)),
                reg.len(),
            ),
            Err(_) => (Vec::new(), 0),
        }
    }

    pub fn total_registered(&self) -> usize {
        self.registry.read().map(|r| r.len()).unwrap_or(0)
    }
}

impl Default for ActionRegistryHub {
    fn default() -> Self {
        Self::new_with_builtin_providers()
    }
}

/// 轻量双语分词器：切分 ASCII 词元并提取 CJK 单字 + 双字 bigram，保证中英文零依赖高召回。
pub fn tokenize_bilingual(input: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut ascii_buf = String::new();
    let mut cjk_chars: Vec<char> = Vec::new();

    let flush_ascii = |buf: &mut String, out: &mut Vec<String>| {
        if !buf.is_empty() {
            out.push(std::mem::take(buf));
        }
    };
    let flush_cjk = |chars: &mut Vec<char>, out: &mut Vec<String>| {
        if chars.is_empty() {
            return;
        }
        for &c in chars.iter() {
            out.push(c.to_string());
        }
        for pair in chars.windows(2) {
            let mut s = String::with_capacity(6);
            s.push(pair[0]);
            s.push(pair[1]);
            out.push(s);
        }
        chars.clear();
    };

    for ch in input.chars() {
        if ch.is_ascii_alphanumeric() {
            flush_cjk(&mut cjk_chars, &mut tokens);
            ascii_buf.push(ch.to_ascii_lowercase());
        } else if is_cjk(ch) {
            flush_ascii(&mut ascii_buf, &mut tokens);
            cjk_chars.push(ch);
        } else {
            flush_ascii(&mut ascii_buf, &mut tokens);
            flush_cjk(&mut cjk_chars, &mut tokens);
        }
    }
    flush_ascii(&mut ascii_buf, &mut tokens);
    flush_cjk(&mut cjk_chars, &mut tokens);

    tokens.sort();
    tokens.dedup();
    tokens
}

fn is_cjk(ch: char) -> bool {
    matches!(
        ch as u32,
        0x4E00..=0x9FFF | 0x3400..=0x4DBF | 0xF900..=0xFAFF
    )
}

fn score_action(
    spec: &AppActionSpec,
    q_lower: &str,
    tokens: &[String],
    domain_filtered: bool,
) -> u32 {
    if q_lower.is_empty() {
        return if domain_filtered { 20 } else { 10 };
    }
    let mut score = 0u32;
    let id_lower = spec.action_id.to_ascii_lowercase();
    let summary_lower = spec.summary.to_ascii_lowercase();
    let kw_lowers: Vec<String> = spec
        .keywords
        .iter()
        .map(|k| k.to_ascii_lowercase())
        .collect();

    if id_lower == q_lower {
        score += 120;
    } else if id_lower.contains(q_lower) {
        score += 50;
    }
    if kw_lowers.iter().any(|k| k == q_lower) {
        score += 80;
    } else if kw_lowers.iter().any(|k| k.contains(q_lower) || q_lower.contains(k.as_str())) {
        score += 35;
    }
    if summary_lower.contains(q_lower) {
        score += 30;
    }

    for tok in tokens {
        if tok.is_empty() {
            continue;
        }
        let weight_mult = if tok.chars().count() >= 2 { 2 } else { 1 };
        if id_lower.contains(tok.as_str()) {
            score += 14 * weight_mult;
        }
        if kw_lowers.iter().any(|k| k == tok) {
            score += 22 * weight_mult;
        } else if kw_lowers.iter().any(|k| k.contains(tok.as_str())) {
            score += 10 * weight_mult;
        }
        if summary_lower.contains(tok.as_str()) {
            score += 8 * weight_mult;
        }
    }

    if domain_filtered && score > 0 {
        score += 10;
    }

    // 结构性层级偏置：字面命中时，专用可闭环动作优先于通用弹窗/导览容器与 GuideOnly 占位，
    // 避免旧占位或粗粒度容器凭关键词抢占专用轻量入口。
    if score > 0 {
        match spec.runtime {
            ActionRuntime::GuideOnly => {
                score = score.saturating_sub(10).max(1);
            }
            ActionRuntime::FrontendUi
                if matches!(
                    spec.action_id.as_str(),
                    "ui.modal.open" | "ui.guide.spotlight"
                ) => {}
            ActionRuntime::BackendRust | ActionRuntime::FrontendUi => {
                score += 15;
            }
        }
    }

    score
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    // covers: BR-SYS-DATA-010
    // covers: BR-SYS-VERIFY-003
    // covers: BR-AG-DATA-018
    #[test]
    fn registry_rejects_duplicates_and_tracks_ui_mounted_availability() {
        let mut reg = ActionRegistry::new();
        let spec = AppActionSpec {
            action_id: "ui.view.setRuler".into(),
            domain: ActionDomain::View,
            runtime: ActionRuntime::FrontendUi,
            summary: "切换编辑器标尺显示".into(),
            keywords: vec!["ruler".into(), "标尺".into()],
            effect_tier: SideEffectTier::S1ReversibleLocal,
            reversible: true,
            defer_loading: true,
            params_schema: serde_json::json!({ "type": "object" }),
            example_args: None,
            ui_anchor: Some("toolbar-ruler-btn".into()),
            follow_up_action_ids: vec![],
            timeout_ms: 5_000,
        };
        reg.register_frontend_ui(spec.clone(), "ui.view.setRuler")
            .unwrap();
        assert!(reg
            .register_frontend_ui(spec, "ui.view.setRuler")
            .is_err());

        // 模拟前端同步：仅挂载了另一个命令，未挂载 ui.view.setRuler
        let hub = ActionRegistryHub::new(reg);
        hub.sync_ui_availability(UiActionAvailabilitySyncV1 {
            mounted_action_ids: vec!["ui.panel.switch".into()],
            mounted_anchors: vec![],
            revision: 1,
        });
        let (matches, total) = hub.discover("打开标尺", None, true, 5);
        assert_eq!(total, 1);
        assert_eq!(matches.len(), 1);
        assert_eq!(matches[0].action_id, "ui.view.setRuler");
        assert!(!matches[0].mounted);

        // 前端挂载后同步 revision=2 -> mounted 变为 true
        hub.sync_ui_availability(UiActionAvailabilitySyncV1 {
            mounted_action_ids: vec!["ui.view.setRuler".into()],
            mounted_anchors: vec!["toolbar-ruler-btn".into()],
            revision: 2,
        });
        let (matches2, _) = hub.discover("标尺", Some(ActionDomain::View), true, 5);
        assert!(matches2[0].mounted);

        // 验证 S0 后端动作注册正常
        let mut reg2 = ActionRegistry::new();
        reg2.register_s0(
            AppActionSpec {
                action_id: "doc.sample".into(),
                domain: ActionDomain::Document,
                runtime: ActionRuntime::BackendRust,
                summary: "示例只读动作".into(),
                keywords: vec!["sample".into()],
                effect_tier: SideEffectTier::S0PureRead,
                reversible: true,
                defer_loading: true,
                params_schema: serde_json::json!({ "type": "object" }),
                example_args: None,
                ui_anchor: None,
                follow_up_action_ids: vec![],
                timeout_ms: 5_000,
            },
            Arc::new(|_h, _args| Ok(serde_json::json!({"ok": true}))),
        )
        .unwrap();
        assert_eq!(reg2.len(), 1);
    }
}
