//! 从应用组合根迁入的模块运行时/路由；保持原 command 与状态机行为等价。

use crate::*;

fn doc_type_of(rel_path: &str) -> String {
    std::path::Path::new(rel_path)
        .extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| extension.to_ascii_lowercase())
        .unwrap_or_else(|| "bin".to_string())
}

fn is_docx_rel_path(rel_path: &str) -> bool {
    doc_type_of(rel_path) == "docx"
}

/// 路由 `doc.create_draft`：原生 `.docx` → 同目录草稿副本 `{stem}.draft.docx`（守界 X-FORBID-004）。
/// 默认 `overwrite=false`：若草稿已存在则不静默覆盖，直接返回 `{ rel_path, alreadyExisted: true }`；
/// 显式传入 `overwrite=true` 时才从原 `.docx` 重建。源路径若已是 BDocx（`*.draft.docx` 或已在清单中）
/// 则拒绝重复创建草稿（`DOC_DRAFT_SOURCE_IS_BDOCX`）。
pub(crate) fn route_create_draft(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    if !is_docx_rel_path(&rel_path) {
        return Err(IpcError::new(
            "DOC_UNSUPPORTED_LEGACY_FORMAT",
            "旧版二进制格式不支持创建编辑草稿，请先转换为 .docx",
            false,
            false,
        ));
    }
    let overwrite = bool_param(request, "overwrite", false);
    let p = std::path::Path::new(&rel_path);
    let stem = p
        .file_stem()
        .and_then(|s| s.to_str())
        .ok_or_else(|| IpcError::new("DOC_PATH_INVALID", "无法解析文件名", false, false))?;
    let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("docx");
    let parent = p
        .parent()
        .map(|x| x.to_string_lossy().to_string())
        .filter(|s| !s.is_empty());
    let draft_rel = match parent {
        Some(d) => format!("{d}/{stem}.draft.{ext}"),
        None => format!("{stem}.draft.{ext}"),
    };
    let (ws, abs_src) = resolve_active(state, &rel_path)?;
    let ws_root = std::path::Path::new(&ws.root_path);
    if workspace::listing::is_bdocx(ws_root, &rel_path) {
        return Err(IpcError::new(
            "DOC_DRAFT_SOURCE_IS_BDOCX",
            "当前文档已是可编辑 BDocx，无需重复创建编辑草稿",
            false,
            false,
        ));
    }
    let (_, abs_draft) = resolve_active(state, &draft_rel)?;
    if !abs_src.exists() {
        return Err(IpcError::new("DOC_NOT_FOUND", "原文档不存在", false, false));
    }
    if abs_draft.exists() && !overwrite {
        workspace::listing::mark_bdocx(ws_root, &draft_rel)?;
        return Ok(serde_json::json!({
            "rel_path": draft_rel,
            "alreadyExisted": true,
        }));
    }
    if abs_draft.exists() {
        let _ = std::fs::remove_file(&abs_draft);
    }
    std::fs::copy(&abs_src, &abs_draft).map_err(|e| {
        IpcError::new(
            "DOC_DRAFT_FAILED",
            &format!("创建草稿失败: {e}"),
            true,
            false,
        )
    })?;
    workspace::listing::mark_bdocx(ws_root, &draft_rel)?;
    Ok(serde_json::json!({
        "rel_path": draft_rel,
        "alreadyExisted": false,
    }))
}

/// 广播 SM-DOC-01 docx 开/存机转移（rel_path 为实例，A-CORE-X-L-04 Task 2-DOC）。循环机无终态。
pub(crate) fn emit_doc01<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    rel_path: &str,
    st: doc::convert::DocConvertState,
) {
    sm_events::emit_sm_state(
        app,
        sm_events::SmStatePayload::new("SM-DOC-01", rel_path, &format!("{st:?}"), false),
    );
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-202, BR-DOC-DATA-003-IO-DOC-DOC-CONVERT-202
 * type: IO
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002, BR-DOC-DATA-003
 * term_ref: TERM-DOC-001, TERM-DOC-002, TERM-DOC-003
 * boundary: in=BDocxOrEditDraftOpenRequest | out=EditableHtmlWithStyleSubsetAndPageSetupAndDiskBaseline(andOptionalStructuredProjection) | delegate=edit_chain::docx_to_edit_html,native_docx::project_edit_document
 */
/// 路由 `doc.open_for_edit`（A-DOC-I-P-01 §2 编辑链）：docx → 可编辑 HTML 与 `page_setup`（纯 Rust
/// 原生 OOXML 解析，保留样式子集供 TipTap）；回 baseline（docx 字节内容哈希）供保存冲突保护
/// （SM-WS-01）。转换失败回 convert_failed 不建会话（对接 SM-DOC-01 OpenError / ed loadFail）。
pub(crate) fn route_open_for_edit<R: tauri::Runtime>(
    request: &CommandRequest,
    state: &AppState,
    app: &tauri::AppHandle<R>,
) -> Result<serde_json::Value, IpcError> {
    use doc::convert::{transition, DocConvertEvent, DocConvertState};
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let (ws, abs) = resolve_active(state, &rel_path)?;
    if is_docx_rel_path(&rel_path)
        && !workspace::listing::is_bdocx(std::path::Path::new(&ws.root_path), &rel_path)
    {
        return Err(IpcError::new(
            "DOC_NOT_BDOCX",
            "原生 docx 不能直接编辑，请先创建 BDocx",
            false,
            false,
        ));
    }
    // 加载基线：docx 原始字节内容哈希（供 save_from_edit 校验外部变更，BR-WS-OBS-001）。
    let baseline = std::fs::read(&abs)
        .map(|b| workspace::save::content_hash(&b))
        .map_err(|e| {
            IpcError::new(
                "DOC_READ_FAILED",
                &format!("读 docx 失败: {e}"),
                true,
                false,
            )
        })?;
    // ① 集成：开始打开转换 → OpenConverting（经 SM-DOC-01）。
    let opening = transition(DocConvertState::Idle, DocConvertEvent::OpenDocx)
        .expect("SM-DOC-01: Idle+OpenDocx→OpenConverting");
    emit_doc01(app, &rel_path, opening);
    // 编辑链：docx → HTML；extract-media 工作目录按文档隔离（图片解出供编辑器；缓存策略实现期）。
    let work_dir = doc::image_media::edit_media_dir(baseline);
    // 需要投影时走一次读取同时产出 HTML + 原生块投影的入口；否则保持既有打开路径与耗时。
    let want_projection = bool_param(request, "projection", false);
    let opened = if want_projection {
        doc::edit_chain::docx_to_edit_with_projection(&abs, &work_dir)
            .map(|(edit_model, projection)| (edit_model, Some(projection)))
    } else {
        doc::edit_chain::docx_to_edit_html(&abs, &work_dir).map(|edit_model| (edit_model, None))
    };
    match opened {
        Ok((edit_model, projection)) => {
            if let Err(error) = doc::image_media::authorize_media_files(app, &work_dir) {
                let st = transition(opening, DocConvertEvent::ConvertFail)
                    .expect("OpenConverting+ConvertFail→OpenError");
                emit_doc01(app, &rel_path, st);
                return Err(error);
            }
            let st = transition(opening, DocConvertEvent::ConvertOk)
                .expect("OpenConverting+ConvertOk→Ready");
            emit_doc01(app, &rel_path, st);
            // 图文呈现（BR-DOC-DATA-002 嵌入图片必需子集）：extract-media 把图片解到 work_dir（按 baseline
            // 隔离），HTML 内为相对 `media/…` 路径。逐文件授权入 asset 协议 scope（最小暴露，同 prv.media_src，
            // X-FORBID-004 守界由后端把关）；回 media_base 供前端将相对 <img src> 改写为 asset URL（只读呈现）。
            // 结构化投影为可选只读附加字段（BDOCX-STRUCTURED-EDIT-PROTOCOL-01）：默认关闭时响应与既有形状逐字段一致。
            let projection = match projection {
                Some(projection) => Some(serde_json::to_value(projection).map_err(|e| {
                    IpcError::new(
                        "DOC_PROJECTION_FAILED",
                        &format!("结构化投影序列化失败: {e}"),
                        false,
                        false,
                    )
                })?),
                None => None,
            };
            let mut response = serde_json::json!({
                "format": "html",
                "html": edit_model.html,
                "baseline": baseline.to_string(),
                "media_base": work_dir.to_string_lossy(),
                "style_report": edit_model.style_report,
                "page_setup": edit_model.page_setup,
            });
            if let (Some(projection), Some(object)) = (projection, response.as_object_mut()) {
                object.insert("projection".to_string(), projection);
            }
            Ok(response)
        }
        Err(e) => {
            // 转换失败：不建编辑会话，OpenError（原文件不受影响）。
            let st = transition(opening, DocConvertEvent::ConvertFail)
                .expect("OpenConverting+ConvertFail→OpenError");
            emit_doc01(app, &rel_path, st);
            Err(e)
        }
    }
}

/// 恢复持久化 BDocx LogicalState 的显示媒体：前端只回稳定 HTML 相对引用和原加载 baseline，
/// 后端据此授权同一媒体目录。缓存缺失时，只有磁盘仍与该 baseline 相同才允许重新抽取；磁盘已变化
/// 则保留保存冲突，不用新文档媒体替换旧草稿媒体。
pub(crate) fn route_restore_edit_media<R: tauri::Runtime>(
    request: &CommandRequest,
    state: &AppState,
    app: &tauri::AppHandle<R>,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let html = request
        .params
        .get("html")
        .and_then(|value| value.as_str())
        .ok_or_else(|| IpcError::new("DOC_HTML_REQUIRED", "缺少 html 参数", false, false))?;
    let requested_baseline = optional_u64_param(request, "baseline", "DOC_BASELINE_INVALID")?;
    let (ws, abs) = resolve_active(state, &rel_path)?;
    if !is_docx_rel_path(&rel_path)
        || !workspace::listing::is_bdocx(std::path::Path::new(&ws.root_path), &rel_path)
    {
        return Err(IpcError::new(
            "DOC_NOT_BDOCX",
            "只有 BDocx 编辑会话可以恢复编辑媒体",
            false,
            false,
        ));
    }
    let current = std::fs::read(&abs).map_err(|error| {
        IpcError::new(
            "DOC_READ_FAILED",
            &format!("读 BDocx 失败: {error}"),
            true,
            false,
        )
    })?;
    let current_baseline = workspace::save::content_hash(&current);
    let baseline = requested_baseline.unwrap_or(current_baseline);
    let work_dir = doc::image_media::edit_media_dir(baseline);
    doc::image_media::materialize_project_images_for_html(
        std::path::Path::new(&ws.root_path),
        baseline,
        html,
    )?;
    let initial = doc::image_media::inspect_html_resources(html, Some(&work_dir))?;
    if !initial.missing_resources.is_empty() {
        if current_baseline != baseline {
            return Err(IpcError::new(
                "DOC_IMAGE_MEDIA_RESTORE_CONFLICT",
                &format!(
                    "旧编辑媒体已不存在，且磁盘 BDocx 已偏离会话基线；缺失资源：{}",
                    initial.missing_resources.join("、")
                ),
                false,
                false,
            ));
        }
        // 只借同基线源文档重建媒体目录；持久化草稿 HTML 仍是 LogicalState，不被转换结果替换。
        let _ = doc::edit_chain::docx_to_edit_html(&abs, &work_dir)?;
        // docx 重抽取可能重建 media 子目录；项目来源图片按持久化 path/hash 再物化一次。
        doc::image_media::materialize_project_images_for_html(
            std::path::Path::new(&ws.root_path),
            baseline,
            html,
        )?;
        let rebuilt = doc::image_media::inspect_html_resources(html, Some(&work_dir))?;
        if !rebuilt.missing_resources.is_empty() {
            return Err(IpcError::new(
                "DOC_IMAGE_RESOURCE_MISSING",
                &format!(
                    "重建同基线编辑媒体后仍缺失资源：{}",
                    rebuilt.missing_resources.join("、")
                ),
                true,
                false,
            ));
        }
    } else {
        std::fs::create_dir_all(&work_dir).map_err(|error| {
            IpcError::new(
                "DOC_IMAGE_MEDIA_RESTORE_FAILED",
                &format!("创建编辑媒体目录失败: {error}"),
                true,
                false,
            )
        })?;
    }
    doc::image_media::authorize_media_files(app, &work_dir)?;
    let page_setup = if current_baseline == baseline { Some(doc::native_docx::read_page_setup(&current)?) } else { None };
    Ok(serde_json::json!({
        "page_setup": page_setup,
        "baseline": baseline.to_string(),
        "media_base": work_dir.to_string_lossy(),
    }))
}

pub(crate) fn route_import_project_image<R: tauri::Runtime>(
    request: &CommandRequest,
    state: &AppState,
    app: &tauri::AppHandle<R>,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let baseline =
        optional_u64_param(request, "baseline", "DOC_BASELINE_INVALID")?.ok_or_else(|| {
            IpcError::new(
                "DOC_BASELINE_REQUIRED",
                "导入 BDocx 图片必须携带当前编辑会话 baseline",
                false,
                false,
            )
        })?;
    let (workspace, _) = resolve_active(state, &rel_path)?;
    let workspace_root = std::path::Path::new(&workspace.root_path);
    if !is_docx_rel_path(&rel_path) || !workspace::listing::is_bdocx(workspace_root, &rel_path) {
        return Err(IpcError::new(
            "DOC_NOT_BDOCX",
            "只有 BDocx 编辑会话可以受控导入本地图片",
            false,
            false,
        ));
    }
    let source_path = request
        .params
        .get("sourcePath")
        .and_then(|value| value.as_str())
        .filter(|value| !value.trim().is_empty());
    let source_data_url = request
        .params
        .get("sourceDataUrl")
        .and_then(|value| value.as_str())
        .filter(|value| !value.trim().is_empty());
    let imported = match (source_path, source_data_url) {
        (Some(source_path), None) => {
            let source = std::path::Path::new(source_path);
            let resolved_source = if source.is_absolute() {
                source.to_path_buf()
            } else {
                if !source
                    .components()
                    .all(|component| matches!(component, std::path::Component::Normal(_)))
                {
                    return Err(IpcError::new(
                        "DOC_PROJECT_IMAGE_IMPORT_SOURCE_INVALID",
                        "项目文件树图片必须使用规范 workspace 相对路径",
                        false,
                        false,
                    ));
                }
                workspace_root.join(source)
            };
            doc::image_media::import_project_image(workspace_root, &resolved_source)?
        }
        (None, Some(source_data_url)) => {
            let source_name = request
                .params
                .get("sourceName")
                .and_then(|value| value.as_str())
                .filter(|value| !value.trim().is_empty())
                .ok_or_else(|| {
                    IpcError::new(
                        "DOC_PROJECT_IMAGE_IMPORT_SOURCE_REQUIRED",
                        "剪贴板图片缺少文件名",
                        false,
                        false,
                    )
                })?;
            doc::image_media::import_project_image_data_url(
                workspace_root,
                source_name,
                source_data_url,
            )?
        }
        _ => {
            return Err(IpcError::new(
                "DOC_PROJECT_IMAGE_IMPORT_SOURCE_REQUIRED",
                "必须且只能提供 sourcePath 或 sourceDataUrl",
                false,
                false,
            ))
        }
    };
    let materialized = doc::image_media::materialize_project_image(
        workspace_root,
        &imported.rel_path,
        &imported.content_hash,
        baseline,
    )?;
    let media_base = doc::image_media::edit_media_dir(baseline);
    doc::image_media::authorize_media_files(app, &media_base)?;
    Ok(serde_json::json!({
        "assetId": imported.asset_id,
        "sourcePath": imported.rel_path,
        "sourceHash": imported.content_hash,
        "mediaType": imported.media_type,
        "byteSize": imported.byte_size,
        "mediaRef": materialized.media_ref,
        "mediaBase": media_base.to_string_lossy(),
        "baseline": baseline.to_string(),
    }))
}

/// 路由样式报告：复用与打开链完全相同的 DOCX→HTML 颜色恢复与实际检测，不返回正文或授权媒体。
pub(crate) fn route_get_style_report(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let (ws, abs) = resolve_active(state, &rel_path)?;
    if is_docx_rel_path(&rel_path)
        && !workspace::listing::is_bdocx(std::path::Path::new(&ws.root_path), &rel_path)
    {
        return Err(IpcError::new(
            "DOC_NOT_BDOCX",
            "原生 docx 不能进入可编辑样式报告，请先创建 BDocx",
            false,
            false,
        ));
    }
    let source = std::fs::read(&abs).map_err(|e| {
        IpcError::new(
            "DOC_READ_FAILED",
            &format!("读 docx 失败: {e}"),
            true,
            false,
        )
    })?;
    let work_dir = doc::runtime_sub_dir("style-report")
        .join(format!("{:x}", workspace::save::content_hash(&source)));
    let edit_model = doc::edit_chain::docx_to_edit_html(&abs, &work_dir)?;
    Ok(serde_json::json!({ "style_report": edit_model.style_report }))
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-213
 * type: IO
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002
 * boundary: in=relPathAndOptionalLogicalHtml | out=DocQualityReport | does_not=mutate_workspace_file_or_session
 */
/// 路由 `doc.check_quality`（Wave 2a）：纯只读 8 项写作级文档自动质检。
/// 若前端传入活动 `html` 则优先体检 `LogicalState`，否则只读磁盘 `.docx`（兼容原生 `.docx` 与 `BDocx`）。
pub(crate) fn route_check_quality(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let (_ws, abs) = resolve_active(state, &rel_path)?;
    if let Some(html) = request
        .params
        .get("html")
        .and_then(serde_json::Value::as_str)
    {
        let report = doc::native_docx::quality_check::check_html_quality(html, None)?;
        return Ok(serde_json::json!({ "report": report, "source": "logical_state" }));
    }
    let bytes = std::fs::read(&abs).map_err(|e| {
        IpcError::new(
            "DOC_READ_FAILED",
            &format!("读 docx 失败: {e}"),
            true,
            false,
        )
    })?;
    let report = doc::native_docx::quality_check::check_docx_bytes_quality(&bytes)?;
    Ok(serde_json::json!({ "report": report, "source": "disk_state" }))
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-EFFECT-DOC-DOC-CONVERT-203, BR-DOC-DATA-003-EFFECT-DOC-DOC-CONVERT-203
 * type: EFFECT
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002, BR-DOC-DATA-003
 * boundary: in=BDocxSaveRequestAndDiskBaseline | out=SavedBaselineAndCanonicalEditProjection | delegate=patch_docx_with_html_and_page_setup,save_atomic_sm
 */
/**
 * @GOV
 * codes: BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-246, BR-DOC-DATA-003-IO-DOC-DOC-CONVERT-246
 * type: IO
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002, BR-DOC-DATA-003
 * term_ref: TERM-DOC-002, TERM-DOC-003
 * boundary: in=BDocxRelPathOpenRequest | out=BDocxRawOoxmlBase64BaselineAndPageSetup | does_not=open_native_docx_or_emit_html
 */
/// 路由 `doc.open_ooxml_package`（DOCX 2.0 彻底切轨）：校验 BDocx 身份，同次原子读取 `.docx`
/// 原始字节包、磁盘内容哈希 baseline 与 `page_setup`（零 HTML 中转），并驱动 SM-DOC-01。
pub(crate) fn route_open_ooxml_package<R: tauri::Runtime>(
    request: &CommandRequest,
    state: &AppState,
    app: &tauri::AppHandle<R>,
) -> Result<serde_json::Value, IpcError> {
    use doc::convert::{transition, DocConvertEvent, DocConvertState};
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let draft_from_native = bool_param(request, "draftFromNative", false);
    let (ws, abs) = resolve_active(state, &rel_path)?;
    if !is_docx_rel_path(&rel_path) {
        return Err(IpcError::new(
            "DOC_NOT_BDOCX",
            "目标文件不是 .docx 文档",
            false,
            false,
        ));
    }
    let is_bdocx = workspace::listing::is_bdocx(std::path::Path::new(&ws.root_path), &rel_path);
    if !is_bdocx && !draft_from_native {
        return Err(IpcError::new(
            "DOC_NOT_BDOCX",
            "原生 docx 不能直接编辑，请先创建 BDocx",
            false,
            false,
        ));
    }
    let opening = transition(DocConvertState::Idle, DocConvertEvent::OpenDocx)
        .expect("SM-DOC-01: Idle+OpenDocx→OpenConverting");
    emit_doc01(app, &rel_path, opening);
    let bytes = match std::fs::read(&abs) {
        Ok(b) => b,
        Err(e) => {
            let st = transition(opening, DocConvertEvent::ConvertFail)
                .expect("OpenConverting+ConvertFail→OpenError");
            emit_doc01(app, &rel_path, st);
            return Err(IpcError::new(
                "DOC_READ_FAILED",
                &format!("读 docx 失败: {e}"),
                true,
                false,
            ));
        }
    };
    if bytes.len() < 4 || bytes[0] != 0x50 || bytes[1] != 0x4b {
        let st = transition(opening, DocConvertEvent::ConvertFail)
            .expect("OpenConverting+ConvertFail→OpenError");
        emit_doc01(app, &rel_path, st);
        return Err(IpcError::new(
            "DOC_EDIT_CONVERT_FAIL",
            "目标文件不是有效的 OOXML (.docx) 压缩包",
            false,
            false,
        ));
    }
    let baseline = workspace::save::content_hash(&bytes);
    let page_setup = doc::native_docx::read_page_setup(&bytes).ok();
    let ready = transition(opening, DocConvertEvent::ConvertOk)
        .expect("OpenConverting+ConvertOk→Ready");
    emit_doc01(app, &rel_path, ready);
    // 方案 B（内存无头草稿）：从原生 .docx 只读读取字节派生内存草稿时，baseline 返回 null（尚未落盘），
    // 不写磁盘，直到用户显式保存时才原子落盘创建 {stem}.draft.docx。
    let draft_rel_path = if !is_bdocx && draft_from_native {
        let stem = rel_path
            .strip_suffix(".docx")
            .or_else(|| rel_path.strip_suffix(".DOCX"))
            .unwrap_or(&rel_path);
        Some(format!("{stem}.draft.docx"))
    } else {
        None
    };
    Ok(serde_json::json!({
        "format": "ooxml",
        "docx_base64": base64_encode(&bytes),
        "baseline": if draft_rel_path.is_some() { serde_json::Value::Null } else { serde_json::json!(baseline.to_string()) },
        "page_setup": page_setup,
        "draft_rel_path": draft_rel_path,
    }))
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-IO-DOC-DOC-CONVERT-245, BR-DOC-DATA-003-IO-DOC-DOC-CONVERT-245
 * type: IO
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-002, BR-DOC-DATA-003
 * term_ref: TERM-DOC-001, TERM-DOC-002
 * boundary: in=BDocxRelPathOoxmlBase64AndBaseline | out=ValidatedAtomicSavedBaseline | does_not=write_native_docx_or_bypass_ooxml_validator
 */
/// 路由 `doc.save_ooxml_package`（DOCX 2.0 Phase 3）：接收前端 OOXML 外科 Patch 字节包，
/// 强制校验 BDocx 身份、baseline 冲突保护与 `ooxml_validator::validate_docx_bytes` 硬门禁后原子落盘。
pub(crate) fn route_save_ooxml_package<R: tauri::Runtime>(
    request: &CommandRequest,
    state: &AppState,
    app: &tauri::AppHandle<R>,
) -> Result<serde_json::Value, IpcError> {
    use doc::convert::{transition, DocConvertEvent, DocConvertState};
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let encoded = request
        .params
        .get("docxBase64")
        .and_then(|v| v.as_str())
        .ok_or_else(|| IpcError::new("DOC_OOXML_BYTES_REQUIRED", "缺少 docxBase64 参数", false, false))?;
    let baseline = optional_u64_param(request, "baseline", "DOC_BASELINE_INVALID")?;
    let override_confirmed = bool_param(request, "override", false);

    let (ws, abs) = resolve_active(state, &rel_path)?;
    let is_draft_suffix = rel_path.to_ascii_lowercase().ends_with(".draft.docx");
    let unsaved_draft_create = baseline.is_none();
    if unsaved_draft_create && !is_draft_suffix {
        return Err(IpcError::new(
            "DOC_BASELINE_REQUIRED",
            "保存 BDocx 必须携带加载基线",
            false,
            false,
        ));
    }
    if !is_docx_rel_path(&rel_path)
        || (!unsaved_draft_create
            && !workspace::listing::is_bdocx(std::path::Path::new(&ws.root_path), &rel_path))
    {
        return Err(IpcError::new(
            "DOC_NOT_BDOCX",
            "原生 docx 不能通过编辑链写回，请先创建编辑草稿（BDocx）",
            false,
            false,
        ));
    }

    if unsaved_draft_create {
        if abs.exists() && !override_confirmed {
            return Err(IpcError::new(
                "WS_EXISTS",
                "编辑草稿目标已被外部创建，拒绝覆盖（请改名或确认覆盖后重试）",
                false,
                false,
            ));
        }
        if let Some(parent) = abs.parent() {
            std::fs::create_dir_all(parent).map_err(|e| {
                IpcError::new("WS_IO_ERROR", &format!("创建父目录失败: {e}"), true, false)
            })?;
        }
    } else {
        let existing_docx = std::fs::read(&abs).map_err(|e| {
            IpcError::new(
                "WS_READ_FAILED",
                &format!("保存前读取当前磁盘内容失败: {e}"),
                true,
                false,
            )
        })?;
        if !override_confirmed
            && Some(workspace::save::content_hash(&existing_docx)) != baseline
        {
            return Err(IpcError::new(
                "WS_SAVE_CONFLICT",
                "磁盘内容已在打开后变化，请确认覆盖或重载",
                false,
                false,
            ));
        }
    }

    let saving = transition(DocConvertState::Ready, DocConvertEvent::SaveDocx)
        .expect("SM-DOC-01: Ready+SaveDocx→SaveConverting");
    emit_doc01(app, &rel_path, saving);

    let docx_bytes = match base64_decode(encoded) {
        Ok(b) => b,
        Err(e) => {
            let st = transition(saving, DocConvertEvent::SaveConvertFail)
                .expect("SaveConverting+SaveConvertFail→SaveError");
            emit_doc01(app, &rel_path, st);
            return Err(e);
        }
    };
    if docx_bytes.is_empty() {
        let st = transition(saving, DocConvertEvent::SaveConvertFail)
            .expect("SaveConverting+SaveConvertFail→SaveError");
        emit_doc01(app, &rel_path, st);
        return Err(IpcError::new(
            "DOC_OOXML_VALIDATION_FAILED",
            "DOCX 内容为空，拒绝写盘",
            false,
            false,
        ));
    }
    let validation = doc::native_docx::validate_docx_bytes(&docx_bytes);
    if !validation.ok {
        let st = transition(saving, DocConvertEvent::SaveConvertFail)
            .expect("SaveConverting+SaveConvertFail→SaveError");
        emit_doc01(app, &rel_path, st);
        return Err(IpcError::new(
            "DOC_OOXML_VALIDATION_FAILED",
            &format!("OOXML 硬门禁校验失败，原文件未修改: {}", validation.errors.join("; ")),
            false,
            false,
        ));
    }

    let saved = match save_atomic_sm(
        app,
        &rel_path,
        &abs,
        &docx_bytes,
        baseline,
        override_confirmed,
    ) {
        Ok(s) => s,
        Err(e) => {
            let st = transition(saving, DocConvertEvent::SaveConvertFail)
                .expect("SaveConverting+SaveConvertFail→SaveError");
            emit_doc01(app, &rel_path, st);
            return Err(e);
        }
    };
    if unsaved_draft_create {
        workspace::listing::mark_bdocx(std::path::Path::new(&ws.root_path), &rel_path).map_err(
            |e| {
                IpcError::new(
                    "WS_BDOCX_MARK_FAILED",
                    &format!("草稿已落盘，但 BDocx 身份登记失败: [{}] {}", e.code, e.message),
                    true,
                    false,
                )
            },
        )?;
    }
    let ready = transition(saving, DocConvertEvent::SaveConvertOk)
        .expect("SaveConverting+SaveConvertOk→Ready");
    emit_doc01(app, &rel_path, ready);
    let conn = lock_db(state)?;
    let doc_ref = crate::types::DocRef {
        workspace_id: ws.workspace_id,
        doc_type: doc_type_of(&rel_path),
        rel_path,
    };
    workspace::timeline::record_save_node(&conn, &doc_ref, &docx_bytes).map_err(|e| {
        IpcError::new(
            "WS_DB_ERROR",
            &format!("文件已保存，但时间轴节点记录失败: {e}"),
            true,
            false,
        )
    })?;
    de::lifecycle::flip_awaiting_save_to_saved(&conn, &doc_ref.workspace_id, &doc_ref.rel_path)
        .map_err(|e| {
            IpcError::new(
                "WS_DB_ERROR",
                &format!("文件已保存，但效果态同步失败: {e}"),
                true,
                false,
            )
        })?;
    Ok(serde_json::json!({
        "baseline": saved.baseline.to_string(),
    }))
}

/// 路由 `doc.save_from_edit`（A-DOC-I-P-01 §2 编辑链）：写前强制校验 BDocx 身份，经纯 Rust 原生
/// OOXML 手术式 Patch 写回（含可选 `pageSetup`），再交 WS 原子落盘（SM-WS-01，baseline 校验
/// 外部变更、原文件不变保护）。转换失败回 convert_failed（SM-DOC-01 SaveError，原 docx 不变）。
pub(crate) fn route_save_from_edit<R: tauri::Runtime>(
    request: &CommandRequest,
    state: &AppState,
    app: &tauri::AppHandle<R>,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let html = request
        .params
        .get("html")
        .and_then(|v| v.as_str())
        .ok_or_else(|| IpcError::new("DOC_HTML_REQUIRED", "缺少 html 参数", false, false))?;
    let baseline =
        optional_u64_param(request, "baseline", "DOC_BASELINE_INVALID")?.ok_or_else(|| {
            IpcError::new(
                "DOC_BASELINE_REQUIRED",
                "保存 BDocx 必须携带打开或持久恢复时的加载基线",
                false,
                false,
            )
        })?;
    let override_confirmed = bool_param(request, "override", false);
    let page_setup: Option<doc::native_docx::PageSetupMeta> = match request.params.get("pageSetup")
    {
        Some(v) if !v.is_null() => Some(serde_json::from_value(v.clone()).map_err(|e| {
            IpcError::new(
                "DOC_PAGE_SETUP_INVALID",
                &format!("页面设置参数无效: {e}"),
                false,
                false,
            )
        })?),
        _ => None,
    };
    let (ws, abs) = resolve_active(state, &rel_path)?;
    if !is_docx_rel_path(&rel_path)
        || !workspace::listing::is_bdocx(std::path::Path::new(&ws.root_path), &rel_path)
    {
        return Err(IpcError::new(
            "DOC_NOT_BDOCX",
            "原生 docx 不能通过编辑链写回，请先创建编辑草稿（BDocx）",
            false,
            false,
        ));
    }
    let existing_docx = std::fs::read(&abs).map_err(|e| {
        IpcError::new(
            "WS_READ_FAILED",
            &format!("保存前读取当前磁盘内容失败: {e}"),
            true,
            false,
        )
    })?;
    let resolving_revisions = html.contains("data-docx-revision-decision=");
    let baseline_changed = workspace::save::content_hash(&existing_docx) != baseline;
    if resolving_revisions && baseline_changed {
        return Err(IpcError::new(
            "DOCX_REVISION_BASELINE_CHANGED",
            "磁盘文档已变化，无法在其他版本上处理原修订。请重新打开后核对修订。",
            false,
            false,
        ));
    }
    if !override_confirmed && baseline_changed {
        let ws_saving = workspace::save::transition(
            workspace::save::SaveState::Dirty,
            workspace::save::SaveEvent::Save,
        )
        .expect("SM-WS-01: Dirty+Save→Saving");
        emit_ws01(app, &rel_path, ws_saving);
        let ws_err = workspace::save::transition(ws_saving, workspace::save::SaveEvent::SaveFail)
            .expect("SM-WS-01: Saving+SaveFail→SaveError");
        emit_ws01(app, &rel_path, ws_err);
        let doc_saving = doc::convert::transition(
            doc::convert::DocConvertState::Ready,
            doc::convert::DocConvertEvent::SaveDocx,
        )
        .expect("SM-DOC-01: Ready+SaveDocx→SaveConverting");
        emit_doc01(app, &rel_path, doc_saving);
        let doc_err =
            doc::convert::transition(doc_saving, doc::convert::DocConvertEvent::SaveConvertFail)
                .expect("SM-DOC-01: SaveConverting+SaveConvertFail→SaveError");
        emit_doc01(app, &rel_path, doc_err);
        return Err(IpcError::new(
            "WS_SAVE_CONFLICT",
            "磁盘内容已在打开后变化，请确认覆盖或重载",
            false,
            false,
        ));
    }
    let saving = doc::convert::transition(
        doc::convert::DocConvertState::Ready,
        doc::convert::DocConvertEvent::SaveDocx,
    )
    .expect("SM-DOC-01: Ready+SaveDocx→SaveConverting");
    emit_doc01(app, &rel_path, saving);
    let media_dir = doc::image_media::edit_media_dir(baseline);
    if let Err(error) = doc::image_media::materialize_project_images_for_html(
        std::path::Path::new(&ws.root_path),
        baseline,
        html,
    ) {
        let st = doc::convert::transition(saving, doc::convert::DocConvertEvent::SaveConvertFail)
            .expect("SaveConverting+SaveConvertFail→SaveError");
        emit_doc01(app, &rel_path, st);
        return Err(error);
    }
    let submitted = doc::native_docx::SubmittedEdit::parse(html);
    let source_anchors = submitted.source_anchors();
    let revision_targets = if resolving_revisions { submitted.revision_targets() } else { Vec::new() };
    let convert_res = submitted.patch(
        &existing_docx,
        Some(&media_dir),
        page_setup.as_ref(),
    );
    let docx_bytes = match convert_res {
        Ok(b) => b,
        Err(e) => {
            let st =
                doc::convert::transition(saving, doc::convert::DocConvertEvent::SaveConvertFail)
                    .expect("SaveConverting+SaveConvertFail→SaveError");
            emit_doc01(app, &rel_path, st);
            return Err(e);
        }
    };
    let (saved_page_setup, revision_blocks) =
        match doc::native_docx::saved_edit_state_from_targets(&docx_bytes, &revision_targets, resolving_revisions) {
            Ok(saved) => saved,
            Err(error) => {
                let st = doc::convert::transition(saving, doc::convert::DocConvertEvent::SaveConvertFail)
                    .expect("SaveConverting+SaveConvertFail→SaveError");
                emit_doc01(app, &rel_path, st);
                return Err(error);
            }
        };
    let next_baseline = workspace::save::content_hash(&docx_bytes);
    if let Err(error) = doc::image_media::carry_html_media_forward(html, baseline, next_baseline) {
        let st = doc::convert::transition(saving, doc::convert::DocConvertEvent::SaveConvertFail)
            .expect("SaveConverting+SaveConvertFail→SaveError");
        emit_doc01(app, &rel_path, st);
        return Err(error);
    }
    let next_media_dir = doc::image_media::edit_media_dir(next_baseline);
    if let Err(error) = std::fs::create_dir_all(&next_media_dir)
        .map_err(|cause| {
            IpcError::new(
                "DOC_IMAGE_MEDIA_CARRY_FAILED",
                &format!("创建新 baseline 编辑媒体目录失败: {cause}"),
                true,
                false,
            )
        })
        .and_then(|_| doc::image_media::authorize_media_files(app, &next_media_dir))
    {
        let st = doc::convert::transition(saving, doc::convert::DocConvertEvent::SaveConvertFail)
            .expect("SaveConverting+SaveConvertFail→SaveError");
        emit_doc01(app, &rel_path, st);
        return Err(error);
    }
    match save_atomic_sm(
        app,
        &rel_path,
        &abs,
        &docx_bytes,
        Some(baseline),
        override_confirmed && !resolving_revisions,
    ) {
        Ok(saved) => {
            let st = doc::convert::transition(saving, doc::convert::DocConvertEvent::SaveConvertOk)
                .expect("SaveConverting+SaveConvertOk→Ready");
            emit_doc01(app, &rel_path, st);
            // 与文本保存路径相同：文件成功转换并写入后，效果态同步失败必须向调用方暴露，不能
            // 静默把历史留在 awaiting_save。先记时间轴 save 节点（BR-WS-DATA-002，内容变化才记、
            // 内容寻址幂等），再翻效果态。
            let conn = lock_db(state)?;
            let doc = crate::types::DocRef {
                workspace_id: ws.workspace_id,
                doc_type: doc_type_of(&rel_path),
                rel_path,
            };
            workspace::timeline::record_save_node(&conn, &doc, &docx_bytes).map_err(|e| {
                IpcError::new(
                    "WS_DB_ERROR",
                    &format!("文件已保存，但时间轴节点记录失败: {e}"),
                    true,
                    false,
                )
            })?;
            de::lifecycle::flip_awaiting_save_to_saved(&conn, &doc.workspace_id, &doc.rel_path)
                .map_err(|e| {
                    IpcError::new(
                        "DE_EFFECT_STATUS_SYNC_FAILED",
                        &format!("文件已保存，但 diff 效果状态同步失败: {e}"),
                        true,
                        false,
                    )
                })?;
            workspace::operation::mark_create_document_bundles_saved_for_path(
                &conn,
                &doc.workspace_id,
                &doc.rel_path,
            )
            .map_err(|error| {
                IpcError::new("WS_OPERATION_DB_ERROR", &error.to_string(), true, false)
            })?;
            Ok(serde_json::json!({
                "baseline": saved.baseline.to_string(),
                "media_base": next_media_dir.to_string_lossy(),
                "page_setup": saved_page_setup,
                "source_anchors": source_anchors,
                "revision_blocks": revision_blocks,
            }))
        }
        Err(e) => {
            let st =
                doc::convert::transition(saving, doc::convert::DocConvertEvent::SaveConvertFail)
                    .expect("SaveConverting+SaveConvertFail→SaveError");
            emit_doc01(app, &rel_path, st);
            Err(e)
        }
    }
}

/**
 * @GOV
 * codes: BR-DOC-DATA-003-RB-DOC-DOC-CONVERT-260
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-003
 * boundary: in=bdocxBaselineAndBlockChangeSet | out=savedDocxWithBytesPreservedUnchangedBlocks
 * summary: 按结构化块变更集写回 BDocx；未改动块保持字节不变，冲突与状态机沿用保存路径
 */
pub(crate) fn route_apply_block_changes<R: tauri::Runtime>(
    request: &CommandRequest,
    state: &AppState,
    app: &tauri::AppHandle<R>,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let changes = request
        .params
        .get("changes")
        .filter(|value| value.is_object())
        .cloned()
        .ok_or_else(|| {
            IpcError::new(
                "DOC_BLOCK_CHANGES_REQUIRED",
                "缺少 changes 参数",
                false,
                false,
            )
        })?;
    let baseline =
        optional_u64_param(request, "baseline", "DOC_BASELINE_INVALID")?.ok_or_else(|| {
            IpcError::new(
                "DOC_BASELINE_REQUIRED",
                "写回 BDocx 必须携带打开或持久恢复时的加载基线",
                false,
                false,
            )
        })?;
    let override_confirmed = bool_param(request, "override", false);
    let (ws, abs) = resolve_active(state, &rel_path)?;
    if !is_docx_rel_path(&rel_path)
        || !workspace::listing::is_bdocx(std::path::Path::new(&ws.root_path), &rel_path)
    {
        return Err(IpcError::new(
            "DOC_NOT_BDOCX",
            "原生 docx 不能通过编辑链写回，请先创建编辑草稿（BDocx）",
            false,
            false,
        ));
    }
    let existing_docx = std::fs::read(&abs).map_err(|e| {
        IpcError::new(
            "WS_READ_FAILED",
            &format!("写回前读取当前磁盘内容失败: {e}"),
            true,
            false,
        )
    })?;
   let baseline_changed = workspace::save::content_hash(&existing_docx) != baseline;
    if !override_confirmed && baseline_changed {
        let ws_saving = workspace::save::transition(
            workspace::save::SaveState::Dirty,
            workspace::save::SaveEvent::Save,
        )
        .expect("SM-WS-01: Dirty+Save→Saving");
        emit_ws01(app, &rel_path, ws_saving);
        let ws_err = workspace::save::transition(ws_saving, workspace::save::SaveEvent::SaveFail)
            .expect("SM-WS-01: Saving+SaveFail→SaveError");
        emit_ws01(app, &rel_path, ws_err);
        let doc_saving = doc::convert::transition(
            doc::convert::DocConvertState::Ready,
            doc::convert::DocConvertEvent::SaveDocx,
        )
        .expect("SM-DOC-01: Ready+SaveDocx→SaveConverting");
        emit_doc01(app, &rel_path, doc_saving);
        let doc_err =
            doc::convert::transition(doc_saving, doc::convert::DocConvertEvent::SaveConvertFail)
                .expect("SM-DOC-01: SaveConverting+SaveConvertFail→SaveError");
        emit_doc01(app, &rel_path, doc_err);
        return Err(IpcError::new(
            "WS_SAVE_CONFLICT",
            "磁盘内容已在打开后变化，请确认覆盖或重载",
            false,
            false,
        ));
    }
    let saving = doc::convert::transition(
        doc::convert::DocConvertState::Ready,
        doc::convert::DocConvertEvent::SaveDocx,
    )
    .expect("SM-DOC-01: Ready+SaveDocx→SaveConverting");
    emit_doc01(app, &rel_path, saving);
    // 含图段落需要能读到编辑媒体目录（与保存路径同一取值）。
    let media_dir = doc::image_media::edit_media_dir(baseline);
    let docx_bytes =
        match doc::native_docx::apply_block_changes(&existing_docx, &changes, Some(&media_dir)) {
        Ok(bytes) => bytes,
        Err(error) => {
            let st =
                doc::convert::transition(saving, doc::convert::DocConvertEvent::SaveConvertFail)
                    .expect("SaveConverting+SaveConvertFail→SaveError");
            emit_doc01(app, &rel_path, st);
            return Err(error);
        }
    };
    let saved_layout = request.params.get("submittedHtml").and_then(|v| v.as_str())
        .map(|html| doc::native_docx::read_page_setup(&docx_bytes).map(|layout|
            (layout, doc::native_docx::SubmittedEdit::parse(html).source_anchors())))
        .transpose()?;
    match save_atomic_sm(app, &rel_path, &abs, &docx_bytes, Some(baseline), override_confirmed) {
        Ok(saved) => {
            let st =
                doc::convert::transition(saving, doc::convert::DocConvertEvent::SaveConvertOk)
                    .expect("SaveConverting+SaveConvertOk→Ready");
            emit_doc01(app, &rel_path, st);
            let conn = lock_db(state)?;
            let doc = crate::types::DocRef {
                workspace_id: ws.workspace_id,
                doc_type: doc_type_of(&rel_path),
                rel_path,
            };
            workspace::timeline::record_save_node(&conn, &doc, &docx_bytes).map_err(|e| {
                IpcError::new(
                    "WS_DB_ERROR",
                    &format!("文件已保存，但时间轴节点记录失败: {e}"),
                    true,
                    false,
                )
            })?;
            de::lifecycle::flip_awaiting_save_to_saved(&conn, &doc.workspace_id, &doc.rel_path)
                .map_err(|e| {
                    IpcError::new(
                        "DE_EFFECT_STATUS_SYNC_FAILED",
                        &format!("文件已保存，但 diff 效果状态同步失败: {e}"),
                        true,
                        false,
                    )
                })?;
            let mut response = serde_json::json!({ "baseline": saved.baseline.to_string() });
            if let Some((layout, anchors)) = saved_layout {
                response["page_setup"] = serde_json::json!(layout);
                response["source_anchors"] = serde_json::json!(anchors);
            }
            Ok(response)
        }
        Err(e) => {
            let st =
                doc::convert::transition(saving, doc::convert::DocConvertEvent::SaveConvertFail)
                    .expect("SaveConverting+SaveConvertFail→SaveError");
            emit_doc01(app, &rel_path, st);
            Err(e)
        }
    }
}


/**
 * @GOV
 * codes: BR-DOC-DATA-003-RB-DOC-DOC-CONVERT-261
 * type: RB
 * chain: DOC-CONVERT
 * rules: BR-DOC-DATA-003
 * boundary: in=bdocxBaselineAndGeneratedImageBytes | out=editMediaRelativeSrcForInsertedObject
 * summary: 把编辑器内生成的图片（如函数图像 SVG）写入编辑媒体目录，返回可直接插入的相对 src
 */
pub(crate) fn route_write_edit_media(
    request: &CommandRequest,
    state: &AppState,
    _app: &tauri::AppHandle<impl tauri::Runtime>,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let filename = str_param(request, "filename", "DOC_MEDIA_FILENAME_REQUIRED")?;
    let encoded = request
        .params
        .get("base64")
        .and_then(|value| value.as_str())
        .ok_or_else(|| IpcError::new("DOC_MEDIA_BASE64_REQUIRED", "缺少 base64 参数", false, false))?;
    let (ws, abs) = resolve_active(state, &rel_path)?;
    if !is_docx_rel_path(&rel_path)
        || !workspace::listing::is_bdocx(std::path::Path::new(&ws.root_path), &rel_path)
    {
        return Err(IpcError::new(
            "DOC_NOT_BDOCX",
            "只有 BDocx 编辑会话可以写入编辑媒体",
            false,
            false,
        ));
    }
    let safe_name = filename.trim();
    let allowed_ext = ["png", "jpg", "jpeg", "webp", "svg"];
    let valid_chars = safe_name
        .chars()
        .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '.' | '_' | '-'));
    let ext_ok = safe_name
        .rsplit_once('.')
        .map(|(_, ext)| allowed_ext.iter().any(|item| item.eq_ignore_ascii_case(ext)))
        .unwrap_or(false);
    if !valid_chars || !ext_ok {
        return Err(IpcError::new(
            "DOC_MEDIA_FILENAME_INVALID",
            "文件名只允许字母数字与 ._- ，扩展名限 png/jpg/jpeg/webp/svg",
            false,
            false,
        ));
    }
    let bytes = base64_decode(encoded)?;
    if bytes.is_empty() || bytes.len() > 8 * 1024 * 1024 {
        return Err(IpcError::new(
            "DOC_MEDIA_SIZE_INVALID",
            "图片字节为空或超过 8MB",
            false,
            false,
        ));
    }
    let current = std::fs::read(&abs).map_err(|error| {
        IpcError::new("DOC_READ_FAILED", &format!("读 BDocx 失败: {error}"), true, false)
    })?;
    let baseline = optional_u64_param(request, "baseline", "DOC_BASELINE_INVALID")?
        .unwrap_or_else(|| workspace::save::content_hash(&current));
    let media_root = doc::image_media::edit_media_dir(baseline).join("media");
    std::fs::create_dir_all(&media_root).map_err(|error| {
        IpcError::new(
            "DOC_MEDIA_WRITE_FAILED",
            &format!("创建编辑媒体目录失败: {error}"),
            true,
            false,
        )
    })?;
    let target = media_root.join(safe_name);
    std::fs::write(&target, &bytes).map_err(|error| {
        IpcError::new("DOC_MEDIA_WRITE_FAILED", &format!("写入图片失败: {error}"), true, false)
    })?;
    Ok(serde_json::json!({ "src": format!("media/{safe_name}") }))
}

fn base64_encode(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((bytes.len() + 2) / 3 * 4);
    let mut i = 0;
    while i < bytes.len() {
        let b0 = bytes[i] as u32;
        let b1 = if i + 1 < bytes.len() { bytes[i + 1] as u32 } else { 0 };
        let b2 = if i + 2 < bytes.len() { bytes[i + 2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3f) as usize] as char);
        if i + 1 < bytes.len() {
            out.push(TABLE[((triple >> 6) & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
        if i + 2 < bytes.len() {
            out.push(TABLE[(triple & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
        i += 3;
    }
    out
}

fn base64_decode(encoded: &str) -> Result<Vec<u8>, IpcError> {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = Vec::with_capacity(encoded.len() / 4 * 3);
    let mut buffer = 0u32;
    let mut bits = 0u8;
    for ch in encoded.bytes() {
        if ch == b'=' || ch == b'\n' || ch == b'\r' {
            continue;
        }
        let index = TABLE
            .iter()
            .position(|candidate| *candidate == ch)
            .ok_or_else(|| IpcError::new("DOC_MEDIA_BASE64_INVALID", "base64 解码失败", false, false))?;
        buffer = (buffer << 6) | index as u32;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buffer >> bits) as u8);
        }
    }
    Ok(out)
}


#[cfg(test)]
mod tests {
    use super::*;
    use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};

    fn temp_ws(tag: &str) -> std::path::PathBuf {
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("binder_doc_routes_{tag}_{unique}"));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn setup_state_and_app(root: &std::path::Path) -> (AppState, tauri::App<MockRuntime>) {
        let mut conn = Connection::open_in_memory().unwrap();
        db::migrate(&mut conn).unwrap();
        workspace::lifecycle::open_workspace(&mut conn, &root.to_string_lossy()).unwrap();
        let state = AppState {
            db: std::sync::Arc::new(Mutex::new(conn)),
            registry: build_registry(),
            assist_terminals: std::sync::Arc::new(Mutex::new(HashMap::new())),
            active_agent_turns: Arc::new(Mutex::new(HashMap::new())),
        };
        let app = mock_builder().build(mock_context(noop_assets())).unwrap();
        (state, app)
    }

    fn req(command: &str, params: serde_json::Value) -> CommandRequest {
        CommandRequest {
            command: command.to_string(),
            correlation_id: "doc-routes-test".to_string(),
            params,
        }
    }

    // covers: BR-WS-DATA-001, BR-DOC-STATE-001
    // doc.create_draft(overwrite=false) 首次创建草稿并标记 BDocx；草稿已存在时不静默覆盖而是直接返回；
    // 显式 overwrite=true 才重建；禁止对 BDocx / *.draft.docx 再次创建草稿。
    #[test]
    fn create_draft_preserves_existing_unless_overwrite_and_rejects_bdocx_source() {
        let root = temp_ws("draft");
        let native_bytes = doc::edit_chain::html_to_docx("<p>原版正文</p>", None).unwrap();
        std::fs::write(root.join("report.docx"), &native_bytes).unwrap();
        let (state, _app) = setup_state_and_app(&root);

        let first = route_create_draft(
            &req(
                "doc.create_draft",
                serde_json::json!({ "relPath": "report.docx" }),
            ),
            &state,
        )
        .unwrap();
        assert_eq!(first["rel_path"], "report.draft.docx");
        assert_eq!(first["alreadyExisted"], false);
        assert!(workspace::listing::is_bdocx(&root, "report.draft.docx"));
        assert!(!workspace::listing::is_bdocx(&root, "report.docx"));

        // 模拟用户在草稿上已有修改；再次 create_draft(overwrite=false) 必须打开现有草稿，不能覆盖。
        let edited_draft_bytes = doc::edit_chain::html_to_docx("<p>草稿已修改</p>", None).unwrap();
        std::fs::write(root.join("report.draft.docx"), &edited_draft_bytes).unwrap();
        let reopen_existing = route_create_draft(
            &req(
                "doc.create_draft",
                serde_json::json!({ "relPath": "report.docx" }),
            ),
            &state,
        )
        .unwrap();
        assert_eq!(reopen_existing["rel_path"], "report.draft.docx");
        assert_eq!(reopen_existing["alreadyExisted"], true);
        assert_eq!(
            std::fs::read(root.join("report.draft.docx")).unwrap(),
            edited_draft_bytes
        );

        // 显式 overwrite=true 才以原版覆盖重建。
        let rebuilt = route_create_draft(
            &req(
                "doc.create_draft",
                serde_json::json!({ "relPath": "report.docx", "overwrite": true }),
            ),
            &state,
        )
        .unwrap();
        assert_eq!(rebuilt["alreadyExisted"], false);
        assert_eq!(
            std::fs::read(root.join("report.draft.docx")).unwrap(),
            native_bytes
        );

        // *.draft.docx 与清单内 BDocx 不能作为 create_draft 源。
        let err_draft = route_create_draft(
            &req(
                "doc.create_draft",
                serde_json::json!({ "relPath": "report.draft.docx" }),
            ),
            &state,
        )
        .unwrap_err();
        assert_eq!(err_draft.code, "DOC_DRAFT_SOURCE_IS_BDOCX");

        std::fs::write(root.join("created.docx"), &native_bytes).unwrap();
        workspace::listing::mark_bdocx(&root, "created.docx").unwrap();
        let err_bdocx = route_create_draft(
            &req(
                "doc.create_draft",
                serde_json::json!({ "relPath": "created.docx" }),
            ),
            &state,
        )
        .unwrap_err();
        assert_eq!(err_bdocx.code, "DOC_DRAFT_SOURCE_IS_BDOCX");

        let _ = std::fs::remove_dir_all(&root);
    }

    // covers: BR-DOC-DATA-001, BR-DOC-DATA-002, X-FORBID-004
    // save_from_edit 写前强校验 is_bdocx（原生 .docx 不可被写入）；BDocx 打开→保存→重开持久化 page_setup。
    #[test]
    fn save_from_edit_blocks_native_docx_and_roundtrips_bdocx_page_setup() {
        let root = temp_ws("save-guard");
        let native_bytes = doc::edit_chain::html_to_docx("<p>受保护原件</p>", None).unwrap();
        std::fs::write(root.join("native.docx"), &native_bytes).unwrap();
        let (state, app) = setup_state_and_app(&root);

        let err = route_save_from_edit(
            &req(
                "doc.save_from_edit",
                serde_json::json!({
                    "relPath": "native.docx",
                    "html": "<p>篡改内容</p>",
                    "baseline": "12345"
                }),
            ),
            &state,
            &app.handle(),
        )
        .unwrap_err();
        assert_eq!(err.code, "DOC_NOT_BDOCX");
        assert_eq!(
            std::fs::read(root.join("native.docx")).unwrap(),
            native_bytes
        );

        let draft = route_create_draft(
            &req(
                "doc.create_draft",
                serde_json::json!({ "relPath": "native.docx" }),
            ),
            &state,
        )
        .unwrap();
        let draft_rel = draft["rel_path"].as_str().unwrap().to_string();
        let opened = route_open_for_edit(
            &req(
                "doc.open_for_edit",
                serde_json::json!({ "relPath": draft_rel }),
            ),
            &state,
            &app.handle(),
        )
        .unwrap();
        let baseline = opened["baseline"].as_str().unwrap().to_string();
        assert_eq!(opened["page_setup"]["paperSize"], "A4");

        let next_ps = serde_json::json!({
            "paperSize": "Letter",
            "orientation": "landscape",
            "marginTopMm": 20.0,
            "marginRightMm": 15.0,
            "marginBottomMm": 20.0,
            "marginLeftMm": 15.0,
            "columns": 2,
            "pageColor": "#F8FAFC",
            "headerText": "页眉测试",
            "footerText": "页脚测试",
            "showPageNumber": true,
            "watermark": "INTERNAL"
        });
        let saved = route_save_from_edit(
            &req(
                "doc.save_from_edit",
                serde_json::json!({
                    "relPath": draft_rel,
                    "html": "<p>已编辑草稿</p>",
                    "baseline": baseline,
                    "pageSetup": next_ps
                }),
            ),
            &state,
            &app.handle(),
        )
        .unwrap();
        assert!(saved["baseline"].as_str().is_some());

        let reopened = route_open_for_edit(
            &req(
                "doc.open_for_edit",
                serde_json::json!({ "relPath": draft_rel }),
            ),
            &state,
            &app.handle(),
        )
        .unwrap();
        assert!(reopened["html"].as_str().unwrap().contains("已编辑草稿"));
        assert_eq!(reopened["page_setup"]["paperSize"], "Letter");
        assert_eq!(reopened["page_setup"]["orientation"], "landscape");
        assert_eq!(reopened["page_setup"]["columns"], 2);
        assert_eq!(reopened["page_setup"]["pageColor"], "#F8FAFC");
        assert_eq!(reopened["page_setup"]["headerText"], "页眉测试");
        assert_eq!(reopened["page_setup"]["footerText"], "页脚测试");
        assert_eq!(reopened["page_setup"]["showPageNumber"], true);
        assert_eq!(reopened["page_setup"]["watermark"], "INTERNAL");
        // 原件保持只读未改
        assert_eq!(
            std::fs::read(root.join("native.docx")).unwrap(),
            native_bytes
        );

        let _ = std::fs::remove_dir_all(&root);
    }

    // covers: BR-WS-OBS-001, BR-DOC-DATA-002
    #[test]
    fn save_from_edit_rejects_conflict_before_creating_next_media_dir() {
        let root = temp_ws("save-conflict");
        let initial_bytes = doc::edit_chain::html_to_docx("<p>初始草稿</p>", None).unwrap();
        let disk_changed_bytes =
            doc::edit_chain::html_to_docx("<p>外部已修改磁盘内容</p>", None).unwrap();
        let draft_rel = "conflict.draft.docx";
        std::fs::write(root.join(draft_rel), &initial_bytes).unwrap();
        workspace::listing::mark_bdocx(&root, draft_rel).unwrap();
        let (state, app) = setup_state_and_app(&root);

        let opened = route_open_for_edit(
            &req(
                "doc.open_for_edit",
                serde_json::json!({ "relPath": draft_rel }),
            ),
            &state,
            &app.handle(),
        )
        .unwrap();
        let stale_baseline = opened["baseline"].as_str().unwrap().to_string();

        // Simulate external modification after open_for_edit
        std::fs::write(root.join(draft_rel), &disk_changed_bytes).unwrap();

        let edited_html = "<p>冲突后试图保存的正文</p>";
        let would_be_next_bytes =
            doc::edit_chain::patch_docx_with_html(&initial_bytes, edited_html, None).unwrap();
        let next_media_dir =
            doc::image_media::edit_media_dir(workspace::save::content_hash(&would_be_next_bytes));
        let _ = std::fs::remove_dir_all(&next_media_dir);

        let err = route_save_from_edit(
            &req(
                "doc.save_from_edit",
                serde_json::json!({
                    "relPath": draft_rel,
                    "html": edited_html,
                    "baseline": stale_baseline,
                    "override": false
                }),
            ),
            &state,
            &app.handle(),
        )
        .unwrap_err();
        assert_eq!(err.code, "WS_SAVE_CONFLICT");
        assert_eq!(
            std::fs::read(root.join(draft_rel)).unwrap(),
            disk_changed_bytes
        );
        assert!(
            !next_media_dir.exists(),
            "发生保存冲突前不得预先创建 next_media_dir"
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    // covers: BR-DOC-DATA-002
    // 结构化投影是可选只读附加字段（BDOCX-STRUCTURED-EDIT-PROTOCOL-01）：
    // 未请求时响应形状不变；请求时只追加 projection，html/page_setup/baseline 全部守恒。
    #[test]
    fn open_for_edit_projection_is_opt_in_and_additive() {
        let root = temp_ws("open-projection");
        let bytes = doc::edit_chain::html_to_docx("<h1>标题</h1><p>正文</p>", None).unwrap();
        std::fs::write(root.join("source.docx"), &bytes).unwrap();
        let (state, app) = setup_state_and_app(&root);
        let draft = route_create_draft(
            &req(
                "doc.create_draft",
                serde_json::json!({ "relPath": "source.docx" }),
            ),
            &state,
        )
        .unwrap();
        let draft_rel = draft["rel_path"].as_str().unwrap().to_string();

        let plain = route_open_for_edit(
            &req(
                "doc.open_for_edit",
                serde_json::json!({ "relPath": draft_rel }),
            ),
            &state,
            &app.handle(),
        )
        .unwrap();
        assert!(
            plain.get("projection").is_none(),
            "未请求投影时响应不得出现 projection 字段"
        );

        let projected = route_open_for_edit(
            &req(
                "doc.open_for_edit",
                serde_json::json!({ "relPath": draft_rel, "projection": true }),
            ),
            &state,
            &app.handle(),
        )
        .unwrap();
        let projection = projected.get("projection").expect("请求投影时必须返回");
        assert_eq!(projection["schemaVersion"], 1);
        assert!(projection["blockCount"].as_u64().unwrap() >= 2);
        assert_eq!(projection["blocks"][0]["kind"], "heading");
        assert_eq!(projected["format"], "html");
        // 打开链每次注入新的会话内 blockId（block_backfill），故此处比对顶层锚点数量而非 HTML 字面量。
        let plain_html = plain["html"].as_str().unwrap();
        let projected_html = projected["html"].as_str().unwrap();
        assert_eq!(
            plain_html.matches("data-docx-index=").count(),
            projected_html.matches("data-docx-index=").count()
        );
        assert!(projected_html.contains("标题") && projected_html.contains("正文"));
        assert_eq!(projected["baseline"], plain["baseline"]);
        assert_eq!(projected["page_setup"], plain["page_setup"]);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn save_ooxml_package_enforces_bdocx_conflict_validator_and_atomic_save() {
        let root = temp_ws("save-ooxml-pkg");
        let native_rel = "native.docx";
        let initial_docx = doc::edit_chain::html_to_docx("<p>初始段落</p>", None).unwrap();
        std::fs::write(root.join(native_rel), &initial_docx).unwrap();
        let (state, app) = setup_state_and_app(&root);
        let baseline = workspace::save::content_hash(&initial_docx);

        fn b64_encode(bytes: &[u8]) -> String {
            const TBL: &[u8; 64] =
                b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
            let mut out = String::new();
            for chunk in bytes.chunks(3) {
                let b0 = chunk[0] as u32;
                let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
                let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
                let n = (b0 << 16) | (b1 << 8) | b2;
                out.push(TBL[((n >> 18) & 63) as usize] as char);
                out.push(TBL[((n >> 12) & 63) as usize] as char);
                out.push(if chunk.len() > 1 { TBL[((n >> 6) & 63) as usize] as char } else { '=' });
                out.push(if chunk.len() > 2 { TBL[(n & 63) as usize] as char } else { '=' });
            }
            out
        }

        // 1. 原生 docx 必须被拒绝
        let err_native = route_save_ooxml_package(
            &req(
                "doc.save_ooxml_package",
                serde_json::json!({
                    "relPath": native_rel,
                    "docxBase64": b64_encode(&initial_docx),
                    "baseline": baseline,
                }),
            ),
            &state,
            &app.handle(),
        )
        .unwrap_err();
        assert_eq!(err_native.code, "DOC_NOT_BDOCX");

        // 创建 EditDraft (BDocx)
        let draft = route_create_draft(
            &req("doc.create_draft", serde_json::json!({ "relPath": native_rel })),
            &state,
        )
        .unwrap();
        let draft_rel = draft["rel_path"].as_str().unwrap();

        // 2. 基线冲突拒绝且原文件不变
        let err_conflict = route_save_ooxml_package(
            &req(
                "doc.save_ooxml_package",
                serde_json::json!({
                    "relPath": draft_rel,
                    "docxBase64": b64_encode(&initial_docx),
                    "baseline": baseline.wrapping_add(1),
                }),
            ),
            &state,
            &app.handle(),
        )
        .unwrap_err();
        assert_eq!(err_conflict.code, "WS_SAVE_CONFLICT");

        // 3. 畸形包触发 ooxml_validator 硬门禁拒绝且原文件不变
        let err_invalid = route_save_ooxml_package(
            &req(
                "doc.save_ooxml_package",
                serde_json::json!({
                    "relPath": draft_rel,
                    "docxBase64": b64_encode(b"not-a-valid-zip"),
                    "baseline": baseline,
                }),
            ),
            &state,
            &app.handle(),
        )
        .unwrap_err();
        assert_eq!(err_invalid.code, "DOC_OOXML_VALIDATION_FAILED");
        assert_eq!(std::fs::read(root.join(draft_rel)).unwrap(), initial_docx);

        // 4. 合法 OOXML 包原子落盘并返回新 baseline
        let updated_docx = doc::edit_chain::html_to_docx("<p>Phase 3 写回成功</p>", None).unwrap();
        let saved = route_save_ooxml_package(
            &req(
                "doc.save_ooxml_package",
                serde_json::json!({
                    "relPath": draft_rel,
                    "docxBase64": b64_encode(&updated_docx),
                    "baseline": baseline,
                }),
            ),
            &state,
            &app.handle(),
        )
        .unwrap();
        let next_baseline = saved["baseline"].as_str().unwrap();
        assert_eq!(
            next_baseline,
            workspace::save::content_hash(&updated_docx).to_string()
        );
        assert_eq!(std::fs::read(root.join(draft_rel)).unwrap(), updated_docx);

        let _ = std::fs::remove_dir_all(&root);
    }

    // covers: BR-DOC-DATA-002, BR-DOC-DATA-003
    #[test]
    fn open_ooxml_package_enforces_bdocx_and_returns_exact_bytes_and_baseline() {
        let root = temp_ws("open-ooxml-pkg");
        let native_rel = "native.docx";
        let draft_rel = "native.draft.docx";
        let initial_docx = doc::edit_chain::html_to_docx("<p>DOCX 2.0 零 HTML 打开</p>", None).unwrap();
        std::fs::write(root.join(native_rel), &initial_docx).unwrap();
        std::fs::write(root.join(draft_rel), &initial_docx).unwrap();

        let (state, app) = setup_state_and_app(&root);

        // 1. 原生 docx 被拒绝
        let err_native = route_open_ooxml_package(
            &req("doc.open_ooxml_package", serde_json::json!({ "relPath": native_rel })),
            &state,
            &app.handle(),
        )
        .unwrap_err();
        assert_eq!(err_native.code, "DOC_NOT_BDOCX");

        // 2. BDocx 原子返回原包 base64、准确 baseline 与 page_setup（不含 html）
        let opened = route_open_ooxml_package(
            &req("doc.open_ooxml_package", serde_json::json!({ "relPath": draft_rel })),
            &state,
            &app.handle(),
        )
        .unwrap();
        assert_eq!(opened["format"], "ooxml");
        assert!(opened.get("html").is_none());
        assert_eq!(
            opened["baseline"].as_str().unwrap(),
            workspace::save::content_hash(&initial_docx).to_string()
        );
        let decoded = base64_decode(opened["docx_base64"].as_str().unwrap()).unwrap();
        assert_eq!(decoded, initial_docx);
        assert!(opened.get("page_setup").is_some());

        let _ = std::fs::remove_dir_all(&root);
    }

    // covers: BR-DOC-DATA-002, BR-DOC-DATA-003
    #[test]
    fn open_and_save_ooxml_package_supports_in_memory_draft_from_native_docx() {
        let root = temp_ws("in-memory-native-draft");
        let native_rel = "native.docx";
        let draft_rel = "native.draft.docx";
        let initial_docx = doc::edit_chain::html_to_docx("<p>原生原件正文</p>", None).unwrap();
        let updated_docx = doc::edit_chain::html_to_docx("<p>内存草稿修改后正文</p>", None).unwrap();
        std::fs::write(root.join(native_rel), &initial_docx).unwrap();

        let (state, app) = setup_state_and_app(&root);

        // 1. draftFromNative=true 仅只读读取原件字节，返回 baseline=null 与 draft_rel_path，磁盘零写入
        let opened = route_open_ooxml_package(
            &req(
                "doc.open_ooxml_package",
                serde_json::json!({ "relPath": native_rel, "draftFromNative": true }),
            ),
            &state,
            &app.handle(),
        )
        .unwrap();
        assert!(opened["baseline"].is_null());
        assert_eq!(opened["draft_rel_path"].as_str(), Some(draft_rel));
        assert_eq!(base64_decode(opened["docx_base64"].as_str().unwrap()).unwrap(), initial_docx);
        assert!(!root.join(draft_rel).exists(), "未保存前不得在磁盘创建实体草稿");

        // 2. 用户保存时携带 baseline=null 首次原子落盘创建 *.draft.docx，原件保持字节不变
        let saved = route_save_ooxml_package(
            &req(
                "doc.save_ooxml_package",
                serde_json::json!({
                    "relPath": draft_rel,
                    "docxBase64": base64_encode(&updated_docx),
                    "baseline": null,
                    "override": false,
                }),
            ),
            &state,
            &app.handle(),
        )
        .unwrap();
        assert_eq!(
            saved["baseline"].as_str().unwrap(),
            workspace::save::content_hash(&updated_docx).to_string()
        );
        assert!(root.join(draft_rel).exists());
        assert_eq!(std::fs::read(root.join(draft_rel)).unwrap(), updated_docx);
        assert_eq!(std::fs::read(root.join(native_rel)).unwrap(), initial_docx);
        assert!(workspace::listing::is_bdocx(&root, draft_rel));

        // 3. 若磁盘已存在同名草稿而仍传 baseline=null，返回 WS_EXISTS 拒绝覆盖
        let exists_err = route_save_ooxml_package(
            &req(
                "doc.save_ooxml_package",
                serde_json::json!({
                    "relPath": draft_rel,
                    "docxBase64": base64_encode(&updated_docx),
                    "baseline": null,
                    "override": false,
                }),
            ),
            &state,
            &app.handle(),
        )
        .unwrap_err();
        assert_eq!(exists_err.code, "WS_EXISTS");

        let _ = std::fs::remove_dir_all(&root);
    }
}
