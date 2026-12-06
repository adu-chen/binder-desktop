//! ExplicitEditTargetSet 的唯一运行时 owner：内存集合、TaskRun 持久化与成员守卫。

use super::reference_runtime::{reference_target_path, BlockRef};
use crate::ipc::IpcError;
use crate::types::ReferencePayload;
use crate::workspace;
use rusqlite::Connection;
use std::collections::BTreeMap;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

pub const SOURCE_CURRENT_DOCUMENT: &str = "current_document";
pub const SOURCE_EXPLICIT_REFERENCE: &str = "explicit_reference";
pub const SOURCE_SCOPE_DECISION: &str = "scope_decision";
pub const SOURCE_CREATE_DOCUMENT_BUNDLE: &str = "create_document_bundle";

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TargetAuthorization {
    pub rel_path: String,
    pub source_kind: String,
    pub source_ref: Option<String>,
}

/**
 * @GOV
 * codes:    BR-AG-DATA-003-DATA-AG-AG-TARGETSET-001, BR-SYS-STATE-007-DATA-AG-AG-TARGETSET-001, BR-SYS-STATE-008-DATA-AG-AG-TARGETSET-001
 * type:     DATA
 * chain:    AG-TURN, AG-TOOL
 * rules:    BR-AG-DATA-003, BR-SYS-STATE-007, BR-SYS-STATE-008
 * term_ref: TERM-AG-019, TERM-AG-001, TERM-AG-015, TERM-REF-003
 * boundary: in=CurrentDocumentExplicitReferenceOrConfirmedTaskScopeTarget | out=MonotonicExplicitEditTargetSet | does_not=grantFromReadSearchModelTextHistoryOrOpenTabs | consumer=BR-SYS-STATE-007,BR-SYS-STATE-008
 */
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ExplicitEditTargetSet {
    entries: BTreeMap<String, TargetAuthorization>,
}

impl ExplicitEditTargetSet {
    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    pub fn contains(&self, rel_path: &str) -> bool {
        self.entries.contains_key(rel_path)
    }

    pub fn paths(&self) -> Vec<String> {
        self.entries.keys().cloned().collect()
    }

    pub fn authorizations(&self) -> impl Iterator<Item = &TargetAuthorization> {
        self.entries.values()
    }

    pub fn is_superset_of(&self, other: &Self) -> bool {
        other.entries.keys().all(|path| self.contains(path))
    }

    pub fn merge(&mut self, other: Self) {
        for (path, authorization) in other.entries {
            self.entries.entry(path).or_insert(authorization);
        }
    }

    pub fn insert_authorized(
        &mut self,
        rel_path: String,
        source_kind: impl Into<String>,
        source_ref: Option<String>,
    ) {
        self.entries
            .entry(rel_path.clone())
            .or_insert(TargetAuthorization {
                rel_path,
                source_kind: source_kind.into(),
                source_ref,
            });
    }
}

fn normalized_existing_rel(root: &Path, raw: &str) -> Result<Option<String>, IpcError> {
    let raw = raw.trim();
    if raw.is_empty() {
        return Ok(None);
    }
    let absolute = workspace::resolve_in_workspace(root, raw)?;
    if !absolute.is_file() {
        return Ok(None);
    }
    let relative = absolute.strip_prefix(root).map_err(|_| {
        IpcError::new(
            "AG_EDIT_TARGET_INVALID",
            "编辑目标无法归一到当前 workspace",
            false,
            false,
        )
    })?;
    let normalized = relative.to_string_lossy().replace('\\', "/");
    if normalized.is_empty() {
        return Err(IpcError::new(
            "AG_EDIT_TARGET_INVALID",
            "workspace 根目录不能作为内容编辑目标",
            false,
            false,
        ));
    }
    Ok(Some(normalized))
}

pub fn normalize_existing_target(root: &Path, raw: &str) -> Result<String, IpcError> {
    normalized_existing_rel(root, raw)?.ok_or_else(|| {
        IpcError::new(
            "AG_EDIT_TARGET_NOT_FOUND",
            &format!("编辑目标不存在或不是既有文档：{}", raw.trim()),
            true,
            false,
        )
    })
}

pub(crate) fn initial_for_turn(
    root: &Path,
    turn_id: &str,
    active_doc_path: Option<&str>,
    mentions: &[String],
    block_refs: &[BlockRef],
    references: &[ReferencePayload],
) -> Result<ExplicitEditTargetSet, IpcError> {
    let mut targets =
        explicit_references_for_turn(root, turn_id, mentions, block_refs, references)?;
    if let Some(path) = active_doc_path {
        if let Some(path) = normalized_existing_rel(root, path)? {
            targets.insert_authorized(path, SOURCE_CURRENT_DOCUMENT, Some(turn_id.to_string()));
        }
    }
    if super::dev_log::track_a_enabled() {
        let path_hashes: Vec<String> = targets
            .paths()
            .iter()
            .map(|p| super::dev_log::workspace_hash(Path::new(p)))
            .collect();
        super::dev_log::emit(
            "AG_ACTION",
            "INFO",
            Some(turn_id),
            None,
            None,
            "auth.target_set_mutated",
            &format!("op=init size={}", path_hashes.len()),
            None,
            Some(serde_json::json!({
                "op": "init",
                "targetSetSize": path_hashes.len(),
                "targetPathHashes": path_hashes,
            })),
        );
    }
    Ok(targets)
}

pub(crate) fn explicit_references_for_turn(
    root: &Path,
    turn_id: &str,
    mentions: &[String],
    block_refs: &[BlockRef],
    references: &[ReferencePayload],
) -> Result<ExplicitEditTargetSet, IpcError> {
    let mut targets = ExplicitEditTargetSet::default();
    for raw in mentions
        .iter()
        .map(String::as_str)
        .chain(
            block_refs
                .iter()
                .map(|reference| reference.rel_path.as_str()),
        )
        .chain(references.iter().filter_map(reference_target_path))
    {
        if let Some(path) = normalized_existing_rel(root, raw)? {
            targets.insert_authorized(path, SOURCE_EXPLICIT_REFERENCE, Some(turn_id.to_string()));
        }
    }
    Ok(targets)
}

pub fn validated_scope_candidates(
    root: &Path,
    raw_paths: &[String],
    current: &ExplicitEditTargetSet,
) -> Result<Vec<String>, IpcError> {
    let mut candidates = BTreeMap::<String, ()>::new();
    for raw in raw_paths {
        let Some(path) = normalized_existing_rel(root, raw)? else {
            return Err(IpcError::new(
                "AG_EDIT_TARGET_NOT_FOUND",
                &format!("范围追加目标不存在或不是既有文档：{}", raw.trim()),
                true,
                false,
            ));
        };
        if !current.contains(&path) {
            candidates.insert(path, ());
        }
    }
    if candidates.is_empty() {
        return Err(IpcError::new(
            "AG_EDIT_TARGET_SCOPE_EMPTY",
            "范围裁决必须至少包含一个尚未授权的既有文档",
            false,
            false,
        ));
    }
    Ok(candidates.into_keys().collect())
}

/**
 * @GOV
 * codes:    BR-AG-DATA-003-EFFECT-AG-AG-TARGETSET-002, BR-SYS-PERSIST-001-EFFECT-AG-AG-TARGETSET-002
 * type:     EFFECT
 * chain:    AG-TURN, AG-TOOL, DATA-MIGRATE
 * rules:    BR-AG-DATA-003, BR-SYS-PERSIST-001
 * term_ref: TERM-AG-019, TERM-AG-015
 * boundary: in=TaskRunAndAuthorizedExistingDocumentPaths | out=PersistedMonotonicTaskRunEditTargets(withSourceProvenance) | effect=workspaceDb | does_not=removeTargetsOrGrantExecutionOrRewriteTaskRunIdentity | consumer=BR-AG-DATA-003,BR-SYS-PERSIST-001
 */
pub fn persist_for_task_run(
    conn: &Connection,
    task_run_id: &str,
    targets: &ExplicitEditTargetSet,
) -> rusqlite::Result<usize> {
    let authorized_at = now_millis();
    let mut inserted = 0;
    for target in targets.authorizations() {
        inserted += conn.execute(
            "INSERT OR IGNORE INTO task_run_edit_targets \
             (task_run_id, rel_path, source_kind, source_ref, authorized_at) \
             VALUES (?1, ?2, ?3, ?4, ?5)",
            rusqlite::params![
                task_run_id,
                target.rel_path,
                target.source_kind,
                target.source_ref,
                authorized_at
            ],
        )?;
    }
    Ok(inserted)
}

pub fn append_task_run_targets(
    conn: &Connection,
    task_run_id: &str,
    rel_paths: &[String],
    source_kind: &str,
    source_ref: Option<&str>,
) -> rusqlite::Result<usize> {
    append_task_run_targets_with_trace(conn, task_run_id, rel_paths, source_kind, source_ref, None)
}

/**
 * @GOV
 * codes:    BR-AG-DATA-003-EFFECT-AG-AG-TARGETSET-003
 * type:     EFFECT
 * chain:    AG-TURN, AG-TOOL
 * rules:    BR-AG-DATA-003
 * term_ref: TERM-AG-019, TERM-AG-015
 * boundary: in=TaskRunIdRelPathsSourceProvenanceAndOptionalTurnId | out=AppendedAuthorizedTargetCountWithTraceTelemetry | effect=DB-task_run_edit_targets | delegate=append_task_run_targets | does_not=removeTargetsOrGrantExecution | consumer=BR-AG-DATA-003
 */
/// F6（C5 全链路 traceId 零断链）：追加 TaskRun 授权目标并透传当前 `turn_id`（缺省时自动按 `task_run_id` 回查关联 `turn_id`）。
pub fn append_task_run_targets_with_trace(
    conn: &Connection,
    task_run_id: &str,
    rel_paths: &[String],
    source_kind: &str,
    source_ref: Option<&str>,
    turn_id: Option<&str>,
) -> rusqlite::Result<usize> {
    let mut targets = ExplicitEditTargetSet::default();
    for path in rel_paths {
        targets.insert_authorized(path.clone(), source_kind, source_ref.map(str::to_string));
    }
    let inserted = persist_for_task_run(conn, task_run_id, &targets)?;
    if super::dev_log::track_a_enabled() && inserted > 0 {
        let resolved_turn_id = turn_id
            .map(str::trim)
            .filter(|id| !id.is_empty())
            .map(str::to_string)
            .or_else(|| {
                conn.query_row(
                    "SELECT turn_id FROM agent_turns WHERE task_run_id=?1 ORDER BY created_at DESC LIMIT 1",
                    rusqlite::params![task_run_id],
                    |row| row.get::<_, String>(0),
                )
                .ok()
                .filter(|id| !id.trim().is_empty())
            });
        let op = match source_kind {
            SOURCE_SCOPE_DECISION => "decision_scope_add",
            SOURCE_CREATE_DOCUMENT_BUNDLE => "create_doc_add",
            SOURCE_EXPLICIT_REFERENCE => "explicit_ref_add",
            _ => "append",
        };
        let path_hashes: Vec<String> = rel_paths
            .iter()
            .map(|p| super::dev_log::workspace_hash(Path::new(p)))
            .collect();
        super::dev_log::emit(
            "AG_ACTION",
            "INFO",
            resolved_turn_id.as_deref(),
            None,
            None,
            "auth.target_set_mutated",
            &format!("op={op} added={inserted}"),
            None,
            Some(serde_json::json!({
                "op": op,
                "taskRunId": task_run_id,
                "targetMutationSource": source_kind,
                "targetSetSize": path_hashes.len(),
                "targetPathHashes": path_hashes,
                "decisionRequestId": source_ref,
            })),
        );
    }
    Ok(inserted)
}

pub fn load_for_task_run(
    conn: &Connection,
    task_run_id: &str,
) -> rusqlite::Result<ExplicitEditTargetSet> {
    let mut statement = conn.prepare(
        "SELECT rel_path, source_kind, source_ref FROM task_run_edit_targets \
         WHERE task_run_id=?1 ORDER BY rel_path",
    )?;
    let rows = statement.query_map([task_run_id], |row| {
        Ok(TargetAuthorization {
            rel_path: row.get(0)?,
            source_kind: row.get(1)?,
            source_ref: row.get(2)?,
        })
    })?;
    let mut targets = ExplicitEditTargetSet::default();
    for row in rows {
        let target = row?;
        targets.insert_authorized(target.rel_path, target.source_kind, target.source_ref);
    }
    Ok(targets)
}

/**
 * @GOV
 * codes:    BR-AG-DATA-003-GUARD-AG-AG-TARGETSET-003
 * type:     GUARD
 * chain:    AG-TOOL, DE-DIFF
 * rules:    BR-AG-DATA-003
 * term_ref: TERM-AG-019, TERM-DE-002
 * boundary: in=ExistingChangeProposalTargetAndExplicitEditTargetSet | out=boolean（true 当 rel_path 命中授权集合返回 Ok，否则稳定拒绝且不建 PendingDiff） | consumer=BR-AG-DATA-003
 */
/// 校验目标是否在授权集合内（BR-AG-DATA-003）；拒绝时发射 `auth.target_set_mutated`（由 ActiveTraceContext 自动补齐 traceId）。
pub fn ensure_authorized(targets: &ExplicitEditTargetSet, rel_path: &str) -> Result<(), IpcError> {
    if targets.contains(rel_path) {
        return Ok(());
    }
    if super::dev_log::track_a_enabled() {
        let target_hash = super::dev_log::workspace_hash(Path::new(rel_path));
        super::dev_log::emit(
            "AG_ACTION",
            "WARN",
            None,
            None,
            None,
            "auth.target_set_mutated",
            &format!("op=reject_outside hash={target_hash}"),
            None,
            Some(serde_json::json!({
                "op": "reject_outside",
                "targetPathHash": target_hash,
                "targetSetSize": targets.paths().len(),
            })),
        );
        super::dev_log::emit(
            "AG_ACTION",
            "WARN",
            None,
            None,
            None,
            "auth.boundary_violation_blocked",
            "gate=G3_TARGET_SET code=AG_EDIT_TARGET_NOT_AUTHORIZED",
            None,
            Some(serde_json::json!({
                "gateRule": "G3_TARGET_SET",
                "toolOrAction": "propose_edit",
                "errorCode": "AG_EDIT_TARGET_NOT_AUTHORIZED",
            })),
        );
    }
    Err(IpcError::new(
        "AG_EDIT_TARGET_NOT_AUTHORIZED",
        &format!(
            "既有文档 {rel_path} 不在本轮 ExplicitEditTargetSet；请显式引用该文档，或先确认范围追加请求。"
        ),
        false,
        false,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;
    use rusqlite::Connection;
    use std::fs;

    fn root() -> std::path::PathBuf {
        let root = std::env::temp_dir().join(format!("binder-target-set-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("a.md"), "a").unwrap();
        fs::write(root.join("b.md"), "b").unwrap();
        root
    }

    // covers: BR-AG-DATA-003
    #[test]
    fn initial_targets_only_include_current_and_explicit_existing_documents() {
        let root = root();
        let references = vec![
            ReferencePayload::Doc {
                rel_path: "b.md".to_string(),
                label: Some("B".to_string()),
            },
            ReferencePayload::LongText {
                text: "other.md".to_string(),
                char_count: 8,
                label: None,
            },
            ReferencePayload::File {
                name: "b.md".to_string(),
                path: Some(root.join("b.md").to_string_lossy().into_owned()),
                size: Some(1),
                label: None,
                read_content: Some("b".to_string()),
            },
        ];
        let targets = initial_for_turn(
            &root,
            "turn-1",
            Some("./a.md"),
            &["missing.md".to_string()],
            &[],
            &references,
        )
        .unwrap();
        assert_eq!(targets.paths(), vec!["a.md", "b.md"]);
        assert!(ensure_authorized(&targets, "other.md").is_err());
        fs::remove_dir_all(root).unwrap();
    }

    // covers: BR-AG-DATA-003
    #[test]
    fn scope_candidates_are_existing_normalized_new_members_only() {
        let root = root();
        let current = initial_for_turn(&root, "turn-1", Some("a.md"), &[], &[], &[]).unwrap();
        assert_eq!(
            validated_scope_candidates(
                &root,
                &["./b.md".to_string(), "b.md".to_string()],
                &current,
            )
            .unwrap(),
            vec!["b.md"]
        );
        assert!(validated_scope_candidates(&root, &["missing.md".to_string()], &current).is_err());
        assert!(validated_scope_candidates(&root, &[".".to_string()], &current).is_err());
        fs::remove_dir_all(root).unwrap();
    }

    // covers: BR-AG-DATA-003
    // covers: BR-SYS-PERSIST-001
    #[test]
    fn task_run_targets_persist_monotonically_with_provenance() {
        let mut conn = Connection::open_in_memory().unwrap();
        db::migrate(&mut conn).unwrap();
        conn.execute(
            "INSERT INTO task_runs \
             (task_run_id, workspace_id, session_id, status, intent_summary, steps_json, created_at, updated_at) \
             VALUES ('task-1','ws-1','session-1','executing',NULL,'[]',1,1)",
            [],
        )
        .unwrap();
        let mut targets = ExplicitEditTargetSet::default();
        targets.insert_authorized(
            "a.md".to_string(),
            SOURCE_CURRENT_DOCUMENT,
            Some("turn-1".to_string()),
        );
        assert_eq!(persist_for_task_run(&conn, "task-1", &targets).unwrap(), 1);
        assert_eq!(persist_for_task_run(&conn, "task-1", &targets).unwrap(), 0);
        append_task_run_targets(
            &conn,
            "task-1",
            &["b.md".to_string()],
            SOURCE_SCOPE_DECISION,
            Some("decision-1"),
        )
        .unwrap();
        let loaded = load_for_task_run(&conn, "task-1").unwrap();
        assert_eq!(loaded.paths(), vec!["a.md", "b.md"]);
        let source: String = conn
            .query_row(
                "SELECT source_kind FROM task_run_edit_targets WHERE task_run_id='task-1' AND rel_path='b.md'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(source, SOURCE_SCOPE_DECISION);
    }

    // covers: BR-AG-OBS-002
    // covers: BR-AG-OBS-003
    #[test]
    fn target_set_telemetry_hashes_paths_and_records_g3_rejection() {
        let targets = ExplicitEditTargetSet::default();
        let secret_path = "private/confidential-contract-2026.docx";
        let err = ensure_authorized(&targets, secret_path)
            .expect_err("unauthorized path must still be rejected");
        assert_eq!(err.code, "AG_EDIT_TARGET_NOT_AUTHORIZED");

        let snap = crate::ag::dev_log::snapshot();
        let rejected_evt = snap
            .entries
            .iter()
            .rev()
            .find(|e| e.event == "auth.target_set_mutated")
            .expect("auth.target_set_mutated event should be emitted on rejection");
        let serialized = serde_json::to_string(rejected_evt).unwrap();
        assert!(
            !serialized.contains("confidential-contract-2026"),
            "target_set telemetry must hash paths and never leak raw filenames: {serialized}"
        );
        assert_eq!(
            rejected_evt.meta.as_ref().and_then(|m| m["op"].as_str()),
            Some("reject_outside")
        );
    }

    // covers: BR-AG-DATA-003
    // covers: BR-AG-OBS-001
    #[test]
    fn append_task_run_targets_with_trace_propagates_turn_id_and_falls_back_to_agent_turns() {
        let mut conn = Connection::open_in_memory().unwrap();
        db::migrate(&mut conn).unwrap();
        conn.execute(
            "INSERT INTO task_runs \
             (task_run_id, workspace_id, session_id, status, intent_summary, steps_json, created_at, updated_at) \
             VALUES ('task-trace','ws-trace','session-trace','executing',NULL,'[]',1,1)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO agent_turns \
             (turn_id, workspace_id, session_id, task_run_id, status, payload_ref, created_at) \
             VALUES ('turn-f6-1','ws-trace','session-trace','task-trace','draft','pl-f6',10)",
            [],
        )
        .unwrap();

        append_task_run_targets_with_trace(
            &conn,
            "task-trace",
            &["reports/q3.docx".to_string()],
            SOURCE_CREATE_DOCUMENT_BUNDLE,
            Some("plan-f6"),
            Some("turn-f6-explicit"),
        )
        .unwrap();
        let snap1 = crate::ag::dev_log::snapshot();
        let explicit_evt = snap1
            .entries
            .iter()
            .rev()
            .find(|e| {
                e.event == "auth.target_set_mutated"
                    && e.meta.as_ref().and_then(|m| m["decisionRequestId"].as_str()) == Some("plan-f6")
            })
            .expect("explicit turn_id auth.target_set_mutated event");
        assert_eq!(explicit_evt.trace_id.as_deref(), Some("turn-f6-explicit"));

        // 即使调用方传 None，也应按 task_run_id 回查 agent_turns 自动回填 turn_id（零 traceId: null）
        append_task_run_targets(
            &conn,
            "task-trace",
            &["reports/q4.docx".to_string()],
            SOURCE_SCOPE_DECISION,
            Some("decision-f6"),
        )
        .unwrap();
        let snap2 = crate::ag::dev_log::snapshot();
        let fallback_evt = snap2
            .entries
            .iter()
            .rev()
            .find(|e| {
                e.event == "auth.target_set_mutated"
                    && e.meta.as_ref().and_then(|m| m["decisionRequestId"].as_str())
                        == Some("decision-f6")
            })
            .expect("fallback turn_id auth.target_set_mutated event");
        assert_eq!(fallback_evt.trace_id.as_deref(), Some("turn-f6-1"));
    }
}
