# XLSX W1b · macOS WKWebView 网格试验

文档状态：A。G4 试验执行，产品负责人已确认 W1b 范围。以 W1a 提交 d758357 建立独立工作树 codex/xlsx-w1b。上游 内化 OOXML 引擎 参考提交 004b8224。需求为 REQ-ED-029，验收对齐 G1 A3 和开发计划 W1。

1. **用户可见场景**。用户在报价单网格中用中文输入法确认单元格，在另一块区域粘贴矩形，滚动离开再回来，撤销并核对内容。四个动作均须在实际 WKWebView 的网格表面取证。
2. **入口**。单独的 xlsx-grid-probe.html 加载 src/components/ed/XlsxGridProbe.tsx，建立内存工作簿。现有 Binder 文件树和 PRV 继续执行原有打开路径。
3. **规则**。BR-ED-DATA-011 约束一次手工事务只记账一次、滚动不改变内容版本。BR-PRV-DATA-001 保护原件。试验不创建文件编辑会话，生产规则的完整承接在 W3 验证。
4. **链路**。以 ED-EDIT 的输入至提交这一段为观测对象。试验页无 AG-TOOL、DE-DIFF 或 WS-SAVE 调用。
5. **生产者**。拟议的测试页把候选引擎的真实网格事件与变更后值作为观测数据。当前无 XLSX 网格生产者。上游 App.tsx 的 UniverSheetsCorePreset 及 CommandExecuted 使用作为接线依据。
6. **消费者**。试验读回同一工作簿的原始格值、选区及事件顺序。现有 Editor.tsx 的 BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-001 承担已打开 LogicalState 的预览，与此试验页相互独立。
7. **空规则块**。试验路径无现有空规则块。试验代码不得标注为 BR-ED-DATA-011 的完整生产实现。
8. **boundary 假设**。每次运行创建独立空白工作簿，使用固定尺寸与示例值，可重复开始；不读生产 workspace 或真实用户表格。查看或切换视口前后需核对值。
9. **运行时假设**。落实 Binder 的 React 18.3.1；内化 OOXML 引擎 锁定的 core/preset 0.25.1 接受 React 18。实际装载、依赖闭包、WebKit 的输入法和剪贴板权限仍需运行验证。单独页只用于试验，开发和打包使用的 CSP 差异要单列。
10. **不变量风险**。中文预编辑多次触发内容提交；带制表符/换行的剪贴板被当成单格文本；滚动导致丢值或额外修改；撤销只恢复矩形中的一个格。以实际事件和逐格读回判定，不用 setValues 代替粘贴，不以模拟 composition 事件当作真实输入法。
11. **验证计划**。记录 macOS/WebKit 版本、锁定依赖与构建体积。在可编辑表面完成中文组合输入，记录确认前后值；粘贴含制表符、换行的 2×2 示例，一次撤销恢复四格原值，再重做；滚动跨越初始视口并返回，核对视口及数据。分别报告真实用户事件、程序化 API 检查及未测项。按真实 changed_files 跑 test:plan、test:related、governance:audit；同步矩阵并核对 G1/G2、ADUS。本次不新增 rules:[] 分类。

## 独立范围

允许路径提案为 xlsx-grid-probe.html、src/components/ed/XlsxGridProbe.tsx、package.json、package-lock.json、本 Issue Trace、docs/01_modules/ED/xlsx/A-VAL-X-V-07_XLSX功能实现矩阵.md。临时运行日志与 macOS 验证辅助文件放工作树外。依赖安装到 W1b 独立工作树；W1a 的 node_modules 是指向主仓库的符号链接，不能沿用作安装目标。主工作树锁文件、生产编辑入口和 DOCX 活动 Scope 均不属本包。

## 预检记录

在本机 macOS 27.2（26B123）查到 Swift 工具链；内化 OOXML 引擎 中 core 与 preset 均声明 Apache-2.0，core preset 的 peer 范围覆盖 Binder 的 React/React DOM 18.3.1 和 RxJS 7。这里只证明清单匹配。候选网格及 WKWebView 交互的执行结果需另行登记。

本轮对齐自检：REQ-ED-029 → BR-ED-DATA-011 在 ADUS 已登记；G1 A3、G2 ED 会话语义、矩阵 08–10/20 与本试验对应。矩阵 18 个本地链接均可解析。对执行记录及矩阵运行 test:plan 通过，test:related 所选 3 个前端文件共 128 项通过；随后全仓治理审计未通过，仍有生产文件标注、5 个 XLSX 规则缺少生产承接及测试覆盖问题。无静态定义变化。以上是开发前检查，网格交互尚未实测。

## WKWebView 实测记录 · 2026-11-23

在 macOS 27.2（26B123）、WebKit 22625.2.8.11.9 上，由 AppKit 原生窗口通过回环 HTTP 加载独立 Vite 构建。页面声明与 Binder 当前配置相同的 CSP。Univer core/preset 0.25.1、RxJS 7.8.2 作为试验开发依赖固定版本。试验簿为 2000 行 × 32 列的稀疏内存工作表，可见画布为 1100 × 614 CSS 像素。

| 操作 | 网格回读与证据 |
|---|---|
| A1 中文组合输入 | 宿主调用 NSTextInputClient 设置标记文本，再提交“报价”并按 Return。WebKit 发出可信的 compositionstart/update/end。预编辑时 A1 为空，确认后 A1 为“报价”，累计一次 set-range-values。真人输入法候选选择、翻页和取消仍待验。 |
| 在 B2 粘贴两行 TSV | 选择 B2 后向 WKWebView 发送原生 paste:，读取系统剪贴板。出现可信 paste 事件，选区变为 B2:C3，四格依次为甲、乙、丙、丁。整块仅新增一次 set-range-values。单独向此最小宿主投递 Cmd+V 键未触发粘贴，正式桌面菜单与快捷键路由需在 Tauri 中联验。 |
| 撤销与重做 | Cmd+Z 一次恢复原一、原二、原三、原四，A1 仍为“报价”。按此版本 Univer 的 Cmd+Y 后，四格恢复甲、乙、丙、丁。各新增一次值变更。待接入共享会话后复验手工操作与已接受代理操作的顺序。 |
| 离开视口再返回 | 原生滚轮引发可信 wheel 事件，首个可见行的零基索引从 0 到 80 再回到 0。A1:C3 与选区保持一致，值变更累计数全程为 4。 |

**复验入口。** 在独立工作树根目录构建并提供试验页面：

```sh
npm ci
node --input-type=module -e "import {build} from 'vite'; await build({base:'./',build:{outDir:'/tmp/binder-w1b-replay',rollupOptions:{input:'xlsx-grid-probe.html'}}})"
python3 -m http.server 1432 --bind 127.0.0.1 --directory /tmp/binder-w1b-replay
```

在 WKWebView 加载 http://127.0.0.1:1432/xlsx-grid-probe.html，按上表顺序操作，在开发者控制台读取 window.xlsxGridSnapshot() 的 values、active、viewport、events。原生宿主和此次原始快照临时保存在 /private/tmp/binder-w1b-host，下次运行从初始格值开始。原生事件由测试宿主驱动。

**产物与接入判断。** 独立构建 assets 合计 10,598,526 字节，含按需块；入口 JS 5,934,919 字节，入口 CSS 84,192 字节。这个样本支持继续评估按需加载网格。W3 应在 ED 适配层把一次内容提交映射到一次会话事务，视口事件只更新视图。引擎原生命令历史与 Diff Edit 接受后的共享撤销仍需设计联验。冷启动、峰值内存、大表持续输入延迟、真实 XLSX 载入和最终 Tauri 安装包增量待测。

**Task Runtime Report。** CODE_CHANGE，范围为上述六个文件。test:plan 按六项实际路径通过，选择 CORE、ED 及其消费者。test:related 前端 826/828，治理测试在 Agent 需求数（实际 17，预期 18）和ED 前端用例计数（实际 341，预期 345）处失败，选择器在此前端步骤停止。独立 tsc --noEmit 和 Binder 默认生产构建均通过。默认产物没有独立试验页。governance:audit 有四项失败，涉及生产文件标注、活动规则代码承接、@GOV 引用及规则测试覆盖。隔离树基于 W1a，并带入当前设计文档，索引与代码的基线差异仍需对账。状态为 BLOCKED，未进入 READY。保留失败断言和审计门禁。

**对齐自检与 unresolved_items。** 矩阵第 08–10、20 项登记本次试验证据；产品的新建、只读原件、显式副本、共享会话和 Diff Edit 裁决仍按 G1/G2。试验页只有内存工作簿，不能据此登记生产规则覆盖。待解决项为实际 Tauri 菜单/输入法、真实数据规模性能、共享事务与治理基线。

**独立 Rust 回归。** 本机允许回环测试服务后，库测试 619 项通过、1 项失败；失败项为 ag::prompt_runtime::tests::m3_craft_mindset_injects_per_format_and_skips_heavy_craft_for_micro_edit，W1a 的全量日志中已有同一失败。审计报告列出 9 个待标注的生产文件，4 条缺少生产代码承接的规则（BR-DE-DATA-004、BR-DOC-DATA-004、BR-ED-DATA-011、BR-WS-DATA-004），其中 DE、ED、WS 三条还缺测试覆盖。SC-04 仍生效。
