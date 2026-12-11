# E2E 调查用例（非 runner）

本目录存放**已知会失败**或尚未满足正式门禁的业务链诊断。它们用于：

1. 在真实 `.app` 中稳定复现视觉/交互/数据问题；
2. 为产品修复提供截图、计算样式、几何、按键序列证据；
3. 修复后提升为 `specs/*.e2e.mjs` 正式回归。

**不得**把本目录加入 `run_e2e.mjs`/CI 后再用 expected failure 掩盖问题。诊断返回非 0 是预期，
直到对应 FINDING 修复并通过 `VALIDATION_MATRIX.md` 的 oracle。

运行：

```bash
BINDER_E2E_APP_BIN=/tmp/binder-e2e-stable/Binder.app \
  node tests/e2e/investigations/xlsx-cell-edit-contrast.mjs
```
