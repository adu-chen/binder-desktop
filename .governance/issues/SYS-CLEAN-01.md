# Issue Trace: SYS-CLEAN-01

## 1. 任务目标与范围
清零设置中心与欢迎页的占位控件、硬编码过时快捷键与冲突版本号（并收纳 ACCT-CLEAN-01 对账户页前瞻卡片的清理，确保 `SettingsModal.test.tsx` 与设置中心整体原子收敛）：
1. `SettingsPlaceholders.tsx`：移除 `PlaceholderSwitch`、纯占位视图（`AgentRulesSettingsView`、`EditorPrefsSettingsView`）、禁用假控件及废弃重复导出 `BillingSettingsView`；`ShortcutsSettingsView` 改为从 `CommandRegistry` 动态派生并支持搜索；版本号统一导出自 `package.json`（`APP_VERSION`）。
2. `SettingsModal.tsx`：下线纯占位页签 `agent` / `editor` 与「占位预览」徽标，全部 6 个页签均为真实接线，底部版本号统一复用 `APP_VERSION`。
3. `AccountSettingsView.tsx`（收纳 ACCT-CLEAN-01）：移除「团队与组织成员管理（后续版本）」说明卡片。
4. `Welcome.tsx`：移除「登录（AI 功能）」按钮的 `disabled`，接入 `SettingsModal(initialTab="account")` 并同步 `acctStore` 登录态。
5. `SettingsModal.test.tsx`：保留 ACCT-CLEAN-01 断言并补充动态快捷键、版本号一致与零占位断言（既有 `it()` 用例数不变）。

## 2. 涉及模块与静态规则
- BR-SYS-DATA-016
- BR-SYS-STATE-011
- BR-SYS-DATA-012

## 3. 允许修改与禁止触碰边界
见下方 Scope Lock。

## 4. 验证计划
- `npx tsc --noEmit`
- `npx vitest run src/components/settings/SettingsModal.test.tsx src/components/settings/SettingsPlaceholders.test.tsx src/components/shell/ShellComponents.test.tsx`
- `grep -rnE '占位预览|规划中|PlaceholderSwitch|v0\.2\.0|后续版本' src/components/settings/ src/shell/ --exclude='*.test.*'`（0 命中）
- `npm run test:governance`
- `npm run governance:audit`

## Scope Lock

- 允许修改：见 `.governance/scopes/SYS-CLEAN-01.json`。
- 禁止修改：`src/components/ws/**`、`src/components/ed/**`、`src/components/ag/**`、`src/components/de/**`、`src/components/prv/**`、`src-tauri/**`、`scripts/test_governance.test.mjs`。
