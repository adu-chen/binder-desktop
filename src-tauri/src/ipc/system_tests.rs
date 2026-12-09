//! 从应用组合根迁入的模块运行时/路由；保持原 command 与状态机行为等价。

use crate::*;

#[cfg(test)]
mod edit_persistence_system_tests {
    use super::*;
    use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, MockRuntime};
    use tauri::{Manager, State};

    /// MockRuntime 的 command 必须保持生产名 `dispatch`，并复用生产注册表与
    /// `route_edit_persistence_command`；这里只替换 Wry 运行时，不复制业务路由。
    #[tauri::command(rename = "dispatch")]
    fn mock_dispatch(
        app: tauri::AppHandle<MockRuntime>,
        request: CommandRequest,
        state: State<'_, AppState>,
    ) -> CommandResponse {
        let correlation_id = request.correlation_id.clone();
        if let Err(error) = state.registry.validate(&request) {
            return CommandResponse {
                correlation_id,
                result: None,
                error: Some(error),
            };
        }
        let routed = route_edit_persistence_command(&request, &state, &app).unwrap_or_else(|| {
            // 快照路由不依赖桌面 Runtime；与生产 dispatch 一样直接调用真实处理器。
            match request.command.as_str() {
                "ed.persist_session_snapshot" => route_persist_session_snapshot(&request, &state),
                "ed.list_session_snapshots" => route_list_session_snapshots(&state),
                _ => Err(IpcError::new(
                    "IPC_ROUTE_MISSING",
                    "G5 持久化 harness 收到范围外 command",
                    false,
                    false,
                )),
            }
        });
        match routed {
            Ok(result) => CommandResponse {
                correlation_id,
                result: Some(result),
                error: None,
            },
            Err(error) => CommandResponse {
                correlation_id,
                result: None,
                error: Some(error),
            },
        }
    }

    fn temp_workspace(tag: &str, initial: &str) -> (std::path::PathBuf, std::path::PathBuf) {
        let root = std::env::temp_dir().join(format!(
            "binder_g5_persistence_{}_{}",
            std::process::id(),
            tag
        ));
        let _ = std::fs::remove_dir_all(&root);
        let document = root.join("notes/a.md");
        std::fs::create_dir_all(document.parent().unwrap()).unwrap();
        std::fs::write(&document, initial).unwrap();
        (root, document)
    }

    fn app_for(root: &std::path::Path) -> tauri::App<MockRuntime> {
        let mut conn = Connection::open_in_memory().unwrap();
        db::migrate(&mut conn).unwrap();
        workspace::lifecycle::open_workspace(&mut conn, &root.to_string_lossy()).unwrap();
        mock_builder()
            .manage(AppState {
                db: std::sync::Arc::new(Mutex::new(conn)),
                registry: build_registry(),
                assist_terminals: std::sync::Arc::new(Mutex::new(HashMap::new())),
                active_agent_turns: Arc::new(Mutex::new(HashMap::new())),
            })
            .invoke_handler(tauri::generate_handler![mock_dispatch])
            .build(mock_context(noop_assets()))
            .unwrap()
    }

    fn invoke(
        webview: &tauri::WebviewWindow<MockRuntime>,
        command: &str,
        params: serde_json::Value,
    ) -> serde_json::Value {
        invoke_result(webview, command, params)
            .unwrap_or_else(|error| panic!("{command} 返回 {}: {}", error.code, error.message))
    }

    fn invoke_result(
        webview: &tauri::WebviewWindow<MockRuntime>,
        command: &str,
        params: serde_json::Value,
    ) -> Result<serde_json::Value, IpcError> {
        let correlation_id = format!("g5-{command}");
        let response = get_ipc_response(
            webview,
            tauri::webview::InvokeRequest {
                cmd: "dispatch".into(),
                callback: tauri::ipc::CallbackFn(0),
                error: tauri::ipc::CallbackFn(1),
                url: "tauri://localhost".parse().unwrap(),
                body: serde_json::json!({
                    "request": {
                        "command": command,
                        "correlation_id": correlation_id,
                        "params": params
                    }
                })
                .into(),
                headers: Default::default(),
                invoke_key: tauri::test::INVOKE_KEY.to_string(),
            },
        )
        .unwrap_or_else(|error| panic!("Tauri IPC 拒绝 {command}: {error}"))
        .deserialize::<CommandResponse>()
        .unwrap();
        assert_eq!(response.correlation_id, correlation_id);
        if let Some(error) = response.error {
            return Err(error);
        }
        Ok(response
            .result
            .unwrap_or_else(|| panic!("{command} 缺少 result")))
    }

    /// 用生产空白模板构造最小合法 PPTX，并把标题占位符文本替换为给定值。
    /// 原用例依赖已删除的 `pptx-preview-samples/商务汇报.pptx`；此处改为确定性构造，
    /// propose/repropose/权限/冲突/基线断言全部保留，仅把操作类型从 chart_value 换成 title。
    fn fixture_pptx_with_title(title: &str) -> Vec<u8> {
        use std::io::{Cursor, Read, Write};
        let blank = crate::doc::pptx_template::create_blank_pptx_bytes().expect("blank pptx");
        let mut archive = zip::ZipArchive::new(Cursor::new(blank)).expect("zip archive");
        let mut out = Cursor::new(Vec::new());
        {
            let mut writer = zip::ZipWriter::new(&mut out);
            for index in 0..archive.len() {
                let mut entry = archive.by_index(index).expect("zip entry");
                let name = entry.name().to_string();
                let mut data = Vec::new();
                entry.read_to_end(&mut data).expect("read entry");
                if name == "ppt/slides/slide1.xml" {
                    let xml = String::from_utf8(data).expect("utf8 slide");
                    data = xml.replace("演示文稿标题", title).into_bytes();
                }
                writer
                    .start_file(name, zip::write::FileOptions::default())
                    .expect("start file");
                writer.write_all(&data).expect("write entry");
            }
            writer.finish().expect("finish zip");
        }
        out.into_inner()
    }

    // covers: BR-DE-DATA-001, BR-DE-STATE-001, BR-AG-DATA-003, BR-SYS-STATE-005
    #[test]
    fn pptx_reproposal_revalidates_source_target_and_disk_through_ipc() {
        use serde_json::json;
        use sha2::{Digest, Sha256};
        let (root, _) = temp_workspace("pptx_reproposal", "");
        let source = fixture_pptx_with_title("5");
        let path = root.join("slides.pptx");
        std::fs::write(&path, &source).unwrap();
        let app = app_for(&root);
        let view = tauri::WebviewWindowBuilder::new(&app, "pptx-review", Default::default())
            .build()
            .unwrap();
        let state = app.state::<AppState>();
        let db_path = root.join("review.db");
        let mut persistent = db::open_and_migrate(&db_path).unwrap();
        workspace::lifecycle::open_workspace(&mut persistent, &root.to_string_lossy()).unwrap();
        *lock_db(&state).unwrap() = persistent;
        let ws = active_ws(&state).unwrap();
        let grant = |run: &str| {
            let db = lock_db(&state).unwrap();
            db.execute("INSERT INTO task_runs(task_run_id,workspace_id,session_id,status,created_at,updated_at) VALUES (?1,?2,'session','active',1,1)",(run,&ws.workspace_id)).unwrap();
            let targets =
                ag::target_set::initial_for_turn(&root, "turn", Some("slides.pptx"), &[], &[], &[])
                    .unwrap();
            ag::target_set::persist_for_task_run(&db, run, &targets).unwrap();
        };
        grant("first");
        let args = json!({"workspaceId":ws.workspace_id,"relPath":"slides.pptx","taskRunId":"first",
            "baseSha256":format!("{:x}",Sha256::digest(&source)), "operation":{"kind":"title","page":0,"id":"2","old":"5","new":"12"}});
        let mut wrong = args.clone();
        wrong["operation"]["id"] = json!("missing-object");
        assert_eq!(
            invoke_result(&view, "de.propose_pptx", wrong)
                .unwrap_err()
                .code,
            "DE_PPTX_OPERATION_INVALID"
        );
        let mut unauthorized = args.clone();
        std::fs::write(root.join("other.pptx"), &source).unwrap();
        unauthorized["relPath"] = json!("other.pptx");
        assert_eq!(
            invoke_result(&view, "de.propose_pptx", unauthorized)
                .unwrap_err()
                .code,
            "DE_EDIT_TARGET_NOT_AUTHORIZED"
        );
        let original = invoke(&view, "de.propose_pptx", args)["diff_id"].clone();
        let mut replay = json!({"workspaceId":ws.workspace_id,"relPath":"slides.pptx","taskRunId":"first","sourceDiffId":original});
        assert_eq!(
            invoke_result(&view, "de.repropose_pptx", replay.clone())
                .unwrap_err()
                .code,
            "DE_PPTX_NOT_REPLAYABLE"
        );
        {
            let mut db = lock_db(&state).unwrap();
            *db = db::open_and_migrate(&db_path).unwrap();
            de::lifecycle::sweep_all_workspaces_on_startup(&db).unwrap();
            db.execute(
                "UPDATE task_runs SET status='interrupted' WHERE task_run_id='first'",
                [],
            )
            .unwrap();
        }
        assert_eq!(
            invoke_result(&view, "de.repropose_pptx", replay.clone())
                .unwrap_err()
                .code,
            "DE_EDIT_TARGET_NOT_AUTHORIZED"
        );
        grant("next");
        replay["taskRunId"] = json!("next");
        std::fs::write(&path, b"externally edited").unwrap();
        assert_eq!(
            invoke_result(&view, "de.repropose_pptx", replay.clone())
                .unwrap_err()
                .code,
            "WS_SAVE_CONFLICT"
        );
        assert!(
            de::lifecycle::list_pending(&lock_db(&state).unwrap(), &ws.workspace_id)
                .unwrap()
                .is_empty()
        );
        std::fs::write(&path, &source).unwrap();
        let later = invoke(&view, "de.repropose_pptx", replay.clone());
        let details = route_list_diff_details(
            &CommandRequest {
                command: "de.list_diffs".into(),
                correlation_id: "inspect".into(),
                params: json!({"diffIds":[original,later["diff_id"]]}),
            },
            &state,
        )
        .unwrap();
        let new_card = details
            .as_array()
            .unwrap()
            .iter()
            .find(|card| card["diff_id"] == later["diff_id"])
            .unwrap();
        assert_eq!(new_card["source_diff_id"], original);
        assert_eq!(new_card["projection"]["before_text"], "5");
        assert_eq!(new_card["projection"]["after_text"], "12");
        assert_ne!(later["diff_id"], original);
        assert_eq!(later["source_diff_id"], original);
        assert_eq!(later["status"], "pending");
        assert_eq!(invoke(&view, "de.repropose_pptx", replay), later);
        let db = lock_db(&state).unwrap();
        assert_eq!(
            de::lifecycle::list_pending(&db, &ws.workspace_id)
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            workspace::diff_apply::current_status(&db, original.as_str().unwrap()).unwrap(),
            types::DiffStatus::Expired
        );
        let target = types::DocRef {
            workspace_id: ws.workspace_id.clone(),
            rel_path: "slides.pptx".into(),
            doc_type: "pptx".into(),
        };
        let id = later["diff_id"].as_str().unwrap();
        assert_eq!(
            de::routes::background_review_baseline(&db, id, &target, &path).unwrap(),
            Some(workspace::save::content_hash(&source))
        );
        std::fs::write(&path, b"changed while pending").unwrap();
        assert_eq!(
            de::routes::background_review_baseline(&db, id, &target, &path)
                .unwrap_err()
                .code,
            "WS_SAVE_CONFLICT"
        );
        assert_eq!(std::fs::read(&path).unwrap(), b"changed while pending");

        drop(db);
        drop(view);
        drop(app);
        std::fs::remove_dir_all(root).unwrap();
    }

    // covers: BR-ED-DATA-008, BR-WS-OBS-001, BR-WS-PERSIST-001
    #[test]
    fn text_snapshot_restores_baseline_and_saves_existing_file_through_ipc() {
        let (root, _) = temp_workspace("text_snapshot_baseline", "");
        let app = app_for(&root);
        let webview = tauri::WebviewWindowBuilder::new(&app, "snapshot-test", Default::default())
            .build()
            .unwrap();
        for (name, format, content_format, draft) in [
            ("plain.txt", "text", "text", "粘贴正文\n第二行"),
            ("note.md", "markdown", "text", "# Markdown 草稿"),
            ("page.html", "html_file", "html", "<p>HTML 草稿</p>"),
        ] {
            let rel_path = format!("notes/{name}");
            let path = root.join(&rel_path);
            std::fs::write(&path, "").unwrap();
            let opened = invoke(
                &webview,
                "ws.read_doc",
                serde_json::json!({"relPath": rel_path}),
            );
            let baseline = opened["baseline"].as_str().unwrap();
            invoke(
                &webview,
                "ed.persist_session_snapshot",
                serde_json::json!({"snapshot": {
                    "relPath": rel_path, "content": draft, "baseline": baseline,
                    "editFormat": format, "contentFormat": content_format,
                    "source": "open_editor_session", "dirty": true, "sessionVersion": 2,
                    "contentHash": "draft-hash", "capturedAt": 1
                }}),
            );
            let restored = invoke(&webview, "ed.list_session_snapshots", serde_json::json!({}));
            let snapshot = restored["snapshots"]
                .as_array()
                .unwrap()
                .iter()
                .find(|snapshot| snapshot["relPath"] == rel_path)
                .unwrap();
            assert_eq!(snapshot["content"], draft);
            assert_eq!(snapshot["baseline"], baseline);
            assert_eq!(snapshot["dirty"], true);
            assert_eq!(snapshot["editFormat"], format);
            let saved = invoke(
                &webview,
                "ws.save_doc",
                serde_json::json!({
                    "relPath": rel_path, "content": draft, "baseline": snapshot["baseline"], "override": false
                }),
            );
            assert_ne!(saved["baseline"], opened["baseline"]);
            assert_eq!(std::fs::read_to_string(path).unwrap(), draft);
        }
        drop(webview);
        drop(app);
        std::fs::remove_dir_all(root).unwrap();
    }

    // covers: BR-ED-DATA-008
    #[test]
    fn bdocx_snapshot_persists_and_restores_page_setup_through_ipc() {
        let (root, _) = temp_workspace("bdocx_page_setup_snapshot", "");
        let app = app_for(&root);
        let webview =
            tauri::WebviewWindowBuilder::new(&app, "page-setup-snapshot-test", Default::default())
                .build()
                .unwrap();
        let page_setup = serde_json::json!({
            "paperSize": "Letter",
            "orientation": "landscape",
            "marginTopMm": 20.0,
            "marginRightMm": 18.0,
            "marginBottomMm": 20.0,
            "marginLeftMm": 18.0,
            "columns": 2,
            "pageColor": "#FEF3C7",
            "headerText": "草稿页眉",
            "footerText": "草稿页脚",
            "showPageNumber": true,
            "watermark": "DRAFT"
        });
        invoke(
            &webview,
            "ed.persist_session_snapshot",
            serde_json::json!({
                "snapshot": {
                    "relPath": "notes/a.draft.docx",
                    "content": "<p>BDocx 未保存草稿</p>",
                    "baseline": "998877",
                    "editFormat": "bdocx",
                    "contentFormat": "html",
                    "source": "open_editor_session",
                    "dirty": true,
                    "sessionVersion": 3,
                    "contentHash": "bdocx-draft-hash",
                    "pageSetup": page_setup,
                    "capturedAt": 1
                }
            }),
        );
        let restored = invoke(&webview, "ed.list_session_snapshots", serde_json::json!({}));
        let snapshot = restored["snapshots"]
            .as_array()
            .unwrap()
            .iter()
            .find(|s| s["relPath"] == "notes/a.draft.docx")
            .unwrap();
        assert_eq!(snapshot["pageSetup"], page_setup);
        assert_eq!(snapshot["baseline"], "998877");
        assert_eq!(snapshot["editFormat"], "bdocx");
        drop(webview);
        drop(app);
        std::fs::remove_dir_all(root).unwrap();
    }

    fn generate_diff(
        webview: &tauri::WebviewWindow<MockRuntime>,
        before_snapshot: &str,
        after_content: &str,
    ) -> String {
        invoke(
            webview,
            "de.generate_diff",
            serde_json::json!({
                "relPath": "notes/a.md",
                "afterContent": after_content,
                "beforeSnapshot": before_snapshot,
                "originModule": "AG",
                "originTask": "g5-system-harness",
                "anchorLocate": "located"
            }),
        )["diff_id"]
            .as_str()
            .unwrap()
            .to_string()
    }

    // covers: BR-SYS-DATA-003
    // covers: BR-DE-STATE-001
    // covers: BR-WS-PERSIST-001
    // covers: BR-WS-OBS-001
    // Tauri Mock Webview → 生产注册/路由 → DE 接受 → WS 保存 → 真实 DiskState → 第二次 IPC 重开。
    #[test]
    fn accepted_draft_saves_to_disk_and_reopens_through_tauri_ipc() {
        let initial = "# 初始\n\n正文\n";
        let accepted = "# 已接受\n\n更新正文\n";
        let (root, document) = temp_workspace("accepted", initial);
        let app = app_for(&root);
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();

        let opened = invoke(
            &webview,
            "ws.read_doc",
            serde_json::json!({ "relPath": "notes/a.md" }),
        );
        assert_eq!(opened["content"], initial);
        let baseline = opened["baseline"].as_str().unwrap();
        let diff_id = generate_diff(&webview, baseline, accepted);

        invoke(
            &webview,
            "de.accept_draft_diff",
            serde_json::json!({ "diffId": diff_id, "applyContext": "current_editor" }),
        );
        invoke(
            &webview,
            "ws.save_doc",
            serde_json::json!({
                "relPath": "notes/a.md",
                "content": accepted,
                "baseline": baseline,
                "override": false
            }),
        );

        assert_eq!(std::fs::read_to_string(&document).unwrap(), accepted);
        let reopened = invoke(
            &webview,
            "ws.read_doc",
            serde_json::json!({ "relPath": "notes/a.md" }),
        );
        assert_eq!(reopened["content"], accepted);
        assert_ne!(reopened["baseline"], opened["baseline"]);

        let state = app.state::<AppState>();
        let conn = state.db.lock().unwrap();
        let (status, effect_status): (String, String) = conn
            .query_row(
                "SELECT status, effect_status FROM pending_diffs WHERE diff_id = ?1",
                [&diff_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!(status, "accepted");
        assert_eq!(effect_status, "saved");
        drop(conn);
        drop(webview);
        drop(app);
        let _ = std::fs::remove_dir_all(root);
    }

    // covers: BR-WS-PERSIST-001
    // covers: BR-WS-DATA-001
    // 代理新建保存＝创建（D-NEW / REQ-WS-006，A-WS-M-S-01 §2.1）：baseline=null 且目标（含父目录）不存在 →
    // 创建父目录 + 原子落盘成功，时间轴节点恰一（V-N2）。手动新建（ws.create_doc 立即建文件）不在此路径。
    #[test]
    fn agent_create_save_creates_file_and_parent_dir() {
        let (root, _) = temp_workspace("agent-create", "");
        let app = app_for(&root);
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();

        let result = invoke(
            &webview,
            "ws.save_doc",
            serde_json::json!({
                "relPath": "agent/new/a.md", // 父目录 agent/new 不存在
                "content": "# 代理新建\n",
                "baseline": serde_json::Value::Null,
                "override": false
            }),
        );
        assert!(
            result.get("baseline").is_some(),
            "保存＝创建应返回新 baseline"
        );

        let created = root.join("agent/new/a.md");
        assert_eq!(
            std::fs::read_to_string(&created).unwrap(),
            "# 代理新建\n",
            "代理新建保存后才创建文件（含父目录）"
        );
        // V-N2：时间轴节点恰一个。
        let state = app.state::<AppState>();
        let conn = state.db.lock().unwrap();
        let n: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM timeline WHERE rel_path = 'agent/new/a.md'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(n, 1);
        drop(conn);
        drop(webview);
        drop(app);
        let _ = std::fs::remove_dir_all(root);
    }

    // covers: BR-WS-OBS-001
    // V-N4：代理新建保存时目标已被外部创建 → WS_EXISTS 冲突，不覆盖、保留外部内容。
    #[test]
    fn agent_create_save_refuses_externally_created_target() {
        let (root, document) = temp_workspace("agent-conflict", "外部创建的内容\n");
        let app = app_for(&root);
        let app_handle = app.handle();
        let state = app.state::<AppState>();

        let routed = route_edit_persistence_command(
            &CommandRequest {
                command: "ws.save_doc".into(),
                correlation_id: "test-agent-conflict".into(),
                params: serde_json::json!({
                    "relPath": "notes/a.md",
                    "content": "代理内容\n",
                    "baseline": serde_json::Value::Null,
                    "override": false
                }),
            },
            &state,
            &app_handle,
        )
        .expect("ws.save_doc 已注册");
        let err = routed.expect_err("baseline=null 且目标已存在应拒绝覆盖");
        assert_eq!(err.code, "WS_EXISTS");
        assert_eq!(
            std::fs::read_to_string(&document).unwrap(),
            "外部创建的内容\n",
            "不得覆盖外部创建文件"
        );
        drop(app);
        let _ = std::fs::remove_dir_all(root);
    }

    // covers: BR-CORE-STATE-003
    // 后台卡待裁决期间打开目标文档后，迁移确认只保留 Pending；不接受、不写 DiskState。
    #[test]
    fn opened_background_diff_migrates_to_logical_review_without_disk_write() {
        let initial = "# 初始\n\n正文\n";
        let proposed = "# 初始\n\n迁移后的绿色预览\n";
        let (root, document) = temp_workspace("promote-open", initial);
        let app = app_for(&root);
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();

        let opened = invoke(
            &webview,
            "ws.read_doc",
            serde_json::json!({ "relPath": "notes/a.md" }),
        );
        let diff_id = generate_diff(&webview, opened["baseline"].as_str().unwrap(), proposed);

        let promoted = invoke(
            &webview,
            "de.promote_pending_diff_on_open",
            serde_json::json!({ "diffId": diff_id }),
        );

        assert_eq!(promoted["pending"], true);
        assert_eq!(std::fs::read_to_string(&document).unwrap(), initial);
        let state = app.state::<AppState>();
        let conn = state.db.lock().unwrap();
        let status: String = conn
            .query_row(
                "SELECT status FROM pending_diffs WHERE diff_id = ?1",
                [&diff_id],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(status, "pending");
        drop(conn);
        drop(webview);
        drop(app);
        let _ = std::fs::remove_dir_all(root);
    }

    // covers: BR-SYS-DATA-003
    // covers: BR-DE-STATE-001
    // covers: BR-WS-PERSIST-001
    // 同一 Webview IPC harness 验证拒绝不写 DiskState，第二次读取仍观察原文且无时间轴节点。
    #[test]
    fn rejected_diff_keeps_disk_and_reopen_unchanged_through_tauri_ipc() {
        let initial = "# 原文\n\n保持不变\n";
        let (root, document) = temp_workspace("rejected", initial);
        let app = app_for(&root);
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();

        let opened = invoke(
            &webview,
            "ws.read_doc",
            serde_json::json!({ "relPath": "notes/a.md" }),
        );
        let diff_id = generate_diff(
            &webview,
            opened["baseline"].as_str().unwrap(),
            "# 不应落盘\n",
        );
        invoke(
            &webview,
            "de.reject_diff",
            serde_json::json!({ "diffId": diff_id }),
        );

        assert_eq!(std::fs::read_to_string(&document).unwrap(), initial);
        let reopened = invoke(
            &webview,
            "ws.read_doc",
            serde_json::json!({ "relPath": "notes/a.md" }),
        );
        assert_eq!(reopened["content"], initial);
        assert_eq!(reopened["baseline"], opened["baseline"]);

        let state = app.state::<AppState>();
        let conn = state.db.lock().unwrap();
        let status: String = conn
            .query_row(
                "SELECT status FROM pending_diffs WHERE diff_id = ?1",
                [&diff_id],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(status, "rejected");
        let workspace = workspace::lifecycle::active_workspace(&conn)
            .unwrap()
            .unwrap();
        let target = crate::types::DocRef {
            workspace_id: workspace.workspace_id,
            rel_path: "notes/a.md".into(),
            doc_type: "md".into(),
        };
        assert!(workspace::timeline::list_timeline(&conn, &target)
            .unwrap()
            .is_empty());
        drop(conn);
        drop(webview);
        drop(app);
        let _ = std::fs::remove_dir_all(root);
    }

    // covers: BR-SYS-DATA-003
    // SYS-UPG-01 架构守卫 1：build_registry() 与 dispatch()/route_edit_persistence_command() 必须 100% 双向对齐，无重复注册、无孤立注册、无未注册路由。
    #[test]
    fn dispatch_registry_and_route_table_are_bijective() {
        use std::collections::BTreeSet;

        let manifest_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        let lib_src =
            std::fs::read_to_string(manifest_dir.join("src/lib.rs")).expect("读取 src/lib.rs 失败");

        let reg_start = lib_src
            .find("fn build_registry()")
            .expect("缺少 build_registry");
        let route_edit_start = lib_src
            .find("fn route_edit_persistence_command")
            .expect("缺少 route_edit_persistence_command");
        let dispatch_start = lib_src.find("fn dispatch(").expect("缺少 dispatch");
        let dispatch_end = lib_src
            .find("fn clamp_initial_window_width")
            .expect("缺少 clamp_initial_window_width");

        let reg_block = &lib_src[reg_start..route_edit_start];
        let route_block = &lib_src[route_edit_start..dispatch_end];
        assert!(dispatch_start > route_edit_start);

        let mut registered_vec = Vec::new();
        for line in reg_block.lines() {
            let trimmed = line.trim();
            if let Some(rest) = trimmed.strip_prefix("reg.register(\"") {
                if let Some(end) = rest.find('"') {
                    registered_vec.push(rest[..end].to_string());
                }
            }
        }
        let registered: BTreeSet<String> = registered_vec.iter().cloned().collect();
        assert_eq!(
            registered_vec.len(),
            registered.len(),
            "build_registry() 存在重复注册的 command"
        );
        assert!(
            !registered.is_empty(),
            "build_registry() 不应为空"
        );

        let mut routed = BTreeSet::new();
        for line in route_block.lines() {
            let trimmed = line.trim();
            if trimmed.starts_with("//") {
                continue;
            }
            // 只抽取 match 分支模式（`=>` 左侧）中的 `"prefix.action"` 命令字面量。
            let lhs = match trimmed.split_once("=>") {
                Some((left, _)) => left,
                None => continue,
            };
            let bytes = lhs.as_bytes();
            let mut i = 0;
            while i < bytes.len() {
                if bytes[i] == b'"' {
                    if let Some(rel_end) = lhs[i + 1..].find('"') {
                        let candidate = &lhs[i + 1..i + 1 + rel_end];
                        let is_cmd = candidate.contains('.')
                            && candidate.bytes().all(|b| {
                                b.is_ascii_lowercase()
                                    || b.is_ascii_digit()
                                    || b == b'.'
                                    || b == b'_'
                            });
                        if is_cmd {
                            routed.insert(candidate.to_string());
                        }
                        i = i + 1 + rel_end + 1;
                        continue;
                    }
                }
                i += 1;
            }
        }

        let reg_without_route: Vec<_> = registered.difference(&routed).cloned().collect();
        let route_without_reg: Vec<_> = routed.difference(&registered).cloned().collect();
        assert!(
            reg_without_route.is_empty(),
            "已注册但未在 dispatch 路由的 command: {reg_without_route:?}"
        );
        assert!(
            route_without_reg.is_empty(),
            "已路由但未在 build_registry 注册的 command: {route_without_reg:?}"
        );
    }

    // covers: BR-SYS-DATA-003, BR-SYS-VERIFY-003
    // SYS-UPG-01 架构守卫 2（T3 精选）：绕过 dispatch 的直调 #[tauri::command] 必须全部在 SYS 评审白名单内（同步 A-SYS-I-P-02 §3.1），禁止私自偷渡新直调命令。
    #[test]
    fn direct_tauri_commands_match_reviewed_sys_allowlist() {
        use std::collections::BTreeSet;

        let manifest_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        let lib_src =
            std::fs::read_to_string(manifest_dir.join("src/lib.rs")).expect("读取 src/lib.rs 失败");
        let invoke_start = lib_src
            .find(".invoke_handler(")
            .expect("缺少 invoke_handler");
        let build_start = lib_src
            .find(".build(tauri::generate_context!())")
            .expect("缺少 build");
        let section = &lib_src[invoke_start..build_start];

        let mut actual = BTreeSet::new();
        let mut cursor = section;
        while let Some(pos) = cursor.find("tauri::generate_handler![") {
            let after = &cursor[pos + "tauri::generate_handler![".len()..];
            let end = after.find(']').expect("generate_handler! 未闭合");
            let body = &after[..end];
            for item in body.split(',') {
                let sym = item
                    .lines()
                    .map(|l| l.split("//").next().unwrap_or("").trim())
                    .collect::<String>();
                if !sym.is_empty() {
                    actual.insert(sym);
                }
            }
            cursor = &after[end + 1..];
        }

        let expected: BTreeSet<String> = [
            // 统一信封入口
            "dispatch",
            // 流式代理回合 / 辅助续写（Tauri Channel<T>）
            "ag_start_turn",
            "ag::history_routes::ag_compact_session",
            "ag_cancel_turn",
            "ag::turn_control::ag_steer_turn",
            "ag::turn_runtime::ag_supply_context",
            "ag_ack_preview",
            "ag_request_assist",
            "ag_finish_assist",
            // 附件与模型能力探针
            "ag::attachments::ag_stage_attachment",
            "ag::attachments::ag_unstage_attachment",
            "ag::attachments::ag_read_attachment_preview",
            "ag::attachments::ag_probe_model_capabilities",
            // SYS 反向 UI 桥接 / 离屏渲染 / 运行时目录同步握手
            "ag_ui_tool_response",
            "ag_offscreen_ready",
            "sys_sync_ui_action_availability",
            "sys_sync_ude_op_catalog",
            // 云端鉴权 / 订阅门控 / BYOK（独立状态机与安全存储链路）
            "byok_upload",
            "byok_list_providers",
            "byok_delete_key",
            "byok_test_connection",
            "list_models",
            "ent::commands::ent_subscription_status",
            "ent::commands::ent_telemetry_get_opt_in",
            "ent::commands::ent_telemetry_set_opt_in",
            "ent::commands::ent_telemetry_emit",
            "acct::commands::acct_status",
            "acct::commands::acct_login",
            "acct::commands::acct_logout",
            // debug_assertions 专用验证与开发日志命令
            "ag::verification::ag_verify_run",
            "ag::verification::ag_verify_cancel",
            "ag::dev_log::ag_dev_log_ingest",
            "ag::dev_log::ag_dev_log_snapshot",
        ]
        .into_iter()
        .map(String::from)
        .collect();

        let unreviewed: Vec<_> = actual.difference(&expected).cloned().collect();
        let stale: Vec<_> = expected.difference(&actual).cloned().collect();
        assert!(
            unreviewed.is_empty(),
            "发现未在 A-SYS-I-P-02 §3.1 登记的直调 #[tauri::command]: {unreviewed:?}"
        );
        assert!(
            stale.is_empty(),
            "直调命令白名单存在已移除的陈旧条目，请同步清理 A-SYS-I-P-02 与本测试: {stale:?}"
        );
    }

    // covers: BR-SYS-DATA-003
    // SYS-UPG-01/02 架构守卫 3：X-FORBID-003 Rust SYS 底座全路径反向依赖棘轮——扫描全部 `crate::<biz>::`（含 use 与内联调用），冻结既有历史例外只减不增。
    #[test]
    fn sys_rust_base_modules_respect_x_forbid_003_ratchet() {
        use std::collections::BTreeSet;

        let manifest_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        let sys_own_mods = ["ipc", "types", "db", "session", "sm_events", "action_engine"];

        let frozen_inline_deps: BTreeSet<String> = [
            // 历史开发日志观测直调（后续可抽 SYS trait 收口，只减不增）
            "src/ipc/ui_bridge.rs -> crate::ag::dev_log",
            "src/ipc/offscreen_renderer.rs -> crate::ag::dev_log",
            // action_engine 既有业务上下文/工作区路径耦合（只减不增）
            "src/action_engine/handles.rs -> crate::ag::blocks",
            "src/action_engine/handles.rs -> crate::workspace::resolve_in_workspace",
            "src/action_engine/handles.rs -> crate::workspace::listing",
            "src/action_engine/router.rs -> crate::ag::blocks",
            "src/action_engine/registry.rs -> crate::ag::action_providers",
        ]
        .into_iter()
        .map(String::from)
        .collect();

        let all_sys_files = [
            "src/ipc/mod.rs",
            "src/ipc/ui_bridge.rs",
            "src/ipc/offscreen_renderer.rs",
            "src/types/mod.rs",
            "src/db/mod.rs",
            "src/session/mod.rs",
            "src/sm_events.rs",
            "src/action_engine/mod.rs",
            "src/action_engine/spec.rs",
            "src/action_engine/handles.rs",
            "src/action_engine/registry.rs",
            "src/action_engine/router.rs",
        ];

        let mut violations = BTreeSet::new();
        for rel in all_sys_files {
            let content = std::fs::read_to_string(manifest_dir.join(rel))
                .unwrap_or_else(|e| panic!("读取 {rel} 失败: {e}"));
            let prod_only = content.split("#[cfg(test)]").next().unwrap_or(&content);
            for line in prod_only.lines() {
                let trimmed = line.trim();
                if trimmed.starts_with("//") {
                    continue;
                }
                let mut rest = trimmed;
                while let Some(idx) = rest.find("crate::") {
                    let after = &rest[idx + "crate::".len()..];
                    let seg1: String = after
                        .chars()
                        .take_while(|c| c.is_ascii_alphanumeric() || *c == '_')
                        .collect();
                    if !seg1.is_empty() && !sys_own_mods.contains(&seg1.as_str()) {
                        let after_seg1 = after[seg1.len()..].strip_prefix("::").unwrap_or("");
                        let seg2: String = after_seg1
                            .chars()
                            .take_while(|c| c.is_ascii_alphanumeric() || *c == '_')
                            .collect();
                        let target = if seg2.is_empty() {
                            format!("crate::{seg1}")
                        } else {
                            format!("crate::{seg1}::{seg2}")
                        };
                        let edge = format!("{rel} -> {target}");
                        if !frozen_inline_deps.contains(&edge) {
                            violations.insert(edge);
                        }
                    }
                    rest = after;
                }
            }
        }
        assert!(
            violations.is_empty(),
            "SYS 底座新增未批准的业务模块反向依赖（违反 X-FORBID-003 全路径棘轮）: {violations:?}"
        );
    }

    // covers: BR-SYS-VERIFY-003, BR-SYS-STATE-009
    // SYS-UPG-02 架构守卫 4：前端 ALLOWED_UI_VIEW_COMMANDS 与后端 action_providers 注册的 FrontendUi 命令必须双向一致，防止跨端改名漂移。
    #[test]
    fn frontend_ui_commands_and_rust_action_providers_are_aligned() {
        use std::collections::BTreeSet;

        let manifest_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        let repo_root = manifest_dir.parent().expect("src-tauri 应位于仓库根下");
        let fe_src = std::fs::read_to_string(repo_root.join("src/services/uiCommandRegistry.ts"))
            .expect("读取 src/services/uiCommandRegistry.ts 失败");
        let arr_start = fe_src
            .find("ALLOWED_UI_VIEW_COMMANDS")
            .expect("缺少 ALLOWED_UI_VIEW_COMMANDS");
        let arr_end = fe_src[arr_start..]
            .find("] as const")
            .expect("ALLOWED_UI_VIEW_COMMANDS 未以 ] as const 结束");
        let arr_body = &fe_src[arr_start..arr_start + arr_end];

        let mut fe_cmds = BTreeSet::new();
        for line in arr_body.lines() {
            let t = line.trim();
            if let Some(rest) = t.strip_prefix('"') {
                if let Some(end) = rest.find('"') {
                    let cmd = &rest[..end];
                    if cmd.starts_with("ui.") {
                        fe_cmds.insert(cmd.to_string());
                    }
                }
            }
        }
        // ui.guide.spotlight 由 router.rs 专门走 UiBridgeOp::HighlightTarget，不在 ExecCommand 表中
        fe_cmds.insert("ui.guide.spotlight".to_string());

        let providers_dir = manifest_dir.join("src/ag/action_providers");
        let mut rust_cmds = BTreeSet::new();
        for entry in std::fs::read_dir(&providers_dir).expect("读取 action_providers 目录失败") {
            let path = entry.unwrap().path();
            if path.extension().and_then(|s| s.to_str()) != Some("rs") {
                continue;
            }
            let src = std::fs::read_to_string(&path).unwrap();
            let prod_only = src.split("#[cfg(test)]").next().unwrap_or(&src);
            let mut rest = prod_only;
            while let Some(idx) = rest.find("\"ui.") {
                let after = &rest[idx + 1..];
                if let Some(end) = after.find('"') {
                    let candidate = &after[..end];
                    if candidate
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'_')
                    {
                        rust_cmds.insert(candidate.to_string());
                    }
                    rest = &after[end + 1..];
                } else {
                    break;
                }
            }
        }

        let fe_only: Vec<_> = fe_cmds.difference(&rust_cmds).cloned().collect();
        let rust_only: Vec<_> = rust_cmds.difference(&fe_cmds).cloned().collect();
        assert!(
            fe_only.is_empty() && rust_only.is_empty(),
            "前端 ALLOWED_UI_VIEW_COMMANDS 与后端 FrontendUi 注册漂移: fe_only={fe_only:?}, rust_only={rust_only:?}"
        );
    }

    // covers: BR-SYS-STATE-009, BR-SYS-DATA-003
    // SYS-UPG-02 安全守卫 5：离屏窗口仅允许只读就绪/回执命令，且主/离屏窗口均拦截外网与 file:// 导航；生产 CSP 禁止包含 localhost/127.0.0.1。
    #[test]
    fn offscreen_isolation_navigation_guard_and_prod_csp_are_strict() {
        // 1. 离屏窗口 IPC 白名单
        assert!(crate::is_offscreen_command_allowed("ag_offscreen_ready"));
        assert!(crate::is_offscreen_command_allowed("ag_ui_tool_response"));
        for forbidden in [
            "dispatch",
            "ag_start_turn",
            "byok_upload",
            "acct_logout",
            "sys_sync_ui_action_availability",
            "sys_sync_ude_op_catalog",
        ] {
            assert!(
                !crate::is_offscreen_command_allowed(forbidden),
                "offscreen-renderer 严禁调用 {forbidden}"
            );
        }

        // 2. 导航隔离：offscreen-renderer 与 main 均拒绝外网和 file://
        let dev_url = tauri::Url::parse("http://localhost:1420").unwrap();
        let evil = tauri::Url::parse("https://evil.example.com/steal").unwrap();
        let file_url = tauri::Url::parse("file:///etc/passwd").unwrap();
        let local_app = tauri::Url::parse("tauri://localhost/index.html?mode=offscreen").unwrap();
        let dev_app = tauri::Url::parse("http://localhost:1420/index.html?mode=offscreen").unwrap();

        assert!(!crate::is_webview_navigation_allowed("offscreen-renderer", &evil, Some(&dev_url), false));
        assert!(!crate::is_webview_navigation_allowed("offscreen-renderer", &evil, Some(&dev_url), true));
        assert!(!crate::is_webview_navigation_allowed("offscreen-renderer", &file_url, Some(&dev_url), false));
        assert!(!crate::is_webview_navigation_allowed("main", &evil, Some(&dev_url), false));
        assert!(crate::is_webview_navigation_allowed("offscreen-renderer", &local_app, Some(&dev_url), false));
        assert!(crate::is_webview_navigation_allowed("offscreen-renderer", &dev_app, Some(&dev_url), true));
        assert!(!crate::is_webview_navigation_allowed("offscreen-renderer", &dev_app, Some(&dev_url), false));
        assert!(!crate::is_webview_navigation_allowed("unknown-window", &local_app, Some(&dev_url), false));

        // 3. 生产 CSP 与 devCsp 拆分守卫
        let manifest_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        let conf_str = std::fs::read_to_string(manifest_dir.join("tauri.conf.json"))
            .expect("读取 tauri.conf.json 失败");
        let conf: serde_json::Value = serde_json::from_str(&conf_str).expect("解析 tauri.conf.json 失败");
        let prod_csp = conf["app"]["security"]["csp"].as_str().expect("缺少生产 csp");
        let dev_csp = conf["app"]["security"]["devCsp"].as_str().expect("缺少 devCsp");
        assert!(
            !prod_csp.contains("127.0.0.1") && !prod_csp.contains("http://localhost") && !prod_csp.contains("ws://localhost"),
            "生产 CSP 不得放行 localhost/127.0.0.1: {prod_csp}"
        );
        assert!(
            dev_csp.contains("http://localhost:*") && dev_csp.contains("ws://localhost:*"),
            "devCsp 应保留开发期本地调试放行: {dev_csp}"
        );
    }
}
