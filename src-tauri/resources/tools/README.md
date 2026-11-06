# Binder 包内转换工具

此目录是 DOC 转换运行时的唯一工具来源。`manifest.json` 锁定每个二进制的版本、架构、哈希、来源与许可；
`npm run verify:bundled-tools` 在前端构建和 Tauri 打包前校验它们。

- Pandoc 3.10 arm64：从 Pandoc 官方 GitHub Release 获取；使用
  `PANDOC_ARCHIVE=/absolute/path/pandoc-3.10-arm64-macOS.zip bash scripts/prepare_bundled_tools.sh` 准备。
- Font Plan：跨平台字体映射与通用回退清单，供字体身份取证与规范化。

项目已全面转向前端原生渲染器（DOCX / PPTX）与 Rust `calamine`（XLSX / XLS / CSV / TSV），彻底剥离 LibreOffice 依赖。
二进制不纳入 Git 普通对象；发布/CI 必须先准备受 manifest 校验的资产，再执行构建。
