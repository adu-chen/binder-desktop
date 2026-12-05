# Binder 门户（`site/`）

Binder 的静态门户与分发面。M0 建立治理登记与视觉契约；M1 接首屏；M2 接状态轨与局部修改；M3 收口顶栏/刻度/发布/CSP；M4 上线总检。

## 当前阶段

| 阶段 | 内容 | 状态 |
|---|---|---|
| M0 | WEB 模块登记、`site/` 骨架、28-token 快照、token/对比度自检、1440/390 基础版面 | 完成 |
| M1 | 首屏：三条预置提案、接受/拒绝/保存状态机、键盘与 aria；移动端裁剪 | 完成 |
| M2 | 第二幕状态轨/收据/8 态、第三幕选区与 ⌘K 弹窗 | 完成 |
| M3 | 顶栏反色/5 刻度、截图槽位、release 增强、CSP | 完成 |
| M4 | 域名、OG、真实 DMG、真实截图、跨浏览器实机验收 | 待命挂起（等 0.1.0 出包） |

> 当前状态：**M4 待命挂起**。真实 DMG、构建截图与正式域名未就位前不填 `release.json`、不放截图、不删 `noindex`。触发后按 [M4 上线替换清单](M4-RELEASE-CHECKLIST.md) 执行。

页面当前带 `<meta name="robots" content="noindex">` 与 `html[data-stage="m3"]`，上线前由 M4 移除。

## 命令

```bash
npm run site:dev      # http://127.0.0.1:4173
npm run site:check    # 28 个 token 同源 + 字体 sha256 + 6 组对比度
npm run site:build    # check → tsc -p site/tsconfig.json → vite build
npm run site:test     # WEB 契约测试（Vitest + site/vite.config.ts）
npm run site:preview  # 预览 site/dist
```

## 视觉契约

- **唯一权威源**：`src/styles.css` 的 `:root` 浅色主题。
- `site/src/styles/tokens.css` 只复制 28 个共享 token；任何值变化都必须两边同步，否则 `site:check` 失败。
- 门户不引入第三方字体、图标库、分析脚本或 Cookie。
- 门户不加阴影、渐变、3D 翻转；动效只做状态，不做入场。
- 首屏接受进度固定 240ms；接受只进入“已接受 · 待保存”，保存才写时间轴；未保存提案可先下一条，队列保留“待保存”。
- 首屏初始 CLS = 0：静态卡预留 42px 动作行，JS 只替换同高按钮；字体使用 `font-display: optional` 避免 swap 位移。
- 第二幕：接受 240ms 后只到“已接受 · 待保存”，收据明确写“磁盘上仍是旧内容”；保存才推进 SAVED 与时间轴 +1。冲突路径转金、接受禁用、收据写“目标块已在提案后变化”，可重新生成。8 态标本随进度高亮；SAVED 在 8 态里归 ACCEPTED，并把注记改为“已写入”。
- 第三幕：桌面在页边弹窗、≤1024 贴选区下方；非纠错 400ms 出预览与 Apply，纠错只出“未发现”消息；Apply 后显示“已替换选区 · 0 条待裁决 · 未产生 DiffCard”并可重置。390 下 03 标题用 24px 自然收成单行。
- 顶栏：封底 top ≤ 40 时转墨、> 48 恢复纸色（8px 迟滞），只改颜色不改布局；`prefers-reduced-motion` 下过渡 0.01ms。左侧 5 个刻度以 96px 阅读线高亮当前幕，当前锈红；≤1120 隐藏。
- 第四幕：截图槽位 `[data-build-shot]` 默认 `hidden`，不渲染空框/假图；填图时移除 hidden 并补 alt/figcaption。
- 第五幕：`release-model` 是唯一格式化源；`release.ts` 运行时读 `release.json`，构建期同一模型注入静态 CTA/清单，保证无 JS 也可用。只有 `url + size>0 + 64 位 sha + notarized 非 null` 才激活直链；`notarized:false` 仍可下载但明示未公证。
- CSP：`_headers` 使用 `style-src 'self'`，无内联 `<style>`；无 JS 样式走 `noscript.css` 外链。
- 无 JS：六段全文、待裁决卡、状态轨、对照表、发布清单与禁用 CTA 完整可读；390 裁剪由 `noscript.css` 还原全文；两座演示岛显示启用提示。
- 亮锈红 `--rust` 只用于纸面、大字号或描边；页面底色上的小字用 `--rust-2`。
- `ink-4` 不用于正文与 11px 标签；标签用 `ink-3`。

## 目录

```
site/
  index.html                 # 五幕静态骨架
  vite.config.ts             # root=site，端口 4173；release/noscript 构建注入
  M4-RELEASE-CHECKLIST.md    # 出包后 5 分钟替换清单（待命挂起）
  tsconfig.json              # 检查 src / tests / 构建配置
  src/main.ts                # 首屏岛入口
  src/islands/state.ts       # 纯状态机 + 键盘映射
  src/islands/hero.ts        # DOM 渲染 / 240ms / 队列 / aria
  src/content/proposals.ts   # 《合页》全文 + 3 条预置提案
  src/content/inline-demo.ts # 示范句 + 4 条局部修改结果
  src/islands/ledger.ts      # 第二幕状态轨 / 收据 / 8 态
  src/islands/ledger-state.ts
  src/islands/inline.ts      # 第三幕选区 / 弹窗 / Apply
  src/islands/inline-state.ts
  src/chrome.ts              # 顶栏反色 + 5 刻度
  src/release.ts             # 运行时 release.json 增强
  src/release-model.ts       # 发布字段纯格式化（构建/运行时共用）
  src/styles/tokens.css      # 28-token 快照
  src/styles/site.css        # 版面、响应式、首屏交互态
  src/assets/fonts/          # 3 个 woff2（与 public/fonts sha256 一致）
  tools/check-tokens.mjs     # token / 字体同源
  tools/check-contrast.mjs   # 对比度
  tests/site-contract.test.ts
  tests/hero-state.test.ts    # 首屏状态机 / 键盘 / 内容完整性
  tests/ledger-state.test.ts  # 状态轨 / 冲突 / 240ms
  tests/inline-state.test.ts  # 局部修改 / 纠错 / 400ms
  tests/release-model.test.ts # 发布空值/已发布/未公证/URL/sha
  public/release.json        # 真实构建字段；空值不伪造
  public/_headers            # CSP / 缓存响应头（Cloudflare Pages 兼容）
  public/noscript.css        # 无 JS 外链样式（CSP 不用 unsafe-inline）
  public/favicon.svg
```

## 治理

- `WEB` 为低风险分发面模块；`source_globs: ["site/**"]`，`test_globs: ["site/tests/**/*.test.ts"]`，5 个测试文件预算。
- APC §4.1 已登记；`WEB` 不进入 `src/` 运行时 @GOV 扫描。
- 变更后运行：

```bash
npm run test:plan -- --files <changed_files>
npm run test:related -- --files <changed_files>
npm run governance:audit
```

## 发布清单

`site/public/release.json` 只允许真实值，是构建期注入与运行时增强的唯一源：

- `url` 为空时，页面必须显示“预览版尚未发布”，不得放死链。
- 只有 `url` + `size > 0` + 64 位 `sha256` + `notarized` 非 null 才视为已发布；否则清单显示 `—`。
- `notarized:false` 仍可下载，但必须显示“未公证；首次打开需右键 → 打开”。
- 构建期 `vite transformIndexHtml` 与运行时 `release.ts` 共用 `release-model.ts`；无 JS 的静态页也拿到同一结果。
- `url` 只接受 `https://`、`/`、`./`；拒绝 `http://`、`//`、`javascript:`。
- `notarized` 为 `false` 时，必须在发布说明写清 Gatekeeper 处理方式，不用灰色手段。
- 真实字段、真实截图、`noindex` 移除与 `base`/域名切换的精确位置见 [M4 上线替换清单](M4-RELEASE-CHECKLIST.md)。
