---
文档编号：ED-X-R-04
文档状态：A
负责模块：ED
文档职责：记录 2026-11-13 在 BDocx 编辑器中发现的分页缝/页脚错位现象的**情况说明与测试现状基线**，供后续会话独立定位；本文不含原因判断、不含修复方案
上游约束：A-ED-M-T-01_编辑器技术设计.md（ED-EDIT、BR-ED-DATA-003 分页）、A-ED-I-P-01_编辑器接口协议.md
直接承接：后续会话的问题定位与修复；修复方案确定后另立任务，不直接改写本文
使用边界：本文只登记"观察到什么、在什么构建上观察到、得到哪些数据"。文中出现的任何数据关系均不构成结论
变更要求：现象、复现条件、基线数据发生变化时追加"基线更新"小节并注明时间与提交号；不在本文追加原因分析
治理成熟度：draft
---

# 分页缝页码错位情况说明

> 记录时间：2026-11-13 19:5x（America/Mexico_City）
> 记录时构建：`a59aa66`
> 记录时环境：macOS，`npm run tauri dev` 本地开发构建，WebView 控制台

---

## §1 现象（用户可见）

在 BDocx 编辑器中打开 `智能餐饮机器人/智能炒饭机器人解决方案商业计划书.draft.docx`（非只读预览，而是可编辑草稿）：

1. **页码出现在分页缝（两页之间的灰色装订缝）中央**。正常应位于页面底部页脚区域。
2. 该错位**随正文内容修改而变化**：编辑内容后，错位出现的位置会改变。
3. 目前只在**这一份文档**上观察到；工作区内其它 BDocx（01/02/03/04/06 等）未出现。
4. 把该草稿删除、从原始 `.docx` 重新创建草稿后，现象依旧。
5. 该 `.docx` 在**只读预览**（`prv-docx` 渲染链）中显示正常。

截图证据（用户提供，时间顺序）：

| 时间 | 内容 |
|---|---|
| 19:44:37 | 第 31 页区域：正文结束后出现分页缝，缝下方继续下一页正文 |
| 19:45:07 | 第 18 页区域：同上，缝左侧有一个浅色小块 |
| 19:45:23 | 第 15 页区域：同上 |
| 19:48:25 | **关键**：分页缝灰色带中央出现数字 `2`（第 2 页页码），缝下方接第 2 页正文 |

---

## §2 复现步骤

```
1. npm run tauri dev（确保 Rust 与前端均为 a59aa66）
2. 打开工作区 → 智能餐饮机器人 → 智能炒饭机器人解决方案商业计划书.draft.docx
3. 滚动到第 1 页与第 2 页交界处（或第 14/15、17/18、30/31 页交界处）
4. 观察分页缝中央是否出现页码数字
5. 修改正文任意一段文字，观察错位位置是否变化
```

---

## §3 测试得到的现状基线

### 3.1 装载诊断 `__bdocxProjectionLoad()`

```js
{ used: 1, fallback: 0, lastReason: null, blocks: 803, sections: 803 }
```

同一构建上，另一份 42 块的文档：

```js
{ used: 1, fallback: 0, lastReason: null, blocks: 42, sections: 42 }
```

### 3.2 版面诊断 `__bdocxLayout()`

同一份商业计划书，两次调用（均为打开后立即取值）：

```js
// 调用一
{ totalBlocks: 803, sections: [{ id: "section-0", startIndex: 0, endIndex: 802 }],
  blockCounts: { "section-0": 1204 }, missing: 0 }

// 调用二（会话恢复路径打开）
{ totalBlocks: 209, sections: [{ id: "section-0", startIndex: 0, endIndex: null }],
  blockCounts: { "section-0": 1444 }, missing: 45 }
```

### 3.3 分页计划诊断 `__bdocxPages()`

```json
{
  "enabled": true,
  "pages": 35,
  "breaks": [
    { "id": "pg-2",  "pos": 564,   "kind": "block", "fill": 18.18958333, "text": "智能炒饭功能要点（增强）传感融合：温度、锅壁红外、负载扭" },
    { "id": "pg-3",  "pos": 1495,  "kind": "block", "fill": 19.75208333, "text": "标准化缺失 → 预制菜+机器人实现如快餐连锁般稳定品质。" },
    { "id": "pg-4",  "pos": 2746,  "kind": "block", "fill": 7.18958333,  "text": "智能炒饭机器人解决方案商业计划书菲律宾市场三年发展规划目" },
    { "id": "pg-5",  "pos": 3788,  "kind": "block", "fill": 30.64270833, "text": "智能炒饭机器人解决方案商业计划书菲律宾市场三年发展规划目" },
    { "id": "pg-6",  "pos": 5014,  "kind": "block", "fill": 47.28333333, "text": "智能炒饭机器人解决方案商业计划书菲律宾市场三年发展规划目" },
    { "id": "pg-7",  "pos": 5947,  "kind": "block", "fill": 29.48645833, "text": "市场规模与增长（聚焦炒饭场景）菲律宾餐饮市场2023约1" },
    { "id": "pg-8",  "pos": 6755,  "kind": "block", "fill": 19.75208333, "text": "智能炒饭机器人解决方案商业计划书菲律宾市场三年发展规划目" },
    { "id": "pg-9",  "pos": 7603,  "kind": "block", "fill": 6.15833333,  "text": "食品进口与标签（FDA）注册与许可，双语标签（英语/他加" },
    { "id": "pg-10", "pos": 8832,  "kind": "block", "fill": 6.29895833,  "text": "智能炒饭机器人解决方案商业计划书菲律宾市场三年发展规划目" },
    { "id": "pg-11", "pos": 10270, "kind": "block", "fill": 36.40833333, "text": "智能炒饭机器人解决方案商业计划书菲律宾市场三年发展规划目" },
    { "id": "pg-12", "pos": 11901, "kind": "paragraph-line", "fill": 47.70520833, "text": "主要供应商：Square（美国） - 背景：支付+POS" },
    { "id": "pg-13", "pos": 13273, "kind": "paragraph-line", "fill": 7.54895833,  "text": "6.1 阶段划分与量化目标（36个月） - 第一阶段：试" }
  ],
  "lastFill": 428.29895833
}
```

观察记录（仅记录，不作解释）：

- `pages` 与状态栏显示的总页数一致（35）。
- `breaks` 位置单调递增。
- 每个断点携带的 `fill` 各不相同，取值区间约 6–48px。
- 末页 `lastFill` 约 428px。

### 3.4 A/B 记录（只切换内容装载来源）

在控制台执行 `localStorage.setItem("binder.bdocxProjectionLoadDisable", "1")` 后重载页面，再次打开同一文档：

- 现象仍存在（分页缝处仍有页码）。
- 该次装载走 HTML 路径（影子比较日志为 `runProjectionShadowCompare`），当时的差异条目为 20 条，首条为 `$.content[18].content[0](listItem).layoutSection: "section-0" ≠ null`。

注意事项：该开关只改变**内容装载来源**（结构化投影 / HTML），不改动分页渲染、页框叠加层、CSS 变量与工具栏代码。

### 3.5 纸张几何实测（同一文档，预览 vs 编辑）

两张截图均为 2× 屏、50% 缩放；测量方式：在纸张左边界内侧 4px 处逐行取色得到页上下边界，
白区横向扫描得到页宽。

| 视图 | 纸宽(设备px) | 纸高(设备px) | 宽高比 | 对应纸型 |
|---|---|---|---|---|
| 只读预览 | 816 | 1062 | 1.301 | Letter（816×1056，比值 1.294） |
| 编辑草稿 | 793 | 1127 | 1.421 | A4（794×1123，比值 1.414） |

该 docx **没有 `w:pgSz` / `w:pgMar`**（`sectPr` 仅含 `footnotePr` 与 `cols`），
两个渲染链各取不同缺省：预览按 Letter，编辑器按 A4（宽差 22px、高差约 71px/页）。
文档内 `w:spacing`/`w:lineRule`/`w:ind`/表格/`w:br` 均为 0 处；仅 148 个块带样式继承的段距。

### 3.6 其它基线记录

- 该文档在只读预览链（`prv-docx`）中分页显示正常；只读预览与编辑器为两条独立渲染链。
- 保存操作在本轮测试中未复现"卡死"；计时器 `__bdocxTiming()` 可用，曾记录到 `{load.content: 29, load.pagination: 69, load.total: 98}`。
- 时间线上，用户确认该现象**出现在本批改动之后**；本批改动见 §4。

---

## §4 本批相关改动（记录时提交清单）

| 提交 | 摘要 | 是否触及分页/装载 |
|---|---|---|
| `a44dc14` | BDocx 默认改用结构化投影装载，失败回退 HTML | 装载 |
| `7c5780e` | 投影携带 `layoutSection`；新增装载/保存计时 | 装载 + 属性 |
| `64c7f1b` | 导入封面按纯文本装载；比较器归一 rgb/行高 | 装载 |
| `17bcf4a` | 投影装载诊断增加分节计数 | 诊断 |
| `2b708b2` | 恢复会话时按版面元数据补齐分节归属（新增装载后一次性事务） | 装载后事务 |
| `37f6242` | 分节补全只处理带来源锚点的节点 | 装载后事务 |
| `09e7bed` / `a1a5d8f` / `a59aa66` | 诊断入口 `__bdocxLayout` / `__bdocxPages` 与断点文字 | 诊断 |

相关文件（本轮改动范围）：

```
src/components/ed/Editor.tsx
src/services/edProjection.ts
src/services/edProjectionShadow.ts
src/services/edLayoutSections.ts（新增）
src/services/edTiming.ts（新增）
src/services/edService.ts
src-tauri/src/doc/native_docx/projection.rs
src-tauri/src/doc/native_docx/read.rs
```

未改动：`src/components/ed/extensions/Pagination.ts`、`src/styles.css` 中的分页缝样式。

---

## §5 尚未验证的事项（开放）

以下均未验证，不构成任何倾向：

1. 回退到 `a44dc14` 之前的构建后该现象是否消失（需要在旧构建上复测）。
2. 该文档与其它文档在结构上的差异（体量、嵌套深度、分节、页码设置、缩放）尚未逐项比对。
3. 切换"页面"标签中的页码/页脚设置、改变缩放比例、关闭重开后现象是否变化。
4. 现象与文档内容长度/页数的关系（目前 35 页）。
5. `annotateLayoutSections` 在装载后派发的一次性事务对分页测量是否产生可观测影响（未做对照实验）。
6. 只读预览正常、编辑器异常这一差异的具体来源（两条渲染链独立）。

---

## §6 可用诊断与开关

```js
__bdocxProjectionLoad()   // {used, fallback, lastReason, blocks, sections}
__bdocxLayout()           // {totalBlocks, sections, blockCounts, missing}
__bdocxPages()            // {enabled, pages, breaks[], lastFill}
__bdocxTiming()           // {load.content, load.pagination, load.total, save.total}
__bdocxTimingReset()      // 计时清零

localStorage.bdocxProjectionLoadDisable = "1"   // 强制 HTML 装载（仅内容装载）
localStorage.bdocxProjectionShadow = "1"        // 影子比较开关
```

以上开关均只影响内容装载与比较，不影响分页渲染代码路径。

---

## §7 处置结论（2026-11-13）

人类决定：**记录为已知差异，暂定通过**，不阻塞结构化投影迁移的交付；后续单独处理。

记录要点：

1. 现象：页码显示在分页缝附近，随内容变化。
2. 已确认的客观差异：同一文档在预览链按 Letter、编辑链按 A4（因 docx 缺 `w:pgSz`）。
3. 未确认：页码落位与纸型差异之间是否存在因果关系；未取得 `__bdocxPages().frames` 数据。
4. 与结构化投影迁移的关系：迁移改动的是内容装载；纸型缺省差异与页码落位均未定位到迁移代码路径。

## 变更记录

| 日期 | 版本 | 变更内容 |
|---|---|---|
| 2026-11-13 19:5x | `a59aa66` | 首次记录 |
| 2026-11-24 | 归档修订 | 归入 DOCX 专题，统一变更记录格式。 |
