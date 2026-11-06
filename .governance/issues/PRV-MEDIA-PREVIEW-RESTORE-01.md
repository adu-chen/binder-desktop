# Issue Trace：PRV-MEDIA-PREVIEW-RESTORE-01（修复图片与音视频只读预览加载分流）

## 目标

修复切除 LibreOffice 提交（`f4e246d`）中因加载器三元表达式重构导致的逻辑反转缺陷，恢复图片（`.png`, `.jpg`, `.webp`, `.svg` 等 9 种格式）、音频（`.mp3`, `.wav`, `.flac` 等 6 种格式）与视频（`.mp4`, `.mov`, `.webm` 等 5 种格式）的前端只读预览，并补充 `PrvPanel` 组件级分流装配测试，确保回归闭环：

1. **PrvPanel 加载分流修复**：
   - 修正 `src/components/prv/PrvPanel.tsx` 中的加载器选择逻辑：图片、音频、视频必须调用 `mediaSrc(path)`（底层经 `prv.media_src` 授权并通过 asset 协议流式直出）；PDF 文件调用 `previewDoc(path)`（底层经 `prv.preview` 守界并授权）。
   - 移除已无用处的历史辅助函数 `isNativePdf`。
2. **测试与回归防护**：
   - 在 `src/components/prv/PrvToolbar.test.tsx` 中增加 `PrvPanel` 对应图片（`img.prv-image`）、视频（`video.prv-media`）、音频（`audio.prv-audio`）、PDF（`iframe.prv-frame`）及旧格式提示态的完整组件级断言，封死回归漏洞。

## 1. 用户可见症状

在文件树点击 `.png`、`.jpg`、`.mp4`、`.mp3` 等图片或音视频文件时，预览面板未能正常呈现图片或音视频播放器，而是报错 `预览失败：[PRV_UNSUPPORTED] 不支持内置转换预览的格式: png`。

## 2. 入口点

- `src/components/prv/PrvPanel.tsx`：`useEffect` 数据加载器选择逻辑（第 141–155 行）。
- `src/components/prv/PrvToolbar.test.tsx`：组件集成测试装配点。

## 3. 相关规则

- `BR-PRV-DATA-001`（预览只读硬边界）。
- `BR-PRV-DATA-002`（预览管线归属编排，音视频系统解码、图片 asset 协议直出、失败态明确回报）。

## 4. 相关链路

- `PRV-VIEW`（多格式只读预览链路）。

## 5. 生产者块

- `BR-PRV-DATA-002-IO-PRV-PRV-VIEW-001`（`src-tauri/src/prv/mod.rs` `render_preview`）
- `route_media_src`（`src-tauri/src/prv/routes.rs`）

## 6. 消费者块

- `BR-PRV-DATA-001-GUARD-PRV-PRV-VIEW-003`（`src/components/prv/PrvPanel.tsx`）

## 7. 路径上的空规则块

无新增空规则块。

## 8. boundary 假设

- `PrvPanel`：`in=previewablePath | out=readOnlyRender(image/video/audio via mediaSrc asset stream, pdf via previewDoc, legacy doc/ppt via unsupported prompt)`。

## 9. 运行时假设

- `route_media_src` 在 Rust 后端将媒体文件（图片、音视频）加入 Tauri asset protocol scope 并返回绝对路径，前端通过 `convertFileSrc` 转换为 `asset://` URL 流式读取。
- 原生 `.pdf` 由 `previewDoc` 经 `route_preview` 校验扩展名并授权，交由 `<iframe>` 原生 PDF 插件渲染。

## 10. 疑似不变量破坏

无。修复完全符合 `A-PRV-I-P-01` §2 关于 `prv.preview`（PDF 预览）与 `prv.media_src`（音视频及图片二进制流）的分工定义。

## 11. 验证计划

1. `npx tsc --noEmit`：类型检查零错误。
2. `vitest run src/components/prv/PrvToolbar.test.tsx`：包含新增的 5 项 `PrvPanel` 分流装配测试全部通过。
3. `npm test`：前端全量回归测试通过。
4. `npm run test:governance` + `npm run governance:audit`：全套治理审计零红项通过。

## 12. 实施与验证证据（Runtime Report）

### 12.1 变更实施要点

1. **PrvPanel 加载分流修复**：
   - 更新 `src/components/prv/PrvPanel.tsx`：将原 `const loader = isNativePdf(path) ? mediaSrc(path) : previewDoc(path);` 修正为：
     ```ts
     const loader = (mode === "image" || mode === "video" || mode === "audio")
       ? mediaSrc(path)
       : previewDoc(path);
     ```
   - 彻底移除 `isNativePdf` 冗余代码。
2. **补齐自动化测试**：
   - 在 `src/components/prv/PrvToolbar.test.tsx` 增加 `PrvPanel · 图片、音视频与文档预览分流（PRV-VIEW）` 测试组（5 个独立断言），覆盖图片、视频、音频、PDF、旧格式的 IPC 调用与 DOM 挂载。

### 12.2 验证结果记录

1. `npx tsc --noEmit` → `passed`（0 errors）。
2. `vitest run src/components/prv/PrvToolbar.test.tsx` → `17/17 passed`（100% 通过）。
3. `npm test` → `27 test files, 694/694 passed`（100% 通过）。
4. `npm run test:governance` → `29/29 passed`。
5. `npm run governance:audit` → `status: passed`（findings: [], warnings: []）。

## 状态

confirmation: YES（2026-11-06 人类明确指示：“按方案修复”）
current_state: READY
