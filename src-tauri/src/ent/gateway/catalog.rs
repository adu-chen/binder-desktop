//! 模型目录、快照、能力探针与目录预热。
use super::*;
use crate::ipc::IpcError;

/// dev GW `/models` 返回的预设模型条目（TERM-AG-010，桌面端仅消费；可选携带 V2 声明式能力/容量元数据）。
#[derive(Debug, Clone, serde::Deserialize, serde::Serialize)]

pub struct PresetModel {
    pub provider: String,
    pub model: String,
    pub label: String,
    pub source: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub driver: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limits: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub capabilities: Option<serde_json::Value>,
}

/// 已从 `/models` 同步的运行时模型目录缓存（Adapter V2 SSOT）：供 `prompt_runtime` / `vision_tools` 动态读取
/// `limits` 与 `capabilities`，离线或未拉取时平滑回退内置保守表。
pub(crate) static MODEL_CATALOG_CACHE: std::sync::OnceLock<std::sync::RwLock<Vec<PresetModel>>> =
    std::sync::OnceLock::new();
pub(crate) static MODEL_CATALOG_SNAPSHOT_DIR: std::sync::OnceLock<
    std::sync::Mutex<Option<std::path::PathBuf>>,
> = std::sync::OnceLock::new();
pub(crate) static MODEL_CATALOG_LIVE_SYNCED: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

pub(crate) const MODEL_CATALOG_SNAPSHOT_FILENAME: &str = "ent-model-catalog-cache.json";
/// 快照结构版本：v2 起使用 `{ "schema_version": 2, "models": [...] }` 包装；
/// 旧版裸数组（Wave 2 遗留，可能含 `deepseek-flash: unsupported` 且无 `observerBridge`）一律视为过期。
pub(crate) const MODEL_CATALOG_SNAPSHOT_SCHEMA_VERSION: u64 = 2;
pub(crate) const MODEL_CATALOG_WARMUP_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(2);

#[cfg(test)]
thread_local! {
    static TEST_MODEL_CATALOG_CACHE: std::cell::RefCell<
        Option<std::sync::Arc<std::sync::RwLock<Vec<PresetModel>>>>,
    > = const { std::cell::RefCell::new(None) };
}

#[cfg(test)]
pub(crate) fn with_isolated_model_catalog_cache_sync<R>(f: impl FnOnce() -> R) -> R {
    struct Restore(Option<std::sync::Arc<std::sync::RwLock<Vec<PresetModel>>>>);
    impl Drop for Restore {
        fn drop(&mut self) {
            TEST_MODEL_CATALOG_CACHE.with(|slot| *slot.borrow_mut() = self.0.take());
        }
    }
    let isolated = std::sync::Arc::new(std::sync::RwLock::new(Vec::new()));
    let previous = TEST_MODEL_CATALOG_CACHE.with(|slot| slot.replace(Some(isolated)));
    let _restore = Restore(previous);
    f()
}

#[cfg(test)]
pub(crate) async fn with_isolated_model_catalog_cache<F: std::future::Future>(
    future: F,
) -> F::Output {
    struct Restore(Option<std::sync::Arc<std::sync::RwLock<Vec<PresetModel>>>>);
    impl Drop for Restore {
        fn drop(&mut self) {
            TEST_MODEL_CATALOG_CACHE.with(|slot| *slot.borrow_mut() = self.0.take());
        }
    }
    let isolated = std::sync::Arc::new(std::sync::RwLock::new(Vec::new()));
    futures_util::pin_mut!(future);
    futures_util::future::poll_fn(|cx| {
        let previous = TEST_MODEL_CATALOG_CACHE
            .with(|slot| slot.replace(Some(std::sync::Arc::clone(&isolated))));
        let _restore = Restore(previous);
        future.as_mut().poll(cx)
    })
    .await
}

pub(crate) fn model_catalog_cache() -> &'static std::sync::RwLock<Vec<PresetModel>> {
    MODEL_CATALOG_CACHE.get_or_init(|| std::sync::RwLock::new(Vec::new()))
}

pub(crate) fn with_model_catalog_read<R>(f: impl FnOnce(&[PresetModel]) -> R) -> Option<R> {
    #[cfg(test)]
    if let Some(isolated) = TEST_MODEL_CATALOG_CACHE.with(|slot| slot.borrow().clone()) {
        return isolated.read().ok().map(|guard| f(&guard));
    }
    model_catalog_cache().read().ok().map(|guard| f(&guard))
}

pub(crate) fn with_model_catalog_write<R>(f: impl FnOnce(&mut Vec<PresetModel>) -> R) -> Option<R> {
    #[cfg(test)]
    if let Some(isolated) = TEST_MODEL_CATALOG_CACHE.with(|slot| slot.borrow().clone()) {
        return isolated.write().ok().map(|mut guard| f(&mut guard));
    }
    model_catalog_cache()
        .write()
        .ok()
        .map(|mut guard| f(&mut guard))
}

pub fn set_model_catalog_snapshot_dir(dir: std::path::PathBuf) {
    let lock = MODEL_CATALOG_SNAPSHOT_DIR.get_or_init(|| std::sync::Mutex::new(None));
    if let Ok(mut guard) = lock.lock() {
        *guard = Some(dir);
    }
}

pub(crate) fn configured_model_catalog_snapshot_dir() -> Option<std::path::PathBuf> {
    MODEL_CATALOG_SNAPSHOT_DIR
        .get()
        .and_then(|lock| lock.lock().ok().and_then(|guard| guard.clone()))
}

pub(crate) fn model_catalog_snapshot_path(dir: &std::path::Path) -> std::path::PathBuf {
    dir.join(MODEL_CATALOG_SNAPSHOT_FILENAME)
}

/**
 * @GOV
 * codes:    BR-AG-DATA-019-EFFECT-ENT-AG-MODEL-CATALOG-008
 * type:     EFFECT
 * chain:    AG-MODEL-CATALOG
 * rules:    BR-AG-DATA-019
 * term_ref: TERM-AG-031
 * boundary: in=SnapshotPathAndPublicPresetModels | out=AtomicPersistedModelCatalogSnapshotFile | effect=fs_write | does_not=storeSecretsOrSubscriptionVerdicts | consumer=BR-AG-DATA-019
 */
/// 持久化 L3 公开模型目录快照（仅含 `/models` 公开元数据，不含任何密钥或门禁裁决；X-FORBID-001/002）。
pub fn persist_model_catalog_snapshot(path: &std::path::Path, models: &[PresetModel]) {
    if models.is_empty() {
        return;
    }
    let envelope = serde_json::json!({
        "schema_version": MODEL_CATALOG_SNAPSHOT_SCHEMA_VERSION,
        "models": models,
    });
    let Ok(bytes) = serde_json::to_vec(&envelope) else {
        return;
    };
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    static SNAPSHOT_TMP_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let seq = SNAPSHOT_TMP_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let tmp_path = path.with_extension(format!("json.tmp.{}.{}", std::process::id(), seq));
    if std::fs::write(&tmp_path, bytes).is_ok() {
        if std::fs::rename(&tmp_path, path).is_err() {
            let _ = std::fs::remove_file(&tmp_path);
        }
    }
}

/**
 * @GOV
 * codes:    BR-AG-DATA-019-QUERY-ENT-AG-MODEL-CATALOG-003
 * type:     QUERY
 * chain:    AG-MODEL-CATALOG
 * rules:    BR-AG-DATA-019
 * term_ref: TERM-AG-031
 * boundary: in=SnapshotPath | out=HydratedMissingModelDescriptorCount | effect=fs_read_only | does_not=overwriteLiveGatewayCatalog | consumer=BR-AG-DATA-019
 */
/// 从本地持久化快照回灌 L3 模型目录缓存：
/// - 仅接受 `schema_version == 2` 的包装结构；旧版裸数组（无版本号）**视为过期直接忽略**（返回 0），
///   由调用方强制走一次实时 `GET /models` 并覆盖写盘，避免 Wave 2 的 `deepseek-flash: unsupported`
///   等陈旧结论毒化能力位（含观察桥 `observerBridge` 缺失导致连坐）；
/// - 回灌采用**覆盖式 upsert**（同 `(provider, model)` 以快照为准），不再被 `merge_model_catalog_if_absent`
///   挡在外面导致旧项永远覆盖不了。
pub fn hydrate_model_catalog_from_snapshot(path: &std::path::Path) -> usize {
    let Ok(raw) = std::fs::read(path) else {
        return 0;
    };
    let Ok(value) = serde_json::from_slice::<serde_json::Value>(&raw) else {
        return 0;
    };
    // 旧版裸数组没有 schema_version，按过期处理（不猜测、不迁移、不合并）。
    if value.get("schema_version").and_then(|v| v.as_u64()) != Some(MODEL_CATALOG_SNAPSHOT_SCHEMA_VERSION) {
        return 0;
    }
    let Some(entries) = value.get("models").and_then(|v| v.as_array()) else {
        return 0;
    };
    let models: Vec<PresetModel> = entries
        .iter()
        .filter_map(|entry| serde_json::from_value::<PresetModel>(entry.clone()).ok())
        .collect();
    if models.is_empty() {
        return 0;
    }
    merge_model_catalog_overwrite(models)
}

/// 覆盖式合并：同 `(provider, model)` 以新条目为准，其余保留；返回写入/覆盖的条目数。
pub(crate) fn merge_model_catalog_overwrite(models: Vec<PresetModel>) -> usize {
    with_model_catalog_write(|guard| {
        let mut applied = 0usize;
        for entry in models {
            let p = entry.provider.trim();
            let m = entry.model.trim();
            if p.is_empty() || m.is_empty() {
                continue;
            }
            if let Some(existing) = guard.iter_mut().find(|existing| {
                existing.provider.eq_ignore_ascii_case(p) && existing.model.eq_ignore_ascii_case(m)
            }) {
                *existing = entry;
            } else {
                guard.push(entry);
            }
            applied += 1;
        }
        applied
    })
    .unwrap_or(0)
}

pub(crate) fn merge_model_catalog_if_absent(models: Vec<PresetModel>) -> usize {
    with_model_catalog_write(|guard| {
        let mut added = 0usize;
        for entry in models {
            let p = entry.provider.trim();
            let m = entry.model.trim();
            if p.is_empty() || m.is_empty() {
                continue;
            }
            let exists = guard.iter().any(|existing| {
                existing.provider.eq_ignore_ascii_case(p) && existing.model.eq_ignore_ascii_case(m)
            });
            if !exists {
                guard.push(entry);
                added += 1;
            }
        }
        added
    })
    .unwrap_or(0)
}

/// 将前端已同步的 L3 `modelDescriptor` 兜底注入后端缓存（仅在 `(provider, model)` 尚未命中时写入，
/// 绝不覆盖已从网关实时同步的目录条目）。
pub fn seed_model_descriptor_if_absent(descriptor: PresetModel) -> bool {
    merge_model_catalog_if_absent(vec![descriptor]) > 0
}

pub(crate) fn should_warm_model_catalog_on_turn_start() -> bool {
    shared_session_cache_enabled()
}

pub fn cached_model_catalog() -> Vec<PresetModel> {
    with_model_catalog_read(|entries| entries.to_vec()).unwrap_or_default()
}

pub fn cached_model_descriptor(provider: &str, model: &str) -> Option<PresetModel> {
    let p = provider.trim().to_ascii_lowercase();
    let m = model.trim().to_ascii_lowercase();
    with_model_catalog_read(|entries| {
        entries
            .iter()
            .find(|entry| {
                entry.provider.eq_ignore_ascii_case(&p) && entry.model.eq_ignore_ascii_case(&m)
            })
            .cloned()
    })
    .flatten()
}

/// 运行时模态能力实测/自学习缓存（BR-AG-DATA-019 / TERM-AG-031）。
pub(crate) static CAPABILITY_RESOLUTION_CACHE: std::sync::OnceLock<
    std::sync::RwLock<std::collections::HashMap<(String, String), crate::types::ModelCapabilityResolution>>,
> = std::sync::OnceLock::new();

pub(crate) fn capability_resolution_cache() -> &'static std::sync::RwLock<
    std::collections::HashMap<(String, String), crate::types::ModelCapabilityResolution>,
> {
    CAPABILITY_RESOLUTION_CACHE.get_or_init(|| std::sync::RwLock::new(std::collections::HashMap::new()))
}

pub fn cached_capability_resolution(
    provider: &str,
    model: &str,
) -> Option<crate::types::ModelCapabilityResolution> {
    let key = (
        provider.trim().to_ascii_lowercase(),
        model.trim().to_ascii_lowercase(),
    );
    capability_resolution_cache()
        .read()
        .ok()
        .and_then(|guard| guard.get(&key).cloned())
}

/**
 * @GOV
 * codes:    BR-AG-DATA-019-EFFECT-ENT-AG-MODEL-CATALOG-001
 * type:     EFFECT
 * chain:    AG-MODEL-CATALOG
 * rules:    BR-AG-DATA-019
 * term_ref: TERM-AG-031
 * boundary: in=ProviderModelAndModalitySupportState | out=CachedModelCapabilityResolution | effect=memory | does_not=persistSecretOrOverrideUserExplicitSetting
 */
pub fn record_runtime_vision_support(
    provider: &str,
    model: &str,
    vision: crate::types::ModalitySupportState,
    source: &str,
) {
    let key = (
        provider.trim().to_ascii_lowercase(),
        model.trim().to_ascii_lowercase(),
    );
    if key.0.is_empty() || key.1.is_empty() {
        return;
    }
    if let Ok(mut guard) = capability_resolution_cache().write() {
        guard.insert(
            key,
            crate::types::ModelCapabilityResolution {
                vision,
                pdf: None,
                source: source.to_string(),
                verified_at: std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .ok()
                    .map(|d| d.as_secs().to_string()),
                ttl_secs: Some(7 * 24 * 3600),
                message: None,
            },
        );
    }
}

/**
 * @GOV
 * codes:    BR-AG-DATA-019-QUERY-ENT-AG-MODEL-CATALOG-002
 * type:     QUERY
 * chain:    AG-MODEL-CATALOG
 * rules:    BR-AG-DATA-019
 * term_ref: TERM-AG-031
 * boundary: in=ProviderModelAndSessionToken | out=ProbedModelCapabilityResolution | effect=network | does_not=leakPlaintextApiKeyOrFalseMarkTransientErrorUnsupported
 */
pub(crate) fn probe_capability_http_error(status_code: u16, body: &str) -> Option<IpcError> {
    if status_code == 401 || status_code == 403 {
        Some(map_gateway_http_error(status_code, body))
    } else {
        None
    }
}

/// L2 1x1 PNG 主动视觉能力探针（POST /models/probe，BR-AG-DATA-019）。
pub async fn probe_model_capabilities(
    provider: &str,
    model: &str,
    token: Option<&str>,
) -> Result<crate::types::ModelCapabilityResolution, IpcError> {
    let url = format!("{}/models/probe", resolve_gateway_base_url()?);
    let mut req = pooled_gateway_client()?
        .post(&url)
        .timeout(gateway_deadline(GATE_REQUEST_DEADLINE))
        .json(&serde_json::json!({
            "provider": provider.trim(),
            "model": model.trim(),
        }));
    if let Some(t) = token.map(str::trim).filter(|s| !s.is_empty()) {
        req = req.bearer_auth(t);
    }
    let resp = req.send().await.map_err(|e| {
        IpcError::new(
            "AG_GW_UNREACHABLE",
            &format!("无法连接网关执行视觉能力探测（{url}）：{e}"),
            true,
            false,
        )
    })?;
    if !resp.status().is_success() {
        let status = resp.status().as_u16();
        let body = resp.text().await.unwrap_or_default();
        if let Some(error) = probe_capability_http_error(status, &body) {
            return Err(error);
        }
        return Ok(crate::types::ModelCapabilityResolution {
            vision: crate::types::ModalitySupportState::Unknown,
            pdf: None,
            source: "active_probe".to_string(),
            verified_at: std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .ok()
                .map(|d| d.as_secs().to_string()),
            ttl_secs: Some(300),
            message: Some("探测接口暂不可用，保持 unknown".to_string()),
        });
    }
    let body: serde_json::Value = resp.json().await.map_err(|e| {
        IpcError::new(
            "AG_GW_BAD_RESPONSE",
            &format!("视觉能力探测响应无法解析：{e}"),
            true,
            false,
        )
    })?;
    let vision = match body.get("vision").and_then(|v| v.as_str()) {
        Some("supported") => crate::types::ModalitySupportState::Supported,
        Some("unsupported") => crate::types::ModalitySupportState::Unsupported,
        _ => crate::types::ModalitySupportState::Unknown,
    };
    let resolution = crate::types::ModelCapabilityResolution {
        vision,
        pdf: None,
        source: body
            .get("source")
            .and_then(|v| v.as_str())
            .unwrap_or("active_probe")
            .to_string(),
        verified_at: body
            .get("verifiedAt")
            .and_then(|v| v.as_str())
            .map(ToString::to_string),
        ttl_secs: body.get("ttlSecs").and_then(|v| v.as_u64()),
        message: body
            .get("message")
            .and_then(|v| v.as_str())
            .map(ToString::to_string),
    };
    if vision != crate::types::ModalitySupportState::Unknown {
        record_runtime_vision_support(provider, model, vision, &resolution.source);
    }
    Ok(resolution)
}

/// 拉取预设模型清单（GET /models，TERM-AG-010）：只读清单，不鉴权（dev）；订阅档位映射归正式
/// 云 GW/LIC。供 AG-MODEL-CATALOG 注册表合并（BR-AG-DATA-006）。失败回统一错误，由调用方决定是否缓存。
pub async fn fetch_models() -> Result<Vec<PresetModel>, IpcError> {
    let snapshot_dir = if shared_session_cache_enabled() {
        configured_model_catalog_snapshot_dir()
    } else {
        None
    };
    fetch_models_with_timeout(
        gateway_deadline(GATE_REQUEST_DEADLINE),
        snapshot_dir.as_deref(),
        None,
        false,
    )
    .await
}

/// 手动/显式刷新入口（P1-08）：携带当前有效 Bearer（如有），使 BYOK-only 账号可见其模型；
/// `force_refresh=true` 重置 `LIVE_SYNCED`，空 200 保留内存缓存并允许后续再次刷新。
pub async fn fetch_preset_models(force_refresh: bool) -> Result<Vec<PresetModel>, IpcError> {
    let snapshot_dir = if shared_session_cache_enabled() {
        configured_model_catalog_snapshot_dir()
    } else {
        None
    };
    let token = ensure_session_token().await.ok();
    fetch_models_with_timeout(
        gateway_deadline(GATE_REQUEST_DEADLINE),
        snapshot_dir.as_deref(),
        token.as_deref(),
        force_refresh,
    )
    .await
}

pub(crate) fn mark_model_catalog_not_synced() {
    if shared_session_cache_enabled() {
        MODEL_CATALOG_LIVE_SYNCED.store(false, std::sync::atomic::Ordering::Release);
    }
}

pub(crate) async fn fetch_models_with_timeout(
    timeout: std::time::Duration,
    snapshot_dir: Option<&std::path::Path>,
    bearer: Option<&str>,
    force_refresh: bool,
) -> Result<Vec<PresetModel>, IpcError> {
    let url = format!("{}/models", resolve_gateway_base_url()?);
    if force_refresh {
        mark_model_catalog_not_synced();
    }
    let mut request = pooled_gateway_client()?.get(&url).timeout(timeout);
    if let Some(token) = bearer.map(str::trim).filter(|token| !token.is_empty()) {
        request = request.bearer_auth(token);
    }
    let resp = request.send().await.map_err(|_| {
        mark_model_catalog_not_synced();
        IpcError::new(
            "AG_GW_UNREACHABLE",
            "无法连接模型目录网关，请检查网络或本地网关是否启动。",
            true,
            false,
        )
    })?;
    if !resp.status().is_success() {
        let status = resp.status().as_u16();
        let body = resp.text().await.unwrap_or_default();
        mark_model_catalog_not_synced();
        return Err(map_gateway_http_error(status, &body));
    }
    let body: serde_json::Value = resp.json().await.map_err(|_| {
        mark_model_catalog_not_synced();
        IpcError::new(
            "AG_GW_BAD_RESPONSE",
            "预设清单响应无法解析，请稍后重试。",
            true,
            false,
        )
    })?;
    let arr = body
        .get("models")
        .and_then(|m| m.as_array())
        .cloned()
        .unwrap_or_default();
    let models: Vec<PresetModel> = arr
        .iter()
        .filter_map(|m| serde_json::from_value::<PresetModel>(m.clone()).ok())
        .collect();
    if !arr.is_empty() && models.is_empty() {
        mark_model_catalog_not_synced();
        return Err(IpcError::new(
            "AG_GW_BAD_RESPONSE",
            "模型目录响应字段不完整，请稍后重试。",
            true,
            false,
        ));
    }
    if models.is_empty() {
        // 空 200 不是权限结论，也不应覆盖已有内存缓存/旧快照；只解除同步锁，允许下次刷新。
        mark_model_catalog_not_synced();
        return Ok(models);
    }
    let _ = with_model_catalog_write(|guard| {
        *guard = models.clone();
    });
    if shared_session_cache_enabled() {
        MODEL_CATALOG_LIVE_SYNCED.store(true, std::sync::atomic::Ordering::Release);
    }
    if let Some(dir) = snapshot_dir {
        persist_model_catalog_snapshot(&model_catalog_snapshot_path(dir), &models);
    }
    Ok(models)
}

/**
 * @GOV
 * codes:    BR-AG-DATA-019-EFFECT-ENT-AG-MODEL-CATALOG-007
 * type:     EFFECT
 * chain:    AG-MODEL-CATALOG
 * rules:    BR-AG-DATA-019
 * term_ref: TERM-AG-031, TERM-AG-010
 * boundary: in=ProviderModelAndOptionalSnapshotDir | out=ModelCatalogWarmBool | effect=fs,network | does_not=storeSecretOrCacheGateVerdictOrHardcodeDisableVision
 */
/// Wave 4 F2（BR-AG-DATA-019）：回合初始化冷启动 L3 模型目录预热。
/// 顺序：内存缓存命中 → 本地持久化 L3 快照（`<app_data_dir>/ent-model-catalog-cache.json`，并异步刷新一次最新目录）
/// → 网关 `GET /models`（短超时 2s 落盘）；彻底消除首轮 `cached_model_descriptor` 为空导致的 `Unknown → true` 视觉能力抖动。
pub async fn ensure_model_catalog_for(
    provider: &str,
    model: &str,
    snapshot_dir: Option<&std::path::Path>,
) -> bool {
    if cached_model_descriptor(provider, model).is_some() {
        return true;
    }
    let resolved_dir = snapshot_dir
        .map(|p| p.to_path_buf())
        .or_else(|| {
            if shared_session_cache_enabled() {
                configured_model_catalog_snapshot_dir()
            } else {
                None
            }
        });
    if let Some(dir) = resolved_dir.as_deref() {
        let hydrated = hydrate_model_catalog_from_snapshot(&model_catalog_snapshot_path(dir));
        if hydrated > 0 && cached_model_descriptor(provider, model).is_some() {
            #[cfg(not(test))]
            if shared_session_cache_enabled()
                && !MODEL_CATALOG_LIVE_SYNCED.swap(true, std::sync::atomic::Ordering::AcqRel)
            {
                let bg_dir = dir.to_path_buf();
                tokio::spawn(async move {
                    if fetch_models_with_timeout(
                        std::time::Duration::from_secs(3),
                        Some(bg_dir.as_path()),
                        None,
                        false,
                    )
                    .await
                    .is_err()
                    {
                        MODEL_CATALOG_LIVE_SYNCED
                            .store(false, std::sync::atomic::Ordering::Release);
                    }
                });
            }
            return true;
        }
    }
    let _ = fetch_models_with_timeout(
        gateway_deadline(MODEL_CATALOG_WARMUP_TIMEOUT),
        resolved_dir.as_deref(),
        None,
        false,
    )
    .await;
    cached_model_descriptor(provider, model).is_some()
}

#[cfg(test)]
mod snapshot_schema_tests {
    use super::*;
    use crate::ent::gateway::with_test_gateway;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    fn preset(model: &str, capabilities: serde_json::Value) -> PresetModel {
        PresetModel {
            provider: "deepseek".to_string(),
            model: model.to_string(),
            label: model.to_string(),
            source: "preset".to_string(),
            driver: None,
            limits: None,
            capabilities: Some(capabilities),
        }
    }

    fn temp_dir(tag: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "ag-catalog-schema-{}-{}",
            tag,
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    // covers: BR-AG-DATA-019
    #[test]
    fn legacy_bare_array_snapshot_is_ignored_as_stale() {
        with_isolated_model_catalog_cache_sync(|| {
            let dir = temp_dir("legacy");
            let path = model_catalog_snapshot_path(&dir);
            // Wave 2 遗留：裸数组 + 毒化结论（flash unsupported、无 observerBridge）。
            std::fs::write(
                &path,
                serde_json::json!([{
                    "provider": "deepseek",
                    "model": "deepseek-flash",
                    "label": "Flash",
                    "source": "preset",
                    "capabilities": { "vision": false, "visionSupport": "unsupported" }
                }])
                .to_string(),
            )
            .unwrap();
            assert_eq!(
                hydrate_model_catalog_from_snapshot(&path),
                0,
                "无 schema_version 的旧快照必须视为过期"
            );
            assert!(cached_model_catalog().is_empty(), "旧快照不得回灌毒化能力位");
            let _ = std::fs::remove_dir_all(&dir);
        });
    }

    // covers: BR-AG-DATA-019
    #[test]
    fn versioned_snapshot_overwrites_stale_entries_instead_of_skipping() {
        with_isolated_model_catalog_cache_sync(|| {
            let dir = temp_dir("v2");
            let path = model_catalog_snapshot_path(&dir);
            // 内存里已有陈旧条目（模拟先被旧快照/前端 seed 毒化）。
            assert!(seed_model_descriptor_if_absent(preset(
                "deepseek-flash",
                serde_json::json!({ "vision": false, "visionSupport": "unsupported" })
            )));
            persist_model_catalog_snapshot(
                &path,
                &[preset(
                    "deepseek-flash",
                    serde_json::json!({ "vision": true, "visionSupport": "supported" }),
                )],
            );
            let raw: serde_json::Value =
                serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
            assert_eq!(raw["schema_version"], MODEL_CATALOG_SNAPSHOT_SCHEMA_VERSION);
            assert_eq!(hydrate_model_catalog_from_snapshot(&path), 1);
            let desc = cached_model_descriptor("deepseek", "deepseek-flash").unwrap();
            assert_eq!(
                desc.capabilities.unwrap()["visionSupport"],
                "supported",
                "版本化快照必须覆盖同 key 的陈旧条目"
            );
            let _ = std::fs::remove_dir_all(&dir);
        });
    }

    // covers: BR-AG-DATA-019
    #[test]
    fn ensure_model_catalog_for_refetches_and_overwrites_when_snapshot_is_legacy() {
        let dir = temp_dir("warm");
        let snapshot_path = model_catalog_snapshot_path(&dir);
        std::fs::write(
            &snapshot_path,
            serde_json::json!([{
                "provider": "deepseek",
                "model": "deepseek-flash",
                "label": "Flash",
                "source": "preset",
                "capabilities": { "vision": false, "visionSupport": "unsupported" }
            }])
            .to_string(),
        )
        .unwrap();

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let gateway_url = format!("http://{}", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (mut conn, _) = listener.accept().unwrap();
            let mut buf = [0u8; 2048];
            let _ = conn.read(&mut buf);
            let body = serde_json::json!({
                "models": [{
                    "provider": "deepseek",
                    "model": "deepseek-flash",
                    "label": "Flash",
                    "source": "preset",
                    "capabilities": {
                        "vision": true,
                        "visionSupport": "supported",
                        "observerBridge": { "provider": "deepseek", "model": "deepseek-flash" }
                    }
                }]
            })
            .to_string();
            write!(
                conn,
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            )
            .unwrap();
        });

        let warmed = tauri::async_runtime::block_on(with_isolated_model_catalog_cache(
            with_test_gateway(gateway_url, async {
                assert!(cached_model_catalog().is_empty());
                let warmed =
                    ensure_model_catalog_for("deepseek", "deepseek-flash", Some(dir.as_path()))
                        .await;
                let desc = cached_model_descriptor("deepseek", "deepseek-flash")
                    .expect("旧快照被忽略后必须实时拉取并写入内存");
                let caps = desc.capabilities.unwrap();
                assert_eq!(caps["visionSupport"], "supported");
                assert!(caps.get("observerBridge").is_some(), "新目录必须带观察桥能力位");
                warmed
            }),
        ));
        server.join().unwrap();
        assert!(warmed, "旧快照失效后必须完成一次实时目录预热");

        let raw: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&snapshot_path).unwrap()).unwrap();
        assert_eq!(
            raw["schema_version"], MODEL_CATALOG_SNAPSHOT_SCHEMA_VERSION,
            "实时目录必须覆盖写盘为版本化快照"
        );
        assert_eq!(raw["models"][0]["model"], "deepseek-flash");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
