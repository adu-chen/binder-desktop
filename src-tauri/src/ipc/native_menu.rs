//! SYS-IC-02 · 原生系统菜单栏（macOS 零占位树）、统一命令桥（`sys:menu-command`）与动态状态同步。
//!
//! - 零占位：仅挂载当前已真实落地的壳层/编辑/视图/帮助功能。
//! - P0-1 修复：Edit 菜单中的撤销/重做/剪切/复制/粘贴/全选全部改为受控 `MenuItem`，
//!   避免 AppKit `PredefinedMenuItem` 在到达 JS 前吞掉 Sheet/PPTX/HTML/TipTap 画布快捷键。
//! - 动态状态同步：通过既有 `dispatch` 入口路由 `sys.sync_native_menu`，按命令 ID 实时更新
//!   `set_enabled` / `set_checked`，不新增裸 `#[tauri::command]`。

use crate::ipc::{CommandRequest, IpcError};
use serde::Deserialize;
use serde_json::Value;
#[cfg(target_os = "macos")]
use std::collections::HashMap;
#[cfg(target_os = "macos")]
use std::sync::Mutex;
use tauri::{Emitter, Manager};

pub const MENU_APP_SETTINGS_ID: &str = "app.settings";
pub const MENU_DOC_SAVE_ID: &str = "doc.save";
pub const MENU_DOC_SAVE_ALL_ID: &str = "doc.save_all";
pub const MENU_TAB_CLOSE_ID: &str = "tab.close";
pub const MENU_WINDOW_CLOSE_ID: &str = "window.close";
pub const MENU_EDIT_UNDO_ID: &str = "edit.undo";
pub const MENU_EDIT_REDO_ID: &str = "edit.redo";
pub const MENU_EDIT_CUT_ID: &str = "edit.cut";
pub const MENU_EDIT_COPY_ID: &str = "edit.copy";
pub const MENU_EDIT_PASTE_ID: &str = "edit.paste";
pub const MENU_EDIT_SELECT_ALL_ID: &str = "edit.select_all";
pub const MENU_VIEW_COMMAND_PALETTE_ID: &str = "view.command_palette";
pub const MENU_VIEW_TOGGLE_SIDEBAR_ID: &str = "view.toggle_sidebar";
pub const MENU_VIEW_TOGGLE_AGENT_ID: &str = "view.toggle_agent";
pub const MENU_THEME_SYSTEM_ID: &str = "view.theme.system";
pub const MENU_THEME_LIGHT_ID: &str = "view.theme.light";
pub const MENU_THEME_DARK_ID: &str = "view.theme.dark";
pub const MENU_HELP_SHORTCUTS_ID: &str = "help.shortcuts";

pub const ALL_MANAGED_MENU_IDS: &[&str] = &[
    MENU_APP_SETTINGS_ID,
    MENU_DOC_SAVE_ID,
    MENU_DOC_SAVE_ALL_ID,
    MENU_TAB_CLOSE_ID,
    MENU_WINDOW_CLOSE_ID,
    MENU_EDIT_UNDO_ID,
    MENU_EDIT_REDO_ID,
    MENU_EDIT_CUT_ID,
    MENU_EDIT_COPY_ID,
    MENU_EDIT_PASTE_ID,
    MENU_EDIT_SELECT_ALL_ID,
    MENU_VIEW_COMMAND_PALETTE_ID,
    MENU_VIEW_TOGGLE_SIDEBAR_ID,
    MENU_VIEW_TOGGLE_AGENT_ID,
    MENU_THEME_SYSTEM_ID,
    MENU_THEME_LIGHT_ID,
    MENU_THEME_DARK_ID,
    MENU_HELP_SHORTCUTS_ID,
];

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeMenuItemPatch {
    pub id: String,
    #[serde(default)]
    pub enabled: Option<bool>,
    #[serde(default)]
    pub checked: Option<bool>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SyncNativeMenuParams {
    items: Vec<NativeMenuItemPatch>,
}

#[cfg(target_os = "macos")]
enum ManagedMenuItem {
    Action(tauri::menu::MenuItem<tauri::Wry>),
    Check(tauri::menu::CheckMenuItem<tauri::Wry>),
}

/// 托管原生菜单项句柄表，用于运行期按命令 ID 更新 enabled / checked 状态。
#[derive(Default)]
pub struct NativeMenuHub {
    #[cfg(target_os = "macos")]
    items: Mutex<HashMap<String, ManagedMenuItem>>,
}

impl NativeMenuHub {
    #[cfg(target_os = "macos")]
    fn replace_items(&self, entries: HashMap<String, ManagedMenuItem>) {
        if let Ok(mut guard) = self.items.lock() {
            *guard = entries;
        }
    }

    #[cfg(target_os = "macos")]
    fn apply_patches(&self, patches: &[NativeMenuItemPatch]) -> usize {
        let Ok(guard) = self.items.lock() else {
            return 0;
        };
        let mut updated = 0usize;
        for patch in patches {
            let Some(item) = guard.get(&patch.id) else {
                continue;
            };
            let mut touched = false;
            match item {
                ManagedMenuItem::Action(menu_item) => {
                    if let Some(enabled) = patch.enabled {
                        if menu_item.set_enabled(enabled).is_ok() {
                            touched = true;
                        }
                    }
                }
                ManagedMenuItem::Check(check_item) => {
                    if let Some(enabled) = patch.enabled {
                        if check_item.set_enabled(enabled).is_ok() {
                            touched = true;
                        }
                    }
                    if let Some(checked) = patch.checked {
                        if check_item.set_checked(checked).is_ok() {
                            touched = true;
                        }
                    }
                }
            }
            if touched {
                updated += 1;
            }
        }
        updated
    }
}

/// 独立悬浮窗（`agent-float-*`）允许直接响应的菜单命令白名单；
/// 其余工作台级命令一律路由回主窗口 `main`。
pub fn is_float_window_command(command_id: &str) -> bool {
    matches!(
        command_id,
        MENU_EDIT_UNDO_ID
            | MENU_EDIT_REDO_ID
            | MENU_EDIT_CUT_ID
            | MENU_EDIT_COPY_ID
            | MENU_EDIT_PASTE_ID
            | MENU_EDIT_SELECT_ALL_ID
            | MENU_TAB_CLOSE_ID
            | MENU_WINDOW_CLOSE_ID
    )
}

/// 将外观菜单项 ID 解析为广播偏好值（兼容既有 `sys:theme-preference` 监听）。
pub fn resolve_theme_preference(command_id: &str) -> Option<&'static str> {
    match command_id {
        MENU_THEME_SYSTEM_ID => Some("system"),
        MENU_THEME_LIGHT_ID => Some("light"),
        MENU_THEME_DARK_ID => Some("dark"),
        _ => None,
    }
}

/// 解析并校验 `sys.sync_native_menu` 请求参数。
pub fn parse_menu_sync_items(params: &Value) -> Result<Vec<NativeMenuItemPatch>, IpcError> {
    let parsed: SyncNativeMenuParams = serde_json::from_value(params.clone()).map_err(|err| {
        IpcError::new(
            "SYS_MENU_SYNC_INVALID_PARAMS",
            &format!("sys.sync_native_menu 参数无效: {err}"),
            false,
            false,
        )
    })?;
    for item in &parsed.items {
        if item.id.trim().is_empty() {
            return Err(IpcError::new(
                "SYS_MENU_SYNC_INVALID_PARAMS",
                "sys.sync_native_menu 存在空的菜单项 id",
                false,
                false,
            ));
        }
    }
    Ok(parsed.items)
}

/// `dispatch("sys.sync_native_menu")` 路由：批量更新原生菜单项启停与勾选状态。
pub fn route_sync_native_menu<R: tauri::Runtime>(
    request: &CommandRequest,
    app: &tauri::AppHandle<R>,
) -> Result<Value, IpcError> {
    let patches = parse_menu_sync_items(&request.params)?;
    let requested = patches.len();
    #[cfg(target_os = "macos")]
    let updated = app
        .try_state::<NativeMenuHub>()
        .map(|hub| hub.apply_patches(&patches))
        .unwrap_or(0);
    #[cfg(not(target_os = "macos"))]
    let updated = {
        let _ = app;
        0usize
    };
    Ok(serde_json::json!({
        "requested": requested,
        "updated": updated,
    }))
}

/// 统一处理原生菜单点击/快捷键事件，按多窗口路由策略投递 `sys:menu-command`。
pub fn handle_menu_event<R: tauri::Runtime>(app: &tauri::AppHandle<R>, command_id: &str) {
    if let Some(preference) = resolve_theme_preference(command_id) {
        // 外观偏好广播到主窗口与所有独立悬浮窗口，保持外观一致。
        let _ = app.emit("sys:theme-preference", preference);
        let _ = app.emit(
            "sys:menu-command",
            serde_json::json!({ "commandId": command_id }),
        );
        return;
    }

    if !ALL_MANAGED_MENU_IDS.contains(&command_id) {
        return;
    }

    let payload = serde_json::json!({ "commandId": command_id });

    if is_float_window_command(command_id) {
        let focused = app
            .webview_windows()
            .into_values()
            .find(|win| win.is_focused().unwrap_or(false));
        if let Some(win) = focused {
            if command_id == MENU_EDIT_SELECT_ALL_ID {
                let _ = win.emit("sys:menu-select-all", ());
            } else {
                let _ = win.emit("sys:menu-command", payload);
            }
            return;
        }
    }

    if let Some(main_win) = app.get_webview_window("main") {
        if matches!(
            command_id,
            MENU_APP_SETTINGS_ID | MENU_HELP_SHORTCUTS_ID | MENU_VIEW_COMMAND_PALETTE_ID
        ) {
            let _ = main_win.set_focus();
        }
        if command_id == MENU_EDIT_SELECT_ALL_ID {
            let _ = main_win.emit("sys:menu-select-all", ());
        } else {
            let _ = main_win.emit("sys:menu-command", payload);
        }
    } else if command_id == MENU_EDIT_SELECT_ALL_ID {
        let _ = app.emit("sys:menu-select-all", ());
    } else {
        let _ = app.emit("sys:menu-command", payload);
    }
}

/// 构建并安装 macOS 零占位中文原生菜单栏，同时将受控菜单项注册到 `NativeMenuHub`。
#[cfg(target_os = "macos")]
pub fn install_macos_app_menu(app: &tauri::AppHandle) -> tauri::Result<()> {
    use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};

    let mut managed: HashMap<String, ManagedMenuItem> = HashMap::new();

    let app_settings = MenuItem::with_id(
        app,
        MENU_APP_SETTINGS_ID,
        "设置…",
        false,
        Some("CmdOrCtrl+,"),
    )?;
    managed.insert(
        MENU_APP_SETTINGS_ID.into(),
        ManagedMenuItem::Action(app_settings.clone()),
    );

    let app_name = app.package_info().name.clone();
    let app_submenu = Submenu::with_items(
        app,
        app_name,
        true,
        &[
            &PredefinedMenuItem::about(app, Some("关于 Binder"), None)?,
            &PredefinedMenuItem::separator(app)?,
            &app_settings,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::services(app, Some("服务"))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, Some("隐藏 Binder"))?,
            &PredefinedMenuItem::hide_others(app, Some("隐藏其他"))?,
            &PredefinedMenuItem::show_all(app, Some("显示全部"))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::quit(app, Some("退出 Binder"))?,
        ],
    )?;

    let doc_save = MenuItem::with_id(app, MENU_DOC_SAVE_ID, "保存", false, Some("CmdOrCtrl+S"))?;
    let doc_save_all = MenuItem::with_id(
        app,
        MENU_DOC_SAVE_ALL_ID,
        "全部保存",
        false,
        Some("CmdOrCtrl+Shift+S"),
    )?;
    let tab_close = MenuItem::with_id(
        app,
        MENU_TAB_CLOSE_ID,
        "关闭标签页",
        false,
        Some("CmdOrCtrl+W"),
    )?;
    let window_close = MenuItem::with_id(
        app,
        MENU_WINDOW_CLOSE_ID,
        "关闭窗口",
        true,
        Some("CmdOrCtrl+Shift+W"),
    )?;
    managed.insert(MENU_DOC_SAVE_ID.into(), ManagedMenuItem::Action(doc_save.clone()));
    managed.insert(
        MENU_DOC_SAVE_ALL_ID.into(),
        ManagedMenuItem::Action(doc_save_all.clone()),
    );
    managed.insert(MENU_TAB_CLOSE_ID.into(), ManagedMenuItem::Action(tab_close.clone()));
    managed.insert(
        MENU_WINDOW_CLOSE_ID.into(),
        ManagedMenuItem::Action(window_close.clone()),
    );

    let file_submenu = Submenu::with_items(
        app,
        "文件",
        true,
        &[
            &doc_save,
            &doc_save_all,
            &PredefinedMenuItem::separator(app)?,
            &tab_close,
            &window_close,
        ],
    )?;

    // P0-1：全部采用受控 MenuItem，避免 AppKit PredefinedMenuItem 抢占 Sheet/PPTX/HTML/TipTap 画布键位。
    let edit_undo = MenuItem::with_id(app, MENU_EDIT_UNDO_ID, "撤销", true, Some("CmdOrCtrl+Z"))?;
    let edit_redo = MenuItem::with_id(
        app,
        MENU_EDIT_REDO_ID,
        "重做",
        true,
        Some("CmdOrCtrl+Shift+Z"),
    )?;
    let edit_cut = MenuItem::with_id(app, MENU_EDIT_CUT_ID, "剪切", true, Some("CmdOrCtrl+X"))?;
    let edit_copy = MenuItem::with_id(app, MENU_EDIT_COPY_ID, "复制", true, Some("CmdOrCtrl+C"))?;
    let edit_paste = MenuItem::with_id(app, MENU_EDIT_PASTE_ID, "粘贴", true, Some("CmdOrCtrl+V"))?;
    let edit_select_all = MenuItem::with_id(
        app,
        MENU_EDIT_SELECT_ALL_ID,
        "全选",
        true,
        Some("CmdOrCtrl+A"),
    )?;
    managed.insert(MENU_EDIT_UNDO_ID.into(), ManagedMenuItem::Action(edit_undo.clone()));
    managed.insert(MENU_EDIT_REDO_ID.into(), ManagedMenuItem::Action(edit_redo.clone()));
    managed.insert(MENU_EDIT_CUT_ID.into(), ManagedMenuItem::Action(edit_cut.clone()));
    managed.insert(MENU_EDIT_COPY_ID.into(), ManagedMenuItem::Action(edit_copy.clone()));
    managed.insert(MENU_EDIT_PASTE_ID.into(), ManagedMenuItem::Action(edit_paste.clone()));
    managed.insert(
        MENU_EDIT_SELECT_ALL_ID.into(),
        ManagedMenuItem::Action(edit_select_all.clone()),
    );

    let edit_submenu = Submenu::with_items(
        app,
        "编辑",
        true,
        &[
            &edit_undo,
            &edit_redo,
            &PredefinedMenuItem::separator(app)?,
            &edit_cut,
            &edit_copy,
            &edit_paste,
            &PredefinedMenuItem::separator(app)?,
            &edit_select_all,
        ],
    )?;

    let command_palette = MenuItem::with_id(
        app,
        MENU_VIEW_COMMAND_PALETTE_ID,
        "命令面板…",
        true,
        Some("CmdOrCtrl+Shift+P"),
    )?;
    managed.insert(
        MENU_VIEW_COMMAND_PALETTE_ID.into(),
        ManagedMenuItem::Action(command_palette.clone()),
    );

    let toggle_sidebar = CheckMenuItem::with_id(
        app,
        MENU_VIEW_TOGGLE_SIDEBAR_ID,
        "显示侧栏",
        false,
        true,
        Some("CmdOrCtrl+Alt+B"),
    )?;
    let toggle_agent = CheckMenuItem::with_id(
        app,
        MENU_VIEW_TOGGLE_AGENT_ID,
        "显示 Agent 面板",
        false,
        true,
        Some("CmdOrCtrl+\\"),
    )?;
    let theme_system = CheckMenuItem::with_id(
        app,
        MENU_THEME_SYSTEM_ID,
        "跟随系统",
        true,
        true,
        None::<&str>,
    )?;
    let theme_light =
        CheckMenuItem::with_id(app, MENU_THEME_LIGHT_ID, "浅色", true, false, None::<&str>)?;
    let theme_dark =
        CheckMenuItem::with_id(app, MENU_THEME_DARK_ID, "深色", true, false, None::<&str>)?;

    managed.insert(
        MENU_VIEW_TOGGLE_SIDEBAR_ID.into(),
        ManagedMenuItem::Check(toggle_sidebar.clone()),
    );
    managed.insert(
        MENU_VIEW_TOGGLE_AGENT_ID.into(),
        ManagedMenuItem::Check(toggle_agent.clone()),
    );
    managed.insert(
        MENU_THEME_SYSTEM_ID.into(),
        ManagedMenuItem::Check(theme_system.clone()),
    );
    managed.insert(
        MENU_THEME_LIGHT_ID.into(),
        ManagedMenuItem::Check(theme_light.clone()),
    );
    managed.insert(
        MENU_THEME_DARK_ID.into(),
        ManagedMenuItem::Check(theme_dark.clone()),
    );

    let appearance_submenu = Submenu::with_items(
        app,
        "外观",
        true,
        &[&theme_system, &theme_light, &theme_dark],
    )?;

    let view_submenu = Submenu::with_items(
        app,
        "视图",
        true,
        &[
            &command_palette,
            &PredefinedMenuItem::separator(app)?,
            &toggle_sidebar,
            &toggle_agent,
            &PredefinedMenuItem::separator(app)?,
            &appearance_submenu,
        ],
    )?;

    let window_submenu = Submenu::with_items(
        app,
        "窗口",
        true,
        &[
            &PredefinedMenuItem::minimize(app, Some("最小化"))?,
            &PredefinedMenuItem::maximize(app, Some("缩放"))?,
        ],
    )?;

    let help_shortcuts = MenuItem::with_id(
        app,
        MENU_HELP_SHORTCUTS_ID,
        "快捷键速查",
        true,
        Some("CmdOrCtrl+/"),
    )?;
    managed.insert(
        MENU_HELP_SHORTCUTS_ID.into(),
        ManagedMenuItem::Action(help_shortcuts.clone()),
    );

    let help_submenu = Submenu::with_items(app, "帮助", true, &[&help_shortcuts])?;

    let menu = Menu::with_items(
        app,
        &[
            &app_submenu,
            &file_submenu,
            &edit_submenu,
            &view_submenu,
            &window_submenu,
            &help_submenu,
        ],
    )?;

    if let Some(hub) = app.try_state::<NativeMenuHub>() {
        hub.replace_items(managed);
    }
    app.set_menu(menu)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn managed_menu_ids_are_unique_and_non_empty() {
        let mut seen = HashSet::new();
        for id in ALL_MANAGED_MENU_IDS {
            assert!(!id.trim().is_empty(), "menu id must not be empty");
            assert!(seen.insert(*id), "duplicate menu id: {id}");
        }
    }

    #[test]
    fn float_window_whitelist_only_allows_edit_and_window_close() {
        for allowed in [
            MENU_EDIT_UNDO_ID,
            MENU_EDIT_REDO_ID,
            MENU_EDIT_CUT_ID,
            MENU_EDIT_COPY_ID,
            MENU_EDIT_PASTE_ID,
            MENU_EDIT_SELECT_ALL_ID,
            MENU_TAB_CLOSE_ID,
            MENU_WINDOW_CLOSE_ID,
        ] {
            assert!(is_float_window_command(allowed), "expected float-allowed: {allowed}");
        }
        for main_only in [
            MENU_APP_SETTINGS_ID,
            MENU_DOC_SAVE_ID,
            MENU_DOC_SAVE_ALL_ID,
            MENU_VIEW_COMMAND_PALETTE_ID,
            MENU_VIEW_TOGGLE_SIDEBAR_ID,
            MENU_VIEW_TOGGLE_AGENT_ID,
            MENU_HELP_SHORTCUTS_ID,
        ] {
            assert!(!is_float_window_command(main_only), "expected main-only: {main_only}");
        }
    }

    #[test]
    fn theme_preference_resolution_maps_three_modes() {
        assert_eq!(resolve_theme_preference(MENU_THEME_SYSTEM_ID), Some("system"));
        assert_eq!(resolve_theme_preference(MENU_THEME_LIGHT_ID), Some("light"));
        assert_eq!(resolve_theme_preference(MENU_THEME_DARK_ID), Some("dark"));
        assert_eq!(resolve_theme_preference(MENU_DOC_SAVE_ID), None);
    }

    #[test]
    fn parse_menu_sync_items_validates_payload() {
        let ok = parse_menu_sync_items(&serde_json::json!({
            "items": [
                { "id": "doc.save", "enabled": true },
                { "id": "view.theme.dark", "enabled": true, "checked": true }
            ]
        }))
        .expect("valid sync payload");
        assert_eq!(ok.len(), 2);
        assert_eq!(ok[0].id, "doc.save");
        assert_eq!(ok[0].enabled, Some(true));
        assert_eq!(ok[0].checked, None);
        assert_eq!(ok[1].checked, Some(true));

        let empty_id = parse_menu_sync_items(&serde_json::json!({
            "items": [{ "id": "   ", "enabled": false }]
        }));
        assert!(empty_id.is_err());

        let missing_items = parse_menu_sync_items(&serde_json::json!({}));
        assert!(missing_items.is_err());
    }
}
