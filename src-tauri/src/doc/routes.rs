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

fn is_pptx_rel_path(rel_path: &str) -> bool {
    doc_type_of(rel_path) == "pptx"
}

fn is_draft_pptx_rel_path(rel_path: &str) -> bool {
    rel_path.to_ascii_lowercase().ends_with(".draft.pptx")
}

fn is_xlsx_rel_path(rel_path: &str) -> bool {
    doc_type_of(rel_path) == "xlsx"
}

fn is_draft_xlsx_rel_path(rel_path: &str) -> bool {
    rel_path.to_ascii_lowercase().ends_with(".draft.xlsx")
}

fn validate_pptx_package_bytes(bytes: &[u8]) -> Result<(), String> {
    if bytes.len() < 4 || bytes[0] != 0x50 || bytes[1] != 0x4b {
        return Err("目标文件不是有效的 OOXML (.pptx) 压缩包".to_string());
    }
    let cursor = std::io::Cursor::new(bytes);
    let mut archive = zip::ZipArchive::new(cursor)
        .map_err(|e| format!("无法解析 PPTX ZIP 压缩包: {e}"))?;
    if archive.by_name("ppt/presentation.xml").is_err() {
        return Err("PPTX 包缺少核心部件 ppt/presentation.xml".to_string());
    }
    Ok(())
}

fn validate_xlsx_package_bytes(bytes: &[u8]) -> Result<(), String> {
    if bytes.len() < 4 || bytes[0] != 0x50 || bytes[1] != 0x4b {
        return Err("目标文件不是有效的 OOXML (.xlsx) 压缩包".to_string());
    }
    let cursor = std::io::Cursor::new(bytes);
    let mut archive = zip::ZipArchive::new(cursor)
        .map_err(|e| format!("无法解析 XLSX ZIP 压缩包: {e}"))?;
    if archive.by_name("xl/workbook.xml").is_err() {
        return Err("XLSX 包缺少核心部件 xl/workbook.xml".to_string());
    }
    Ok(())
}

/// 路由 `doc.create_draft`：原生 `.docx` / `.pptx` / `.xlsx` → 同目录草稿副本 `{stem}.draft.{ext}`（守界 X-FORBID-004）。
/// 默认 `overwrite=false`：若草稿已存在则不静默覆盖，直接返回 `{ rel_path, alreadyExisted: true }`；
/// 显式传入 `overwrite=true` 时才从原件重建。源路径若已是 BDocx / BPptx / BXlsx
/// 则拒绝重复创建草稿（`DOC_DRAFT_SOURCE_IS_BDOCX` / `DOC_DRAFT_SOURCE_IS_BPPTX` / `DOC_DRAFT_SOURCE_IS_BXLSX`）。
pub(crate) fn route_create_draft(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let is_docx = is_docx_rel_path(&rel_path);
    let is_pptx = is_pptx_rel_path(&rel_path);
    let is_xlsx = is_xlsx_rel_path(&rel_path);
    if !is_docx && !is_pptx && !is_xlsx {
        return Err(IpcError::new(
            "DOC_UNSUPPORTED_LEGACY_FORMAT",
            "旧版二进制格式不支持创建编辑草稿，请先转换为 .docx / .pptx / .xlsx",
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
    let ext = p.extension().and_then(|e| e.to_str()).unwrap_or(if is_pptx {
        "pptx"
    } else if is_xlsx {
        "xlsx"
    } else {
        "docx"
    });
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
    if is_docx && workspace::listing::is_bdocx(ws_root, &rel_path) {
        return Err(IpcError::new(
            "DOC_DRAFT_SOURCE_IS_BDOCX",
            "当前文档已是可编辑 BDocx，无需重复创建编辑草稿",
            false,
            false,
        ));
    }
    if is_pptx && is_draft_pptx_rel_path(&rel_path) {
        return Err(IpcError::new(
            "DOC_DRAFT_SOURCE_IS_BPPTX",
            "当前演示文稿已是可编辑 BPptx，无需重复创建编辑草稿",
            false,
            false,
        ));
    }
    if is_xlsx && is_draft_xlsx_rel_path(&rel_path) {
        return Err(IpcError::new(
            "DOC_DRAFT_SOURCE_IS_BXLSX",
            "当前工作簿已是可编辑 BXlsx，无需重复创建编辑草稿",
            false,
            false,
        ));
    }
    let (_, abs_draft) = resolve_active(state, &draft_rel)?;
    if !abs_src.exists() {
        return Err(IpcError::new("DOC_NOT_FOUND", "原文档不存在", false, false));
    }
    if abs_draft.exists() && !overwrite {
        if is_docx {
            workspace::listing::mark_bdocx(ws_root, &draft_rel)?;
        } else if is_xlsx && workspace::listing::get_editable_xlsx(ws_root, &draft_rel).is_none() {
            let bytes = std::fs::read(&abs_draft).unwrap_or_default();
            let sha = crate::doc::native_xlsx::sha256_hex(&bytes);
            let _ = workspace::listing::register_editable_xlsx(
                ws_root,
                &draft_rel,
                "copy",
                Some(&rel_path),
                &sha,
            );
        }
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
    if is_docx {
        workspace::listing::mark_bdocx(ws_root, &draft_rel)?;
    } else if is_xlsx {
        let bytes = std::fs::read(&abs_draft).unwrap_or_default();
        let sha = crate::doc::native_xlsx::sha256_hex(&bytes);
        let _ = workspace::listing::register_editable_xlsx(
            ws_root,
            &draft_rel,
            "copy",
            Some(&rel_path),
            &sha,
        );
    }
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
    let is_docx = is_docx_rel_path(&rel_path);
    let is_pptx = is_pptx_rel_path(&rel_path);
    let is_xlsx = is_xlsx_rel_path(&rel_path);
    if !is_docx && !is_pptx && !is_xlsx {
        return Err(IpcError::new(
            "DOC_NOT_BDOCX",
            "目标文件不是 .docx / .pptx / .xlsx 文档",
            false,
            false,
        ));
    }
    let is_editable_ooxml = if is_docx {
        workspace::listing::is_bdocx(std::path::Path::new(&ws.root_path), &rel_path)
    } else if is_pptx {
        is_draft_pptx_rel_path(&rel_path)
    } else {
        is_draft_xlsx_rel_path(&rel_path)
    };
    if !is_editable_ooxml && !draft_from_native {
        return Err(IpcError::new(
            if is_pptx {
                "DOC_NOT_BPPTX"
            } else if is_xlsx {
                "DOC_NOT_BXLSX"
            } else {
                "DOC_NOT_BDOCX"
            },
            if is_pptx {
                "原生 pptx 不能直接编辑，请先创建 BPptx 编辑草稿"
            } else if is_xlsx {
                "原生 xlsx 不能直接编辑，请先创建 BXlsx 编辑草稿"
            } else {
                "原生 docx 不能直接编辑，请先创建 BDocx"
            },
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
                &format!("读 OOXML 文件失败: {e}"),
                true,
                false,
            ));
        }
    };
    if is_pptx {
        if let Err(msg) = validate_pptx_package_bytes(&bytes) {
            let st = transition(opening, DocConvertEvent::ConvertFail)
                .expect("OpenConverting+ConvertFail→OpenError");
            emit_doc01(app, &rel_path, st);
            return Err(IpcError::new("DOC_EDIT_CONVERT_FAIL", &msg, false, false));
        }
    } else if is_xlsx {
        if let Err(msg) = validate_xlsx_package_bytes(&bytes) {
            let st = transition(opening, DocConvertEvent::ConvertFail)
                .expect("OpenConverting+ConvertFail→OpenError");
            emit_doc01(app, &rel_path, st);
            return Err(IpcError::new("DOC_EDIT_CONVERT_FAIL", &msg, false, false));
        }
    } else if bytes.len() < 4 || bytes[0] != 0x50 || bytes[1] != 0x4b {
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
    let page_setup = if is_docx {
        doc::native_docx::read_page_setup(&bytes).ok()
    } else {
        None
    };
    let ready = transition(opening, DocConvertEvent::ConvertOk)
        .expect("OpenConverting+ConvertOk→Ready");
    emit_doc01(app, &rel_path, ready);
    // 方案 B（内存无头草稿）：从原生 .docx / .pptx / .xlsx 只读读取字节派生内存草稿时，baseline 返回 null（尚未落盘），
    // 不写磁盘，直到用户显式保存时才原子落盘创建 {stem}.draft.{ext}。
    let draft_rel_path = if !is_editable_ooxml && draft_from_native {
        if is_pptx {
            let stem = rel_path
                .strip_suffix(".pptx")
                .or_else(|| rel_path.strip_suffix(".PPTX"))
                .unwrap_or(&rel_path);
            Some(format!("{stem}.draft.pptx"))
        } else if is_xlsx {
            let stem = rel_path
                .strip_suffix(".xlsx")
                .or_else(|| rel_path.strip_suffix(".XLSX"))
                .unwrap_or(&rel_path);
            Some(format!("{stem}.draft.xlsx"))
        } else {
            let stem = rel_path
                .strip_suffix(".docx")
                .or_else(|| rel_path.strip_suffix(".DOCX"))
                .unwrap_or(&rel_path);
            Some(format!("{stem}.draft.docx"))
        }
    } else {
        None
    };
    let b64 = base64_encode(&bytes);
    Ok(serde_json::json!({
        "format": if is_pptx { "pptx_ooxml" } else if is_xlsx { "xlsx_ooxml" } else { "ooxml" },
        "docx_base64": b64,
        "package_base64": b64,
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
 * term_ref: TERM-DOC-001, TERM-DOC-002, TERM-DOC-006, TERM-DOC-007
 * boundary: in=EditableOoxmlRelPathBase64AndBaseline | out=ValidatedAtomicSavedBaseline | does_not=write_native_ooxml_or_bypass_ooxml_validator
 */
/// 路由 `doc.save_ooxml_package`（DOCX 2.0 / BPptx / BXlsx）：接收前端 OOXML 外科 Patch 字节包，
/// 强制校验 BDocx / BPptx / BXlsx 身份、baseline 冲突保护与 OOXML 硬门禁后原子落盘。
pub(crate) fn route_save_ooxml_package<R: tauri::Runtime>(
    request: &CommandRequest,
    state: &AppState,
    app: &tauri::AppHandle<R>,
) -> Result<serde_json::Value, IpcError> {
    use doc::convert::{transition, DocConvertEvent, DocConvertState};
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let encoded = request
        .params
        .get("packageBase64")
        .or_else(|| request.params.get("docxBase64"))
        .and_then(|v| v.as_str())
        .ok_or_else(|| IpcError::new("DOC_OOXML_BYTES_REQUIRED", "缺少 docxBase64/packageBase64 参数", false, false))?;
    let baseline = optional_u64_param(request, "baseline", "DOC_BASELINE_INVALID")?;
    let override_confirmed = bool_param(request, "override", false);

    let (ws, abs) = resolve_active(state, &rel_path)?;
    let is_docx = is_docx_rel_path(&rel_path);
    let is_pptx = is_pptx_rel_path(&rel_path);
    let is_xlsx = is_xlsx_rel_path(&rel_path);
    let is_draft_suffix = if is_pptx {
        is_draft_pptx_rel_path(&rel_path)
    } else if is_xlsx {
        is_draft_xlsx_rel_path(&rel_path)
    } else {
        rel_path.to_ascii_lowercase().ends_with(".draft.docx")
    };
    let unsaved_draft_create = baseline.is_none();
    if unsaved_draft_create && !is_draft_suffix {
        return Err(IpcError::new(
            "DOC_BASELINE_REQUIRED",
            if is_pptx {
                "保存 BPptx 必须携带加载基线"
            } else if is_xlsx {
                "保存 BXlsx 必须携带加载基线"
            } else {
                "保存 BDocx 必须携带加载基线"
            },
            false,
            false,
        ));
    }
    if (!is_docx && !is_pptx && !is_xlsx)
        || (is_docx
            && !unsaved_draft_create
            && !workspace::listing::is_bdocx(std::path::Path::new(&ws.root_path), &rel_path))
        || ((is_pptx || is_xlsx) && !is_draft_suffix)
    {
        return Err(IpcError::new(
            if is_pptx {
                "DOC_NOT_BPPTX"
            } else if is_xlsx {
                "DOC_NOT_BXLSX"
            } else {
                "DOC_NOT_BDOCX"
            },
            if is_pptx {
                "原生 pptx 不能通过编辑链写回，请先创建编辑草稿（BPptx）"
            } else if is_xlsx {
                "原生 xlsx 不能通过编辑链写回，请先创建编辑草稿（BXlsx）"
            } else {
                "原生 docx 不能通过编辑链写回，请先创建编辑草稿（BDocx）"
            },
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
    } else if !abs.exists() {
        if !override_confirmed {
            return Err(IpcError::new(
                "WS_SAVE_CONFLICT",
                "目标文件已在打开后被外部删除，请确认重新写回或关闭草稿",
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
            "OOXML 内容为空，拒绝写盘",
            false,
            false,
        ));
    }
    if is_pptx {
        if let Err(err_msg) = doc::pptx_validator::validate_pptx_bytes(&docx_bytes).into_result() {
            let st = transition(saving, DocConvertEvent::SaveConvertFail)
                .expect("SaveConverting+SaveConvertFail→SaveError");
            emit_doc01(app, &rel_path, st);
            return Err(IpcError::new(
                "DOC_OOXML_VALIDATION_FAILED",
                &format!("PPTX OOXML 硬门禁校验失败，原文件未修改: {err_msg}"),
                false,
                false,
            ));
        }
    } else if is_xlsx {
        if let Err(err_msg) = validate_xlsx_package_bytes(&docx_bytes) {
            let st = transition(saving, DocConvertEvent::SaveConvertFail)
                .expect("SaveConverting+SaveConvertFail→SaveError");
            emit_doc01(app, &rel_path, st);
            return Err(IpcError::new(
                "DOC_OOXML_VALIDATION_FAILED",
                &format!("XLSX OOXML 硬门禁校验失败，原文件未修改: {err_msg}"),
                false,
                false,
            ));
        }
    } else {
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
    if unsaved_draft_create && is_docx {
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
    workspace::operation::mark_create_document_bundles_saved_for_path(
        &conn,
        &doc_ref.workspace_id,
        &doc_ref.rel_path,
    )
    .map_err(|error| IpcError::new("WS_OPERATION_DB_ERROR", &error.to_string(), true, false))?;
    Ok(serde_json::json!({
        "baseline": saved.baseline.to_string(),
    }))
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

/**
 * @GOV
 * codes:    BR-DOC-DATA-004-API-DOC-DOC-CONVERT-305
 * type:     API
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-004
 * boundary: in=XlsxOpenCommandRequest | out=XlsxWorkbookOverviewWithWorkspaceEditableIdentity | effect=fs | does_not=modifyWorkbookOrPromoteOriginal
 */
/// 路由 `doc.xlsx_open`：解析工作簿概览并结合 WS 产物清单返回可编辑身份与磁盘基线 SHA-256。
pub(crate) fn route_xlsx_open(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let (ws, abs) = resolve_active(state, &rel_path)?;
    let overview = crate::doc::native_xlsx::inspect_workbook_path(&abs)?;
    let artifact =
        crate::workspace::listing::get_editable_xlsx(std::path::Path::new(&ws.root_path), &rel_path);
    Ok(serde_json::json!({
        "relPath": rel_path,
        "editable": artifact.is_some(),
        "artifactId": artifact.as_ref().map(|a| a.artifact_id.as_str()),
        "kind": artifact.as_ref().map(|a| a.kind.as_str()),
        "sourceRelPath": artifact.as_ref().and_then(|a| a.source_rel_path.as_deref()),
        "baselineSha256": overview.sha256,
        "overview": overview,
    }))
}

/**
 * @GOV
 * codes:    BR-DOC-DATA-004-API-DOC-DOC-CONVERT-306
 * type:     API
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-004
 * boundary: in=XlsxReadRangeCommandRequest | out=TypedXlsxRangeReadResult | effect=fs | does_not=modifyWorkbookOrLoseTypedValues
 */
/// 路由 `doc.xlsx_read_range`：按稳定 `sheetId` 与 0-based 矩形读取工作簿类型化单元格。
pub(crate) fn route_xlsx_read_range(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let sheet_id = str_param(request, "sheetId", "DOC_XLSX_SHEET_ID_REQUIRED")?;
    let start_row = request
        .params
        .get("startRow")
        .and_then(|v| v.as_u64())
        .unwrap_or(0) as u32;
    let end_row = request
        .params
        .get("endRow")
        .and_then(|v| v.as_u64())
        .unwrap_or(start_row as u64 + 199) as u32;
    let start_col = request
        .params
        .get("startCol")
        .and_then(|v| v.as_u64())
        .unwrap_or(0) as u32;
    let end_col = request
        .params
        .get("endCol")
        .and_then(|v| v.as_u64())
        .unwrap_or(start_col as u64 + 31) as u32;
    let max_cells = request
        .params
        .get("maxCells")
        .and_then(|v| v.as_u64())
        .unwrap_or(crate::doc::native_xlsx::DEFAULT_MAX_READ_CELLS as u64) as usize;

    let (_ws, abs) = resolve_active(state, &rel_path)?;
    let bytes = std::fs::read(&abs).map_err(|e| {
        IpcError::new("DOC_XLSX_READ_FAILED", &format!("读取工作簿失败: {e}"), true, false)
    })?;
    let result = crate::doc::native_xlsx::read_range_from_bytes(
        &bytes,
        &sheet_id,
        start_row,
        end_row,
        start_col,
        end_col,
        max_cells,
    )?;
    serde_json::to_value(result).map_err(|e| {
        IpcError::new("DOC_XLSX_SERIALIZE_FAILED", &format!("序列化范围结果失败: {e}"), false, false)
    })
}

/**
 * @GOV
 * codes:    BR-DOC-DATA-004-API-DOC-DOC-CONVERT-307
 * type:     API
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-004
 * boundary: in=XlsxSavePatchesCommandRequest | out=AtomicSavedXlsxPatchReport | effect=fs | does_not=modifyReadOnlyOriginalOrOverwriteExternalConflict
 */
/// 路由 `doc.xlsx_save_patches`：核验可编辑产物身份（拒绝原件）与磁盘基线，经 DOC 生成并回读校验
/// 局部补丁包，再交 WS 原子落盘并更新清单基线（BR-DOC-DATA-004 / BR-WS-DATA-004）。
pub(crate) fn route_xlsx_save_patches(
    request: &CommandRequest,
    state: &AppState,
) -> Result<serde_json::Value, IpcError> {
    let rel_path = str_param(request, "relPath", "WS_REL_PATH_REQUIRED")?;
    let expected_sha = request
        .params
        .get("expectedSha256")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let allow_override = bool_param(request, "override", false);
    let patches_val = request.params.get("patches").cloned().ok_or_else(|| {
        IpcError::new("DOC_XLSX_PATCHES_REQUIRED", "缺少 patches 参数", false, false)
    })?;
    let patches: Vec<crate::doc::native_xlsx::XlsxCellPatch> = serde_json::from_value(patches_val)
        .map_err(|e| {
            IpcError::new(
                "DOC_XLSX_PATCHES_INVALID",
                &format!("无法解析单元格补丁载荷: {e}"),
                false,
                false,
            )
        })?;

    let (ws, abs_target) = resolve_active(state, &rel_path)?;
    let ws_root = std::path::Path::new(&ws.root_path);
    let artifact = crate::workspace::listing::get_editable_xlsx(ws_root, &rel_path).ok_or_else(|| {
        IpcError::new(
            "WS_XLSX_READONLY_ORIGINAL",
            "该工作簿未登记为可编辑产物（原件只读），请先创建可编辑副本",
            false,
            false,
        )
    })?;

    let protected_src_abs = artifact
        .source_rel_path
        .as_deref()
        .and_then(|s| resolve_active(state, s).ok().map(|(_, p)| p));

    let current_bytes = std::fs::read(&abs_target).map_err(|e| {
        IpcError::new("DOC_XLSX_READ_FAILED", &format!("读取目标工作簿失败: {e}"), true, false)
    })?;
    let current_sha = crate::doc::native_xlsx::sha256_hex(&current_bytes);
    if let Some(exp) = expected_sha {
        if !allow_override && current_sha != exp {
            return Err(IpcError::new(
                "WS_SAVE_CONFLICT",
                "工作簿已被外部程序修改，已保留本地编辑；请选择另存副本或放弃本地修改并重载",
                false,
                false,
            ));
        }
    }

    let (patched_bytes, report) =
        crate::doc::native_xlsx::apply_cell_patches_to_bytes(&current_bytes, &patches)?;
    let saved = crate::workspace::save::save_atomic_checked(
        &abs_target,
        expected_sha,
        &patched_bytes,
        allow_override,
        protected_src_abs.as_deref(),
    )?;
    crate::workspace::listing::update_xlsx_baseline(ws_root, &rel_path, &saved.sha256)?;

    Ok(serde_json::json!({
        "relPath": rel_path,
        "artifactId": artifact.artifact_id,
        "report": report,
        "saved": saved,
    }))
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

    // covers: BR-DOC-DATA-002, BR-DOC-DATA-003
    #[test]
    fn create_draft_and_ooxml_package_roundtrip_supports_bpptx() {
        use std::io::Write;
        fn minimal_pptx(slide_text: &str) -> Vec<u8> {
            let mut buf = std::io::Cursor::new(Vec::new());
            {
                let mut zip = zip::ZipWriter::new(&mut buf);
                let opts = zip::write::FileOptions::default();
                zip.start_file("ppt/presentation.xml", opts).unwrap();
                zip.write_all(b"<p:presentation xmlns:p=\"http://schemas.openxmlformats.org/presentationml/2006/main\"/>").unwrap();
                zip.start_file("ppt/slides/slide1.xml", opts).unwrap();
                zip.write_all(format!("<p:sld><a:t>{slide_text}</a:t></p:sld>").as_bytes()).unwrap();
                zip.finish().unwrap();
            }
            buf.into_inner()
        }

        let root = temp_ws("bpptx-roundtrip");
        let native_rel = "deck.pptx";
        let draft_rel = "deck.draft.pptx";
        let initial_pptx = minimal_pptx("Slide 1 Initial");
        let updated_pptx = minimal_pptx("Slide 1 Edited");
        std::fs::write(root.join(native_rel), &initial_pptx).unwrap();

        let (state, app) = setup_state_and_app(&root);

        // 1. 原生 .pptx 不能直接走编辑链打开
        let err_native = route_open_ooxml_package(
            &req("doc.open_ooxml_package", serde_json::json!({ "relPath": native_rel })),
            &state,
            &app.handle(),
        )
        .unwrap_err();
        assert_eq!(err_native.code, "DOC_NOT_BPPTX");

        // 2. 创建同目录 BPptx 编辑草稿，且二次调用幂等不覆盖
        let created = route_create_draft(
            &req("doc.create_draft", serde_json::json!({ "relPath": native_rel })),
            &state,
        )
        .unwrap();
        assert_eq!(created["rel_path"].as_str(), Some(draft_rel));
        assert_eq!(created["alreadyExisted"].as_bool(), Some(false));

        let reused = route_create_draft(
            &req("doc.create_draft", serde_json::json!({ "relPath": native_rel })),
            &state,
        )
        .unwrap();
        assert_eq!(reused["alreadyExisted"].as_bool(), Some(true));

        // 3. 对 *.draft.pptx 拒绝二次创建草稿
        let dup_err = route_create_draft(
            &req("doc.create_draft", serde_json::json!({ "relPath": draft_rel })),
            &state,
        )
        .unwrap_err();
        assert_eq!(dup_err.code, "DOC_DRAFT_SOURCE_IS_BPPTX");

        // 4. 打开并原子保存 BPptx，原件保持字节不变
        let opened = route_open_ooxml_package(
            &req("doc.open_ooxml_package", serde_json::json!({ "relPath": draft_rel })),
            &state,
            &app.handle(),
        )
        .unwrap();
        assert_eq!(opened["format"], "pptx_ooxml");
        let baseline = opened["baseline"].as_str().unwrap().to_string();

        let saved = route_save_ooxml_package(
            &req(
                "doc.save_ooxml_package",
                serde_json::json!({
                    "relPath": draft_rel,
                    "packageBase64": base64_encode(&updated_pptx),
                    "baseline": baseline,
                    "override": false,
                }),
            ),
            &state,
            &app.handle(),
        )
        .unwrap();
        assert_eq!(
            saved["baseline"].as_str().unwrap(),
            workspace::save::content_hash(&updated_pptx).to_string()
        );
        assert_eq!(std::fs::read(root.join(draft_rel)).unwrap(), updated_pptx);
        assert_eq!(std::fs::read(root.join(native_rel)).unwrap(), initial_pptx);

        let _ = std::fs::remove_dir_all(&root);
    }

    // covers: BR-DOC-DATA-002, BR-DOC-DATA-003
    #[test]
    fn create_draft_and_ooxml_package_roundtrip_supports_bxlsx() {
        use std::io::Write;
        fn minimal_xlsx(cell_val: &str) -> Vec<u8> {
            let mut buf = std::io::Cursor::new(Vec::new());
            {
                let mut zip = zip::ZipWriter::new(&mut buf);
                let opts = zip::write::FileOptions::default();
                zip.start_file("xl/workbook.xml", opts).unwrap();
                zip.write_all(b"<workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"><sheets><sheet name=\"Sheet1\" sheetId=\"1\" r:id=\"rId1\"/></sheets></workbook>").unwrap();
                zip.start_file("xl/worksheets/sheet1.xml", opts).unwrap();
                zip.write_all(format!("<worksheet><sheetData><row r=\"1\"><c r=\"A1\"><v>{cell_val}</v></c></row></sheetData></worksheet>").as_bytes()).unwrap();
                zip.finish().unwrap();
            }
            buf.into_inner()
        }

        let root = temp_ws("bxlsx-roundtrip");
        let native_rel = "budget.xlsx";
        let draft_rel = "budget.draft.xlsx";
        let initial_xlsx = minimal_xlsx("100");
        let updated_xlsx = minimal_xlsx("250");
        std::fs::write(root.join(native_rel), &initial_xlsx).unwrap();

        let (state, app) = setup_state_and_app(&root);

        // 1. 原生 .xlsx 不能直接走编辑链打开
        let err_native = route_open_ooxml_package(
            &req("doc.open_ooxml_package", serde_json::json!({ "relPath": native_rel })),
            &state,
            &app.handle(),
        )
        .unwrap_err();
        assert_eq!(err_native.code, "DOC_NOT_BXLSX");

        // 2. 创建同目录 BXlsx 编辑草稿，且二次调用幂等不覆盖
        let created = route_create_draft(
            &req("doc.create_draft", serde_json::json!({ "relPath": native_rel })),
            &state,
        )
        .unwrap();
        assert_eq!(created["rel_path"].as_str(), Some(draft_rel));
        assert_eq!(created["alreadyExisted"].as_bool(), Some(false));

        let reused = route_create_draft(
            &req("doc.create_draft", serde_json::json!({ "relPath": native_rel })),
            &state,
        )
        .unwrap();
        assert_eq!(reused["alreadyExisted"].as_bool(), Some(true));

        // 3. 对 *.draft.xlsx 拒绝二次创建草稿
        let dup_err = route_create_draft(
            &req("doc.create_draft", serde_json::json!({ "relPath": draft_rel })),
            &state,
        )
        .unwrap_err();
        assert_eq!(dup_err.code, "DOC_DRAFT_SOURCE_IS_BXLSX");

        // 4. 打开并原子保存 BXlsx，原件保持字节不变
        let opened = route_open_ooxml_package(
            &req("doc.open_ooxml_package", serde_json::json!({ "relPath": draft_rel })),
            &state,
            &app.handle(),
        )
        .unwrap();
        assert_eq!(opened["format"], "xlsx_ooxml");
        let baseline = opened["baseline"].as_str().unwrap().to_string();

        let saved = route_save_ooxml_package(
            &req(
                "doc.save_ooxml_package",
                serde_json::json!({
                    "relPath": draft_rel,
                    "packageBase64": base64_encode(&updated_xlsx),
                    "baseline": baseline,
                    "override": false,
                }),
            ),
            &state,
            &app.handle(),
        )
        .unwrap();
        assert_eq!(
            saved["baseline"].as_str().unwrap(),
            workspace::save::content_hash(&updated_xlsx).to_string()
        );
        assert_eq!(std::fs::read(root.join(draft_rel)).unwrap(), updated_xlsx);
        assert_eq!(std::fs::read(root.join(native_rel)).unwrap(), initial_xlsx);

        let _ = std::fs::remove_dir_all(&root);
    }
}
