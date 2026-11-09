# 竞品调研数据包：本地优先 · AI 协同写作 · 桌面客户端

**调研基准日**：2026-11-07（UTC 约 10:50–11:10，价格与页面均以此时间抓取为准）
**调研对象**：面向个人专业写作者、AI 协同写作、本地优先、桌面客户端的细分赛道
**口径说明**：
- 所有价格均为抓取页面所示；未注明"年付/月付"的，以页面默认展示为准，并尽量标注。
- **未确认** = 该信息在公开可访问页面/报道中未找到直接证据，或仅见于单一不可靠来源，不做推断填充。
- 第三方估算（如 Obsidian 营收、Notion 用户数）单独标注，不与官方数据混用。

---

## 0. 关键结论（TL;DR）

1. **赛道存在结构性空位**：办公套件（Word / Google Docs / WPS / 飞书 / 腾讯文档）已经把 AI 塞进文档内，但产品语言是"框选 + 就地改写"；本地优先工具（Obsidian / iA Writer / Typora / Scrivener）有文件权属但没有强 AI；纯 AI 编辑器（Lex）已停止拉新。**"AI 改稿 + diff 裁决 + 本地多文件文档项目"三者同时成立的产品，在本次调研中未发现直接对手。**
2. **"改一处动全篇"已被公开命名为痛点**：腾讯 WorkBuddy × 腾讯文档在 2026-11 的"人机双写"把"精准框选修改、不动其他区域"作为核心卖点，说明**改动范围控制**已从极客需求变成大众诉求；但腾讯的解法是"缩小选区"，不是"先提案、再逐条裁决"。
3. **信任缺口是最大变量**：Medium 委托 Harris Poll 的 2026-08 调研（n=1,175 美国写作者）显示，71% 用 AI，但 **60% 连自己用 AI 产出的文字都不信任**，69% 不信任别人用 AI 写的。这直接支持"AI 只提案、人来裁决"的产品伦理。
4. **价格锚点清晰**：专业写作工具一次性 $15–60（Typora $14.99、iA Writer $49.99、Scrivener $59.99）或 $40/年（Ulysses $39.99）；AI 写作订阅 $8–25/月（Sudowrite $10 起、Lex $12/月、NovelCrafter $8 起）；办公 AI $18–32/座/月（Microsoft 365 Copilot）。**独立工具的价格天花板约 $20/月。**
5. **市场规模不大但增速稳定**：AI 创意写作助手市场 2025 年 $22 亿 → 2026 年 $26.7 亿（+21.4%），2030 年 $57.4 亿（CAGR 21.1%）。这是"能力溢价"市场，不是平台级市场，适合小而美的专业工具。
6. **资本事件在重塑上游**：SpaceX | xAI 以 **$600 亿股票**收购 Cursor（2026-08 交割），OpenAI 于 2026-08-29 宣布 2026-11-12 起切断 Cursor 的模型直连；Grammarly 收购 Superhuman 后整体更名 Superhuman。**上游模型/编辑器正在垂直整合，独立写作工具的"模型中立"反而是卖点。**
7. **桌面技术栈**：Tauri 的 npm 周下载约 130 万（`@tauri-apps/api`）、GitHub 星 112.6k，Electron 仍为 123.8k；Tauri 安装包 3–15MB、空闲内存 20–100MB，显著优于 Electron 的 50–150MB / 100–300MB。macOS 单平台首发用 Tauri 在体积与权限面是合理选择，代价是 WKWebView 的 DOCX 渲染一致性需逐版本回归。

---

## 1. 总览对比表

> "AI 改文件"列：直接 = AI 可直接写入文档内容；提案 = 需人确认后写入；无 = 无生成式编辑。
> "diff"列：产品是否提供可视化差异对比/逐条接受拒绝。

| # | 对象 | 一句话定位 | 本地存储 | AI 改文件 | diff 审阅 | Office/DOCX | 价格（2026-11，USD 除注明） | 与本项目核心差异 |
|---|------|-----------|---------|----------|----------|-------------|------------------------------|------------------|
| 1 | Notion / Notion AI | 一体化工作区 + AI Agent | 否（云） | 直接（块级/页面级） | 无（有版本历史） | 导入导出，非原生 | Free $0；Plus $10/座/月（年付）；Business $20/座/月（含 AI 额度） | 云优先、无文件权属、无逐条裁决 |
| 2 | Obsidian | 本地 Markdown 知识库 | **是**（本地 md） | 本体无；插件可 | 无（文件恢复/版本） | 靠 Pandoc 类插件 | 本体免费；Sync $4/用户/月；Publish $8/站点/月；Commercial $50/用户/年 | 有本地无 AI 原语；无 DOCX 原生 |
| 3 | Craft | Apple 系块编辑器 + AI | 部分（离线编辑，云同步） | 直接（块级改写） | 无 | 可导出 .docx | Free；Plus $6.4/月；Family $12/月；Team $5/用户/月 | 云同步、无 diff、无多文件项目语义 |
| 4 | Ulysses | 长文写作 + iCloud 同步 | 本地 + iCloud | 无 | 无 | 导出 .docx | $39.99/年 或 $5.99/月 | 无 AI 编辑、无 diff、单文档导向 |
| 5 | Scrivener | 长篇结构写作（Binder/Corkboard） | **是**（项目包） | 无 | 无 | Compile 导出 .docx/.epub/.pdf | $59.99/平台 一次性；iOS $23.99；教育 $50.99 | 有结构无 AI；项目包非通用文件 |
| 6 | iA Writer | 极简 Markdown + 作者身份溯源 | **是**（本地文件） | 无生成式；有 Authorship 溯源 | 无 | 导出 Word/PDF | Mac $49.99；Windows $29.99；iOS $49.99（一次性） | 最接近"作者主权"，但无 AI 改稿与 diff |
| 7 | Typora | 所见即所得 Markdown | **是**（本地 md） | 无 | 无 | 导入/导出 .docx | $14.99 一次性（3 台设备） | 纯编辑器，无 AI、无项目/裁决 |
| 8 | Lex | 协作式 AI 写作编辑器 | 否（云） | 直接（建议式改写） | 无（Track Changes 标注 coming soon） | 未确认 | Pro $12/月（年付）/$18（月付）；Team $5–8/用户/月 | **已停止新用户注册**；无本地文件 |
| 9 | Sudowrite | 小说/剧本 AI 创作 | 否（云） | 直接生成/改写 | 无 | 无 | $10/$22/$44 每月（credits 225K/450K/1M） | 生成导向、云、无文件与裁决 |
| 10 | NovelCrafter | 小说工作台 + BYOK | 否（云） | 直接生成（场景/节拍） | 有 Review 功能，非 diff | 未确认 | $4/$8/$14/$20 每月（年付约 8.3 折） | 云、自带 Key、无本地文件 |
| 11 | Jasper | 营销内容 AI 平台 | 否（云） | 直接生成 | 无 | 无 | Pro $59/座/月（年付）/$69（月付）；Business 定制 | 营销而非个人写作；无文档项目 |
| 12 | Copy.ai | GTM 工作流 AI | 否（云） | 工作流生成 | 无 | 无 | Growth $1,000/月（年付 $12,000）起 | 企业 GTM，非写作工具 |
| 13 | Word + Copilot | 办公文档标准 + AI | 是（.docx 本地/OneDrive） | 直接（草稿/改写） | Word 原生修订可承担 | **原生** | M365 Business Standard w/ Copilot $23.50/座/月；Premium $32；Copilot 加购 $18（促销，原 $21） | 有 DOCX 无"提案裁决"抽象；云账号绑定 |
| 14 | Google Docs + Gemini | 在线文档 + Gemini | 否（云） | 直接（建议模式可近似审阅） | 建议编辑（suggesting） | 导出 .docx | Google AI Pro $19.99/月（年付 $199.99）；Ultra $99.99/月 | 云优先；无本地多文件项目 |
| 15 | WPS AI | 国产办公套件 + AI 会员 | 是（本地文件） | 直接（文档内） | 无专门 diff | **原生** | AI 会员 ¥248/年；大会员 ¥348/年 | 有 DOCX 与本地，但 AI 与会员体系捆绑、无裁决层 |
| 16 | 飞书 + 豆包工作伙伴 | 企业协作 + Agent | 否（云） | Agent 直接产出文档 | 无 | 导入导出 | 商业版 ¥50/80/120/人/月；AI 会员 ¥69/月，Plus ¥138/月起；企业 AI 基础版 ¥9,900/年 | 组织协作导向；无本地文件权属 |
| 17 | 腾讯文档 + WorkBuddy | "人机双写"办公 Agent | 部分（可开本地 Office 文件） | 直接（同页协同编辑） | 无（强调"精准框选"） | **原生 Word/Excel/PPT** | BuddyOne 连续包月 ¥700、单月 ¥999、包年 ¥6,720 | **最接近的正面对手**：但为云 Agent、无 diff 裁决 |
| 18 | Claude Projects / Docs | 通用 AI + 项目上下文 | 否（云，桌面 App 可读文件） | 产物生成，非就地改本地文件 | Artifacts 可版本切换，非 diff | 可生成 .docx | Pro $17/月（年付）/$20；Max $100；Ultra $200；Team $20/座/月（年付） | 通用助手，非文档工作台 |
| 19 | ChatGPT（Canvas/Work/Projects） | 通用 AI + 桌面工作形态 | 否（云；macOS 可改代码文件） | 产物生成 | 无 | 可生成/编辑 Office 文件（扩展） | Free $0；Go $8；Plus $20；Pro from $100 | 通用助手；Canvas 现状未确认 |
| 20 | Cursor（SpaceX \| xAI） | AI 代码编辑器 | **是**（本地仓库） | 直接改多文件 | **有**（diff 审阅） | 不适用 | 现展示 Grok 捆绑档 $8/$30/$100/$200 | 代码域；文档域未覆盖，但范式可迁移 |
| 21 | Zed | 高性能本地编辑器 + AI | **是** | 直接改 + Edit Prediction | **有**（diff） | 不适用 | 免费（自带 Key）；Pro $10/月含 $5 额度 | 代码域；本地 + diff 的直接参照 |
| 22 | Aider | 终端 AI 结对编程 | **是**（git 仓库） | 直接改多文件 | **有**（git diff） | 不适用 | 开源免费（自付模型费） | "多文件 + diff + 可回滚"的最佳范式 |
| 23 | Continue | 开源 IDE AI 助手 | **是** | 直接改 + diff 应用 | **有** | 不适用 | 开源；商业版价格页 404（未确认） | 插件式分发可借鉴 |
| 24 | Grammarly / Superhuman | AI 写作/校对平台 | 否（云 + 桌面客户端） | 直接改写 | 有建议卡，非 diff | 浏览器/桌面覆盖 | 未在本次抓取（未确认） | 大众校对，非专业长篇工作台 |

---

## 2. 分对象详解

### 2.1 Notion / Notion AI

- **定位**：把文档、数据库、项目、AI Agent 收进一个工作区（"One tool to run your company"）。
- **目标用户**：团队与企业（销售、运营、产品），个人用户为入口。
- **核心能力**：块级文档 + 数据库 + 关系属性；Notion AI 已从"写作助手"升级为 Agent（Notion Agent、Custom Agents、AI Meeting Notes、Enterprise Search）。AI 直接在页面内创建/编辑块，**无 diff 提案式审阅**，依赖页面版本历史回退。**云优先**，无本地文件权属；DOCX 非原生（以导入导出为主，未确认原生 DOCX 编辑）。
- **商业模式与价格**（2026-11-07）：Free $0；Plus **$10/座/月**（年付）；Business **$20/座/月**（含 Notion Agent、Custom Agents、**1,500 Standard credits + 500 Select credits/月**）；Enterprise 定制。Plus/Free 仅含 Notion AI 试用（trial），不含正式 AI 额度。
- **融资/规模**：2025-12 员工老股转让，Forbes 报道按 **$110 亿**估值启动，Bloomberg 此前报道讨论 **$120 亿**；媒体称 **1 亿+ 用户**（厂商口径转述，Notion 官方 about 页未列数字）。
- **优势**：生态与分发极强；AI 与数据库/权限/搜索深度耦合；企业采购路径成熟。
- **弱点**：云锁定；写作体验偏"块"而非"稿"；AI 改动粒度粗（整页/整块），专业作者缺少逐句裁决；credits 制让成本不可预测。
- **与本项目差异**：Notion 卖"工作区"，本项目卖"稿件的最终解释权"。Notion 无本地文件、无 DOCX 原生、无 diff 裁决——这三点恰是本项目叙事主轴。

### 2.2 Obsidian

- **定位**：本地 Markdown 知识库，"Take your notes without depending on anyone"。
- **目标用户**：研究者、写作者、工程师等高度自主的"文件所有者"。
- **核心能力**：Vault = 本地文件夹，纯 Markdown；**本体不含生成式 AI**，AI 由社区插件提供（如 Copilot 插件，已演化为"在 Obsidian 里跑 OpenCode / Codex / Claude Code 等 Agent"）。社区插件 **2,500+**（第三方统计，2026-04）。DOCX 依赖 Pandoc 类插件，非原生。
- **商业模式与价格**：本体免费、无需注册；Sync **$4/用户/月**（年付）、Publish **$8/站点/月**（年付）、Catalyst **$25 一次性**、Commercial **$50/用户/年**；Sync 为 **AES-256 端到端加密**，官方声明不收集遥测。
- **融资/规模**：**无外部融资**（bootstrapped）；第三方估算约 **8 名员工**、**500 万+ 下载**、**约 $2,500 万 ARR**、估值约 **$3.5 亿**（均为第三方估算，非官方）。
- **优势**：本地优先的事实标准；插件生态是现成分发渠道；隐私叙事强；用户迁移成本高。
- **弱点**：AI 是"插件拼装"，无统一交互与质量基线；Markdown 之外的 DOCX/版式能力弱；插件安全与维护依赖个人开发者。
- **与本项目差异**：Obsidian 证明"本地 + 插件"可行，但没有"AI 改稿 + 裁决"的原语。本项目可视为"把 Obsidian 缺的那一层 AI 做成一等公民"，且用 DOCX 原生切专业写作场景。

### 2.3 Craft

- **定位**：Apple 生态优先的块编辑器，强调排版美感与协作。
- **目标用户**：Mac/iOS 个人与小型团队、设计敏感型知识工作者。
- **核心能力**：块级文档、任务/日历/日记、发布（密码/到期/禁评论）、AI 助手（Core & Fast Models / Max Model）。AI 在块级改写与生成，**无 diff 审阅**。离线可编辑、云同步；**可导出 PDF/Markdown/.docx/PNG**。
- **商业模式与价格**：Free $0（1,500 blocks / 1GB）；Plus **$6.4/月**；Family **$12/月**；Team **$5/用户/月**；Enterprise 定制（均为页面显示价，Plus 的计费周期未确认，疑为年付折算）。AI 会话额度页面标注 **~250–500 次/年**（档位对应关系未完全确认）。
- **融资/规模**：未确认（本次未检索到可靠公开融资数据）。
- **优势**：原生 Apple 体验、排版好、导出 DOCX 顺畅；价格低。
- **弱点**：AI 深度有限；无多文件"文档项目"概念；无 diff 与逐条裁决；云同步为主。
- **与本项目差异**：Craft 是"漂亮的云笔记"，本项目是"有裁决权的本地写作工作台"。Craft 的 DOCX 只做导出，本项目做原生引擎。

### 2.4 Ulysses

- **定位**：面向长文作者的极简写作应用，iCloud 无缝同步。
- **目标用户**：专栏作者、小说作者、博主（Apple 生态）。
- **核心能力**：Markdown 编辑器、写作目标、发布到 WordPress/Medium 等；iCloud 同步；导出 DOCX/PDF/HTML。**无内置生成式 AI**（定价页未列 AI 功能，标为未确认）。
- **商业模式与价格**：**$39.99/年** 或 **$5.99/月**，订阅制，含 Mac/iPad/iPhone 与 Family Sharing；学生优惠。
- **融资/规模**：Ulysses GmbH（德国），独立公司；规模未确认。
- **优势**：写作专注度高、跨设备体验好、价格低。
- **弱点**：订阅制对"买断偏好"用户不友好；无 AI；无协作/审阅；DOCX 仅导出。
- **与本项目差异**：Ulysses 代表"无 AI 的纯粹写作"仍有市场；本项目要在不破坏这种纯粹感的前提下加 AI。

### 2.5 Scrivener

- **定位**：长篇写作的结构化工作台（Binder 装订夹 + Corkboard 卡片 + 研究资料）。
- **目标用户**：小说作者、非虚构作者、编剧、学术写作者。
- **核心能力**：把 9 万字手稿拆成场景并重排；研究资料（PDF/图片/网页）与稿件同项目；**Compile 导出 DOCX/EPUB/PDF**。**无内置生成式 AI**；无 diff。
- **商业模式与价格**（2026-09 核验）：macOS **$59.99**、Windows **$59.99**、iOS **$23.99**、双平台 bundle **$95.98**、教育 **$50.99**，**一次性买断**；30 天"按使用天数"试用；大版本升级另收费。
- **融资/规模**：Literature & Latte（英国小型独立公司），规模未确认。
- **优势**：长篇结构能力无可替代；买断制；离线可靠；用户忠诚度高。
- **弱点**：学习曲线以"周"计；界面老旧；无 AI；项目包格式封闭，跨工具迁移差。
- **与本项目差异**：Scrivener 有"项目"无"AI"，本项目有"项目 + AI 提案"。它的 Compile 是导出，本项目是 DOCX 原生编辑——这是代际差异。

### 2.6 iA Writer

- **定位**："写作的基准"（The Benchmark of Markdown Writing Apps），极简、专注、纯文本。
- **目标用户**：专业写作者、记者、学者、重度 Markdown 用户。
- **核心能力**：Focus Mode、语法高亮、Style Check（**端侧运行**，不联网）；**Authorship**：追踪并显示"哪些字是你打的、哪些是粘贴的、哪些来自 AI"，用颜色区分作者身份——这是本次调研中**唯一把"作者身份溯源"做成产品功能**的写作工具。**无生成式 AI**；DOCX 导出。
- **商业模式与价格**：Mac **$49.99**、Windows **$29.99**、iOS **$49.99**，**按平台一次性买断**；7 天试用；教育 9 折。
- **融资/规模**：iA Inc.（日本/瑞士），**100% bootstrapped，无投资人**；官方称 15 年、**200 万+ 写作者**。
- **优势**：作者主权叙事最完整；端侧处理；买断制；设计奖项背书。
- **弱点**：刻意"少功能"，无 AI 生成；无协作；无文档项目/多文件编排。
- **与本项目差异**：iA 解决了"这段字是谁写的"，本项目要解决"这段字要不要改、改成什么、由谁批准"。**Authorship 是本项目 provenance 设计的直接参照。**

### 2.7 Typora

- **定位**：所见即所得 Markdown 编辑器/阅读器。
- **目标用户**：开发者、技术写作者、学生。
- **核心能力**：实时预览、大纲、代码高亮、Mermaid/数学公式；导入导出 **docx / OpenOffice / LaTeX / MediaWiki / EPUB**。**无 AI**。
- **商业模式与价格**：**$14.99 一次性**（不含税），15 天试用，最多 3 台设备。
- **融资/规模**：Appmakes（团队），规模未确认。
- **优势**：极便宜、稳定、格式转换能力强。
- **弱点**：纯编辑器，无 AI、无项目、无审阅；不支持 DOCX 原生编辑（仅转换）。
- **与本项目差异**：Typora 证明"低价买断 + 格式转换"有稳定需求；本项目不做通用转换器，做 DOCX 原生 + 裁决。

### 2.8 Lex

- **定位**：协作式 AI 写作编辑器（"Lex is my Google Docs replacement… but better"）。
- **目标用户**：营销/内容团队、独立写作者。
- **核心能力**：AI Feedback、Comments、Versions、Live Collaboration、Publishing；**Track Changes 在官网标注 "Coming soon"**，即原生 diff 审阅尚未上线。云端协作，无本地文件。
- **商业模式与价格**：Pro **$12/月（年付）/ $18/月（月付）**；Team **$5/用户/月（年付）/ $8（月付）**。
- **融资/规模**：官网称 **300,000+ 写作者**；融资未确认。
- **关键现状**：**官网首屏公告"Lex is no longer accepting new customers. Existing accounts will keep working as usual."**（2026-11-07 抓取）——纯 AI 写作编辑器停止拉新，是本赛道最重要的负面信号。
- **优势**：交互优雅、协作顺手、定价克制。
- **弱点**：无本地文件、无 diff、无 DOCX 原生；**增长/存续存疑**。
- **与本项目差异**：Lex 的停摆说明"又一个云端 AI 编辑器"难成立；本项目必须以"本地文件 + 裁决 + DOCX"构成不可替代性，而不是"更好的 AI 编辑器"。

### 2.9 Sudowrite

- **定位**：小说/剧本创作者的 AI 创作伙伴（"#1 Creative Writing AI"）。
- **目标用户**：类型小说作者、编剧、同人写手。
- **核心能力**：Write / Rewrite / Describe / Expand、Story Bible、风格模仿、连续性与系列管理、Developmental/Line Edits、Beta Read；自研 Muse/Ballad 模型 + 30+ 第三方模型。**云端 Web 应用**，AI 直接生成/改写，无 diff。
- **商业模式与价格**：Hobby & Student **$10/月**（225,000 credits）、Professional **$22/月**（450,000 credits）、Max **$44/月**（1,000,000 credits）；年付最高约 5 折；免费试用无需信用卡。
- **融资/规模**：未确认（本次未检索到可靠公开数据）。
- **优势**：小说垂类最深；模型选择多；credits 透明。
- **弱点**：云锁定；生成导向，作者主权弱；无 DOCX 原生；长篇一致性仍靠人。
- **与本项目差异**：Sudowrite 替你想，本项目帮你想清楚并保留你的字。

### 2.10 NovelCrafter

- **定位**：小说创作工作台（Codex 设定库 + 场景生成 + 评审）。
- **目标用户**：系列小说作者、世界观写作爱好者。
- **核心能力**：Codex（角色/地点/设定）、Series/Universes、Scene Beats 生成、AI Scene Summarization、Character Extraction、Review 工具；**BYOK（自带模型 Key）**。云端 Web。
- **商业模式与价格**：Scribe **$4/月**、Hobbyist **$8/月**（含 BYOK）、Artisan **$14/月**、Specialist **$20/月**；年付约"2 个月免费"；21 天全功能试用。
- **融资/规模**：未确认。
- **优势**：价格低、BYOK 降低模型成本、设定管理强。
- **弱点**：无本地文件；UI 偏工程化；无 diff 裁决。
- **与本项目差异**：BYOK 是值得借鉴的成本结构；但"云 + 自带 Key"仍不是本地优先。

### 2.11 Jasper

- **定位**：面向营销团队的 AI 内容平台（Brand Voice + Agents + Canvas）。
- **目标用户**：B2B 营销、品牌与增长团队。
- **核心能力**：Brand Voice、Knowledge、Audiences、100+ 预置营销 Agent、Jasper Grid、API、浏览器扩展；AI 直接生成，无 diff；云端。
- **商业模式与价格**：Pro **$59/座/月（年付）/ $69（月付）**；Business 定制（含 credits 用量计费）。
- **融资/规模**：未在本次抓取（历史融资额未确认）。
- **优势**：品牌一致性能力；企业治理（SSO/SCIM/SOC2）。
- **弱点**：不服务个人长篇写作；无文档项目；价格高。
- **与本项目差异**：Jasper 服务"品牌声音"，本项目服务"作者声音"。

### 2.12 Copy.ai

- **定位**：GTM（销售/营销）AI 工作流平台。
- **目标用户**：企业销售与营销运营。
- **核心能力**：Chat + Workflow + Credits；接入 OpenAI/Anthropic/Gemini；17M 用户（厂商口径）；无文档编辑与 diff。
- **商业模式与价格**：Chat（小团队）；Growth **$1,000/月**（年付 $12,000）；Expansion **$2,000/月**；Scale **$3,000/月**。
- **融资/规模**：未确认。
- **优势**：工作流编排、企业集成。
- **弱点**：与个人写作场景几乎无关；价格门槛高。
- **与本项目差异**：可借鉴"工作流 + credits"的商业化，但不构成竞争。

### 2.13 Microsoft Word + Copilot

- **定位**：办公文档事实标准 + 内嵌 AI。
- **目标用户**：企业知识工作者（覆盖个人专业写作者）。
- **核心能力**：Word 内起草、改写、总结；**Track Changes / 修订模式**是现成的"人审"机制；**.docx 原生**；OneDrive/SharePoint 云协同。
- **商业模式与价格**：M365 Business Standard with Copilot **$23.50/座/月**（年付）；Business Premium with Copilot **$32/座/月**（年付，月付 $38.40）；Copilot Business 加购 **$18/座/月**（2026-07-01 至 12-31 促销，原 $21）；高级 AI（Cowork/Code/Autopilot/Work IQ API）按 **Copilot Credits** 用量计费。
- **融资/规模**：微软上市公司，未单列 Copilot 收入（未确认）。
- **优势**：DOCX 原生 + 修订模式 + 企业合规，是"文档裁决"最强的既有替代品；分发无敌。
- **弱点**：AI 与"审阅"是两套割裂的交互（Copilot 面板 vs 修订）；云账号绑定；对个人写作者重；AI 改动仍需人工逐条接受。
- **与本项目差异**：**这是本项目最危险的替代品**——如果用户只需要"改完能接受/拒绝"，Word 已有。本项目必须赢在"多文件项目 + 提案质量 + 本地权属 + 更轻的裁决 UX"。

### 2.14 Google Docs + Gemini

- **定位**：在线协作文档 + Gemini。
- **目标用户**：团队、教育、个人。
- **核心能力**：Gemini 起草/改写/总结；**建议编辑（Suggesting）模式**可承担"提案—接受"的准 diff 流程；云优先；导出 DOCX。
- **商业模式与价格**：Google AI Pro **$19.99/月**（年付 **$199.99**）；AI Ultra **$99.99/月**；Workspace 企业版另有 Gemini 加购（价格未确认）。
- **融资/规模**：Alphabet 上市公司。
- **优势**：协作与建议模式成熟；价格低；Docs Live 语音写文档（US）。
- **弱点**：云优先；离线弱；建议模式是"文本级"而非"结构化提案"；无本地多文件项目。
- **与本项目差异**：Google 的"建议模式"证明"提案制"可被大众理解；本项目把它做成"AI 原生的一等交互"，并加本地文件。

### 2.15 WPS AI（金山办公）

- **定位**：国产办公套件 + AI 会员。
- **目标用户**：中国个人与企业办公用户。
- **核心能力**：WPS 文档/表格/演示内 AI 写作、改写、总结；本地文件 + 云；**.docx 原生**；无专门 diff 裁决层。
- **商业模式与价格**（2026-07 报道）：**AI 会员 ¥248/年**，**大会员 ¥348/年**；AI 功能"独立计费、按需购买"，不并入会员毛利。
- **融资/规模**：金山办公（A 股上市）。2025 年营收 **59.29 亿元**（+15.78%），归母净利润 **18.36 亿元**（+11.63%）；WPS 个人业务收入 **36.26 亿元**（+10.42%）；**累计年度付费个人用户 4,615 万**（增速由 17.49% 降至 10.67%）；WPS 全球月活 **6.72 亿**、PC 版 **3.28 亿**。
- **优势**：本地文件 + DOCX 原生 + 国民级分发；价格低。
- **弱点**：**2026-06/07 "被 WPS 背刺"热搜**：C 盘缓存占用、套娃式会员、清理功能收费、自动续费——信任受损；AI 会员单独收费引发反弹；无裁决式 AI 交互。
- **与本项目差异**：WPS 证明"本地 + DOCX + 低价"能规模化，也证明"收费不透明"会反噬。本项目的会员设计应一次性讲清"AI 额度/本地功能/云同步"的边界。

### 2.16 飞书 + 豆包工作伙伴（原飞书 aily）

- **定位**：企业协作平台 + 可主动工作的 AI Agent。
- **目标用户**：中大型企业、知识团队。
- **核心能力**：文档/多维表格/妙记/知识库 + 豆包工作伙伴（Agent 协作、主动工作、工作流应用）；云端；可生成飞书云文档/doc、PPT、播客等产物。
- **商业模式与价格**：飞书商业标准版 **¥50/人/月**、专业版 **¥80**、旗舰版 **¥120**、企业旗舰版定制；AI 侧：豆包订阅 **¥68/200/500 每月**，飞书 AI 会员 **¥69/月**、AI 会员 Plus **¥138/月起**；企业 AI 基础版 **¥9,900/年**（990 元/月），豆包企业用量套餐 200 万点 **¥99,000/年** 起。
- **融资/规模**：字节跳动，未单列（未确认）。
- **优势**：组织上下文强；Agent 可主动推送；企业采购成熟。
- **弱点**：云锁定；个人写作者不在目标；无本地文件；产物计费复杂（对话 2 点、文档 2 点、PPT 10 点）。
- **与本项目差异**：飞书卖"组织效率"，本项目卖"个人稿件的控制权"。

### 2.17 腾讯文档 + WorkBuddy「人机双写」

- **定位**：跨应用 AI 办公套件（BuddyOne）中的"文档共同编辑"能力。
- **目标用户**：企业办公者、需要 AI 改 Word/Excel/PPT 的团队。
- **核心能力**（2026-11-04 随混元 Hy4 正式版发布）：
  - **人与 AI 在同一份 Word / Excel / PPT / Markdown 中实时协同编辑**；
  - 同时支持**在线文档与本地 Office 文件**；
  - **精准框选修改**：只在指定范围内改，不动其他区域与版式；
  - "人人、人机、机机"多端协同；Hy4 办公评测平均 **83.18 分**、任务通过率 **96.15%**。
  - **未提及 diff 提案/逐条裁决**——交互仍是"选中 → 提要求 → AI 直接改"。
- **商业模式与价格**：BuddyOne 跨应用会员 **连续包月 ¥700、单月 ¥999、连续包年 ¥6,720、单年 ¥8,400**，绑定 WorkBuddy、腾讯会议、腾讯文档、ima、腾讯网盘五款应用；底层模型可用腾讯云 Token Plan **¥28–468/月** 四档。
- **融资/规模**：腾讯上市公司。易观数据：**2026 年 9 月 20 款主流桌面端 AI 办公智能体合计月访问量 3.06 亿次**，WorkBuddy 约 **8,534 万次**、份额约 **28%**，居首。
- **优势**：**最接近本项目的正面对手**——DOCX/PPT 原生、本地文件、就地编辑、大厂分发。
- **弱点**：云 Agent 架构；无 diff 裁决与提案留痕；会员价格高（¥700/月）；"直接改"仍可能让作者失去控制感。
- **与本项目差异**：腾讯解"改得准"，本项目解"改得可审"。**如果本项目只做"框选 + 改写"，会被腾讯免费/低价覆盖；必须把"提案—裁决—留痕"做成差异化。**

### 2.18 Claude Projects / Claude Docs

- **定位**：通用 AI 助手 + 项目级上下文（Projects）+ 文档/幻灯片产物。
- **目标用户**：知识工作者、开发者、写作者。
- **核心能力**：Projects 组织资料与指令；Artifacts/Docs/Slides 生成与版本切换；桌面 App 可读本地文件（需授权）；**不直接改本地文档**，产物需另存。无 diff 裁决。
- **商业模式与价格**：Free $0（Projects 最多 5 个）；Pro **$17/月**（年付 $200 一次性）或 **$20/月**；Max **$100/月**；Ultra **$200/月**；Team 标准席 **$20/座/月**（年付）/$25（月付），Premium 席 $100/$125。
- **融资/规模**：Anthropic，未上市；估值未在本次抓取（未确认）。
- **优势**：长上下文、写作质量高、Projects 上下文管理成熟；桌面端覆盖。
- **弱点**：不是文档工作台；无本地文件写回；无逐条裁决；按 token 限额。
- **与本项目差异**：Claude 是"最强的笔"，本项目是"握笔的手 + 编辑的章"。可把 Claude 作为模型层，而非竞品。

### 2.19 ChatGPT（Canvas / Work / Projects）

- **定位**：通用 AI 助手，向"桌面工作形态"延伸。
- **目标用户**：大众与知识工作者。
- **核心能力**：Projects、Scheduled tasks、Custom GPTs、Deep Research、ChatGPT Work（桌面/网页/移动）、Sites、Space；可生成/编辑 Office 文件（扩展）。
- **关于 Canvas**：2024 年推出的写作画布，在 2026-11-07 的官方定价页**未单列**，是否仍作为独立功能存在 **未确认**；当前文档写作入口更可能是 **ChatGPT Work**。
- **商业模式与价格**：Free $0；Go **$8/月**（可能含广告）；Plus **$20/月**；Pro **from $100/月**（$100/$200/$500 三档，含 API credits）。
- **融资/规模**：OpenAI，未上市；估值未在本次抓取（未确认）。
- **优势**：模型能力、分发、桌面端覆盖；Projects 人人可用。
- **弱点**：通用助手，无文档项目/本地文件/裁决；免费档训练数据默认开启（可 opt-out）。
- **与本项目差异**：ChatGPT 是"入口"，本项目是"工作流"。用户不会为"又一个聊天框"付费，但会为"我的稿子被安全地改好"付费。

### 2.20 Cursor（SpaceX | xAI）

- **定位**：AI 原生代码编辑器（现为 SpaceX | xAI 旗下）。
- **目标用户**：专业软件工程师。
- **核心能力**：多文件编辑、**diff 审阅**、Agent、代码评审（Bugbot）、云 Agent；本地仓库；**这是"AI 改文件 + diff 裁决"最成熟的产品范式**。
- **资本事件**：2026-04 宣布战略合作（含 **$600 亿收购期权 / $100 亿分手费**）；2026-06 同意以 **$600 亿股票**被收购；2026-08 交割；2026-08-29 OpenAI 宣布 **2026-11-12** 起切断 Cursor 对 OpenAI 模型的直接访问。
- **商业模式与价格**：cursor.com/pricing 现展示 **Grok 捆绑档**：Plus **$8/月**、Premium **$30/月**、Super **$100/月**、Ultra **$200/月**、Teams $30+/用户/月；原 Cursor 独立档位是否保留 **未确认**。
- **优势**：diff 交互被数百万开发者验证；多文件上下文；本地文件。
- **弱点**：代码域，不处理 DOCX/版式/叙事；被上游整合后模型中立性受损。
- **与本项目差异**：**范式可迁移，产品不重叠**。"提案 → diff → 接受/拒绝 → 可回滚"是开发者已被训练好的心智，本项目把它搬到文档。

### 2.21 Zed

- **定位**：高性能本地代码编辑器 + AI。
- **目标用户**：追求速度的开发者。
- **核心能力**：本地编辑器（无需登录即可用）；**Edit Predictions**；自带 API Key 可用任意模型；diff 审阅；Zed Pro 托管模型。
- **商业模式与价格**：Free（自带 Key）；**Pro $10/月**，含 **$5/月 token 额度**，超出按托管模型价计费；Student 免费一年（$10/月额度）；Business 定制。
- **融资/规模**：未在本次抓取（未确认）。
- **优势**：本地 + 性能 + 模型中立；"无需登录"是信任设计。
- **弱点**：代码域；无文档格式。
- **与本项目差异**：Zed 证明"本地编辑器 + 可选云 AI"可以商业化；本项目的 macOS 原生 + Tauri 路线可对标其性能叙事。

### 2.22 Aider

- **定位**：终端里的 AI 结对编程。
- **目标用户**：开发者、CLI 用户。
- **核心能力**：把文件加入会话 → AI 以 **diff 格式**编辑 → **自动 git commit** → `/undo` 回滚；repo map 提供跨文件上下文；支持几乎所有模型（含本地）。
- **商业模式与价格**：开源免费（自付模型 API 费用）。
- **优势**："多文件 + diff + 可回滚"的最纯粹实现；git 作为审计日志。
- **弱点**：无 GUI；面向代码；无文档语义。
- **与本项目差异**：**Aider 是本项目"裁决层"的最佳参照**：把每次 AI 改动变成一个可提交/可撤销的变更集，而不是一段聊天记录。

### 2.23 Continue

- **定位**：开源 IDE AI 助手（VS Code / JetBrains）。
- **目标用户**：开发者与企业。
- **核心能力**：Chat、Autocomplete、Edit、Agent；**diff 应用**；可接本地/自托管模型；开源可审计。
- **商业模式与价格**：开源版免费；商业版价格页在 2026-11-07 抓取时返回 404，**价格未确认**。
- **优势**：插件式分发、模型自由、企业可自托管。
- **弱点**：代码域；文档场景不适用。
- **与本项目差异**：Continue 的"插件 + 自托管"是企业市场的可行路径；本项目若做团队版可借鉴。

### 2.24 补充参照：Grammarly / Superhuman

- **定位**：大众 AI 写作与校对平台，正向"AI 生产力套件"扩张。
- **关键事件**：2025 年宣布收购 Superhuman（具体月份未确认）；2025-09 收购 Coda；2025-10 品牌整体更名为 **Superhuman**，并推出 AI 产品捆绑。
- **意义**：校对/改写类工具的终局是"套件化 + 并购"，单点 AI 写作工具难以独立支撑估值。对本项目的启示：**要么做深工作流（DOCX + 项目 + 裁决），要么被套件吞并。**

---

## 3. 市场规模与增速（公开数据）

| 口径 | 数值 | 来源与备注 |
|------|------|-----------|
| AI 创意写作助手市场（全球） | 2025 年 **$22 亿** → 2026 年 **$26.7 亿**，同比 **+21.4%** | The Business Research Company《AI-Powered Creative Writing Assistant Market Report 2026》，2026-01，[ResearchAndMarkets](https://www.researchandmarkets.com/reports/6177264/artificial-intelligence-ai-powered-creative) |
| 同上，预测 | 2030 年 **$57.4 亿**，2026–2030 **CAGR 21.1%** | 同上 |
| 区域结构 | 2025 年北美最大；亚太增速最快 | 同上 |
| 中国桌面端 AI 办公智能体 | 2026-09，20 款产品合计月访问 **3.06 亿次**；WorkBuddy **8,534 万次**、份额约 **28%** | 易观数据，转引自招商证券国际研报（2026-10-29），[证券之星](https://4g.stockstar.com/detail/IG2026102900035884) |
| WPS 用户盘 | 全球月活 **6.72 亿**，PC 版 **3.28 亿**；年度付费个人用户 **4,615 万** | 金山办公 2025 年报数据，转引自[野马财经](https://www.yemacaijing.com/Index/view/id/94068)（2026-07-07） |
| Notion 用户盘 | **1 亿+ 用户**（媒体口径） | [AI Magazine](https://aimagazine.com/news/notion-ai-agents-for-a-workspace-used-by-100-million-people)（未标日期，转述厂商） |
| Obsidian 规模 | **500 万+ 下载**、**2,500+ 插件**、约 **$2,500 万 ARR**（第三方估算） | [Wunderland Media](https://wunderlandmedia.com/obsidian-small-team-beats-big-company-software)（2026-04-26），非官方 |
| iA Writer 规模 | **200 万+ 写作者**，15 年 | [iA Writer 官网](https://ia.net/writer) |
| Lex 规模 | **30 万+ 写作者** | [Lex 官网](https://lex.page/) |

**口径警示**：上述"AI 创意写作助手"包含软件与服务、云与本地、企业与个人，**不等于**"个人专业写作者桌面工具"的可服务市场（SAM）。按个人付费意愿估算，SAM 远小于 $26.7 亿；建议内部用"全球专业写作者人数 × 年付费意愿"另做自下而上测算（本次未做，避免编造）。

---

## 4. 桌面端技术栈：Tauri vs Electron

| 指标 | Electron | Tauri | 时间/来源 |
|------|----------|-------|-----------|
| npm 周下载 | `electron` 约 **400 万** | `@tauri-apps/api` 约 **130 万**；`@tauri-apps/cli` 约 **70.9 万** | 2026-05 核验，[PkgPulse](https://www.pkgpulse.com/guides/electron-vs-tauri-2026) |
| GitHub Stars | **123,816** | **112,579** | 2026-11-07，GitHub API（[electron](https://github.com/electron/electron)、[tauri](https://github.com/tauri-apps/tauri)） |
| 安装包体积 | 常见 **50–150MB+** | 常见 **3–15MB**（简单应用） | 同上（PkgPulse，2026-02-28 更新） |
| 空闲内存 | 常见 **100–300MB** | 常见 **20–100MB** | 同上 |
| 运行时 | 自带 Chromium + Node.js | 系统 WebView（WKWebView/WebView2/WebKitGTK）+ Rust | 同上 |
| 安全模型 | 成熟 checklist，需自行加固 | v2 capabilities 显式授权，最小权限默认 | 同上 |
| 移动端 | 不支持 | Tauri 2 支持 iOS/Android | 同上 |

**对本项目（macOS 优先）的含义**：Tauri 在安装包、内存、权限面上的数据支持"轻客户端 + 本地文件"的定位；但 **WKWebView 的 DOCX 排版渲染与分页一致性必须逐版本回归**，这是 Tauri 路线的主要工程风险。Electron 的优势是"渲染可预测"，若 DOCX 渲染保真度是生命线，需要认真评估 Electron 或"Tauri + 原生渲染层"的混合方案（未验证）。

---

## 5. 近两年代表性融资/并购事件

| 时间 | 事件 | 金额/估值 | 来源 |
|------|------|-----------|------|
| 2025 年（月份未确认） | Grammarly 宣布收购 Superhuman | 未披露 | [Grammarly Blog](https://www.grammarly.com/blog/company/grammarly-to-acquire-superhuman/)；[PYMNTS](https://www.pymnts.com/partnerships/2025/grammarly-continues-transformation-into-ai-powered-productivity-suite-acquires-superhuman/) |
| 2025-09 | Grammarly 收购 Coda | 未披露 | [ResearchAndMarkets 报告](https://www.researchandmarkets.com/reports/6177264/artificial-intelligence-ai-powered-creative)（原文引用） |
| 2025-10 | Grammarly 整体更名 **Superhuman**，推出 AI 产品捆绑 | — | [The Hindu](https://www.thehindu.com/sci-tech/technology/grammarly-changes-name-to-superhuman-announces-new-ai-product-bundle/article70219706.ece) |
| 2025-12 | Notion 员工老股转让 | Forbes：按 **$110 亿**估值启动；Bloomberg：此前讨论 **$120 亿** | [Forbes](https://www.forbes.com/sites/annatong/2025/12/15/notion-kicks-off-employee-share-sale-at-11-billion-valuation-as-ai-accelerates-its-growth/)；[Bloomberg](https://www.bloomberg.com/news/articles/2025-12-02/notion-is-said-to-weigh-tender-offer-at-12-billion-valuation) |
| 2026-04 | SpaceX \| xAI 与 Cursor 战略合作，含 **$600 亿收购期权 / $100 亿分手费** | $600 亿 | [Dealroom](https://dealroom.co/news/147643-openai-ends-cursor-partnership-after-spacex-acquisition) |
| 2026-06 | SpaceX 同意以 **$600 亿股票**收购 Cursor | $600 亿 | 同上（引 TechCrunch 2026-06-16） |
| 2026-08 | 交易交割；OpenAI 宣布 2026-11-12 起切断 Cursor 模型直连 | — | 同上 |
| 时间未确认 | **Lex 停止接受新客户**（现有账户继续可用） | — | [Lex 官网公告](https://lex.page/)（2026-11-07 抓取） |

**解读**：
- 资本正在向上游集中（模型厂收购应用层），独立工具的"模型中立"从技术选择变成商业主张。
- 写作/生产力赛道的并购以"套件化"为主（Grammarly→Superhuman→Coda），单点工具要么被收购，要么像 Lex 一样收缩。
- Obsidian 的"零融资、$2,500 万 ARR"是反例：**小而美 + 本地优先 + 用户付费**可以活得很好，但增长天花板明确。

---

## 6. 用户痛点：公开调研与社区信号

### 6.1 定量调研（可直接引用）

**Medium 委托 Harris Poll（2026-08-12 至 08-17，n=1,175 美国写作者）**，经 [GamesBeat 2026-09-18 报道](https://gamesbeat.com/writers-use-ai-and-distrust-it-even-when-the-words-are-their-own-medium-report-says/)：

- **71%** 的写作者在过去 3 个月使用过 AI；
- 但 **60%** 对"AI 辅助写作"（**包括自己产出的**）表示不信任；**69%** 不信任别人用 AI 写的文字；
- 使用 AI 写作助手的人占 **24%**（一年前为 19%）；
- 用途：**33%** 用于语法/清晰度/语气编辑，26% 选题，**20% 对已有文字求反馈**，19% 生成初稿；
- **24%** 认为 AI 改变了他们的风格或声音；**14%** 表示 AI 降低了对自身想法的信心；**19%** 感到要写更多的压力；
- 88% 的 AI 使用者称工具以某种方式改变了他们的流程。

**对本项目的直接含义**：最大的需求不是"生成"，而是"**在我已有的文字上改，且我能控制/信任**"。33% 的编辑用途 + 20% 的反馈用途，正好对应"AI 改稿 + diff 裁决"。

### 6.2 产品侧信号（厂商自己承认的痛点）

- **腾讯 WorkBuddy 官方文章**明确把"改一处动全篇"列为 AI 编辑文档最常见的困扰，并给出"精准框选修改"作为解法；同时建议用户"保留版本、让它解释改动理由"——**这等于承认"AI 直接改"缺少可审性**。[腾讯云开发者社区，2026-11-06](https://cloud.tencent.com.cn/developer/article/2778026)
- **iA Writer** 上线 **Authorship**：区分"你打的 / 你粘贴的 / AI 写的"，官方文案："Did you write this? Or Claude?"——**作者身份焦虑已被产品化**。[ia.net/writer](https://ia.net/writer)
- **Lex** 把 **Track Changes** 标为 "Coming soon"，说明"AI 编辑 + 修订"仍是未解难题。[lex.page](https://lex.page/)

### 6.3 隐私/云同步担忧（定性）

- **Obsidian** 以"数据在本地、不可被我们访问、不收集遥测、Sync 端到端加密"作为核心卖点，并明确"100% user-supported，远离投资人影响"。[obsidian.md/pricing](https://obsidian.md/pricing)
- **WPS 2026-06/07 舆情**："被 WPS 背刺"两度热搜，焦点包括 C 盘缓存强占、套娃式会员、部分功能单独收费、自动续费；金山办公随后声明"免费基础功能不收费、会员权益不上移、高成本服务独立计费"。[野马财经，2026-07-07](https://www.yemacaijing.com/Index/view/id/94068)
- **量化隐私调研**：本次未找到可直接引用的"写作者对云同步隐私担忧"的权威百分比（KPMG 2026 AI 信任研究页面未能完整抓取），**标为未确认**；建议后续用一手问卷补齐。

---

## 7. 对本项目（本地优先 AI 原生写作工作台，diff 提案裁决，DOCX 原生引擎，macOS 桌面端，pre-release）的启示

1. **把"裁决"做成第一性交互，而不是聊天的附属功能。**
   竞品里只有代码编辑器（Cursor/Zed/Aider/Continue）把"提案 → diff → 接受/拒绝 → 回滚"做成主流程；文档侧全是"选中 → 提要求 → 直接改"（腾讯人机双写、Word Copilot、Google Gemini）。**这是空位，也是本项目唯一能建立心智的地方**：AI 的输出默认是"待审提案"，不是"已改稿件"。

2. **DOCX 原生是准入证，不是差异化。**
   Word、WPS、腾讯文档都已原生支持 DOCX；Scrivener/Typora/Craft/Ulysses 只做导入导出。**"DOCX 原生 + 本地文件 + 多文件项目"三者组合**才是差异。建议把"打开 100 页带批注/修订/域代码的 DOCX 不改版式"作为公开基准测试，并逐版本回归。

3. **用"作者身份"建立情感壁垒。**
   60% 的写作者连自己用 AI 写的字都不信任（Medium/Harris Poll 2026-08）。iA Writer 的 Authorship 已验证"谁写的"可以被可视化。建议：每个段落记录 **人类输入 / AI 提案 / 已接受** 三种状态，可导出"AI 参与度报告"——这既是信任功能，也是投稿/合规场景的刚需。

4. **定价：避开 credits 疲劳，做"本地免费 + AI 订阅"。**
   锚点：专业写作工具 $15–60 买断或 $40/年；AI 写作 $10–25/月；办公 AI $18–32/座/月。WPS 的"AI 会员单独收费"引发舆情，Jasper/Copy.ai 的高价 credits 不适合个人。建议：**本地编辑/裁决/导出永久免费或买断（$79–99），AI 提案按订阅（$8–12/月）含合理额度**，额度用尽可自带 Key（参考 NovelCrafter BYOK）。

5. **macOS 首发用 Tauri 合理，但要为 DOCX 渲染买保险。**
   Tauri 安装包 3–15MB、空闲内存 20–100MB，与"轻、本地、快"的叙事一致；GitHub 星已接近 Electron（112.6k vs 123.8k）。风险在 WKWebView 的分页/字体/域代码渲染差异。建议：**渲染层做双实现可切换（WebView + 原生/PDF 比对）**，并把"版式零漂移"写进发布门禁。

6. **分发抄 Obsidian 的作业：插件/CLI 先行，桌面端承接。**
   Obsidian 2,500+ 插件、Copilot 插件 7,958 stars 且仍在活跃更新（2026-11-07），证明"写作工具的分发在社区"。本项目可先出 **CLI / MCP / 短指令**让用户在现有编辑器里调用"提案"，再用 macOS 客户端承接"裁决"，降低冷启动成本。

7. **把"不改哪里"变成可配置的契约。**
   腾讯的"精准框选"只解决了空间范围；专业作者还需要**语义范围**：只改语法、不动术语、不动引文、不动数字、保持人称。建议提供"修改授权单"（scope contract）：用户勾选允许的改动类型，AI 越界即拒绝生成——这比"提示词"更可审计。

8. **警惕三个替代品，而不是彼此。**
   ① Word + 修订模式（企业默认）；② 腾讯/飞书/钉钉的办公 Agent（免费或打包）；③ 通用助手（ChatGPT/Claude）的"够用"。本项目的护城河只能是：**本地文件权属 + 多文件项目上下文 + 可审计的裁决记录 + DOCX 版式保真**。四者缺一，都会被替代。

---

## 8. 数据来源清单（完整 URL）

**官方定价/产品页**
1. Notion Pricing — https://www.notion.com/pricing
2. Notion AI — https://www.notion.com/product/ai
3. Notion About — https://www.notion.com/about
4. Obsidian Pricing — https://obsidian.md/pricing
5. Obsidian Sync — https://obsidian.md/sync
6. Craft Pricing — https://www.craft.do/pricing
7. Ulysses Pricing — https://ulysses.app/pricing/
8. Literature & Latte Scrivener Store — https://www.literatureandlatte.com/store/scrivener
9. iA Writer — https://ia.net/writer
10. iA Writer Pricing — https://ia.net/writer/pricing
11. Typora — https://typora.io/
12. Lex — https://lex.page/
13. Lex Pricing — https://lex.page/read/aa05c2b6-76db-46ce-a3a4-332a1947ec31
14. Sudowrite Pricing — https://sudowrite.com/pricing
15. NovelCrafter Pricing — https://www.novelcrafter.com/pricing
16. Jasper Pricing — https://www.jasper.ai/pricing
17. Copy.ai Pricing — https://www.copy.ai/pricing
18. Microsoft 365 Copilot Pricing — https://www.microsoft.com/en-us/copilot/pricing/business
19. Google AI Plans — https://one.google.com/about/google-ai-plans/
20. 飞书版本对比 — https://www.feishu.cn/pricing
21. 豆包工作伙伴计费说明 — https://aily.feishu.cn/hc/1u7kleqg_1cnvbb55
22. Claude Pricing — https://claude.com/pricing
23. ChatGPT Pricing — https://chatgpt.com/pricing/
24. Cursor Pricing — https://cursor.com/pricing
25. Zed Plans & Pricing — https://zed.dev/docs/account/plans-and-pricing.md
26. Aider Usage — https://aider.chat/docs/usage.html
27. Continue — https://continue.dev/

**媒体/研究/财报解读**
28. Bloomberg：Notion $12B tender — https://www.bloomberg.com/news/articles/2025-12-02/notion-is-said-to-weigh-tender-offer-at-12-billion-valuation
29. Forbes：Notion $11B employee share sale — https://www.forbes.com/sites/annatong/2025/12/15/notion-kicks-off-employee-share-sale-at-11-billion-valuation-as-ai-accelerates-its-growth/
30. AI Magazine：Notion 100M users — https://aimagazine.com/news/notion-ai-agents-for-a-workspace-used-by-100-million-people
31. Wunderland：Obsidian 8 人团队/2,500 插件/$25M ARR — https://wunderlandmedia.com/obsidian-small-team-beats-big-company-software
32. Chapter Blog：Scrivener Pricing 2026 — https://blog.chapter.pub/scrivener-pricing/
33. 野马财经：WPS 舆情与金山办公 2025 财报 — https://www.yemacaijing.com/Index/view/id/94068
34. 证券之星：招商证券国际谈腾讯 BuddyOne 与易观数据 — https://4g.stockstar.com/detail/IG2026102900035884
35. 腾讯云开发者社区：混元 Hy4 与"人机双写" — https://cloud.tencent.com.cn/developer/article/2778026
36. Dealroom：OpenAI 终止 Cursor 合作 / SpaceX 收购 — https://dealroom.co/news/147643-openai-ends-cursor-partnership-after-spacex-acquisition
37. GamesBeat：Medium/Harris Poll 写作者 AI 调研 — https://gamesbeat.com/writers-use-ai-and-distrust-it-even-when-the-words-are-their-own-medium-report-says/
38. ResearchAndMarkets：AI 创意写作助手市场报告 2026 — https://www.researchandmarkets.com/reports/6177264/artificial-intelligence-ai-powered-creative
39. PkgPulse：Electron vs Tauri 2026 — https://www.pkgpulse.com/guides/electron-vs-tauri-2026
40. Grammarly 收购 Superhuman 公告 — https://www.grammarly.com/blog/company/grammarly-to-acquire-superhuman/
41. The Hindu：Grammarly 更名 Superhuman — https://www.thehindu.com/sci-tech/technology/grammarly-changes-name-to-superhuman-announces-new-ai-product-bundle/article70219706.ece

**代码/仓库数据**
42. Obsidian Copilot 仓库 — https://github.com/logancyang/obsidian-copilot
43. Electron 仓库 — https://github.com/electron/electron
44. Tauri 仓库 — https://github.com/tauri-apps/tauri

---

## 9. 未确认项清单（诚实披露）

| 项目 | 状态 |
|------|------|
| Notion Plus 月付价格 | 未确认（页面默认年付 $10） |
| Notion 官方用户数 | 未确认（仅媒体转述 1 亿+） |
| Craft 融资/公司规模 | 未确认 |
| Ulysses 是否有内置 AI | 未确认（定价页未列） |
| Lex 融资额、停止拉新的具体日期 | 未确认 |
| Sudowrite / NovelCrafter / Jasper / Copy.ai 融资与规模 | 未确认 |
| Google Workspace 企业版 Gemini 加购单价 | 未确认 |
| 飞书/腾讯 AI 收入单独口径 | 未确认 |
| ChatGPT Canvas 是否仍独立存在 | 未确认 |
| Cursor 原独立订阅档位是否保留 | 未确认（现页面为 Grok 捆绑档） |
| Continue 商业版价格 | 未确认（价格页 404） |
| KPMG 2026 AI 信任研究具体百分比 | 未确认（页面抓取失败） |
| "写作者对云同步隐私担忧"的权威百分比 | 未确认（建议一手问卷） |
| Tauri 在 DOCX 渲染上的一致性 | 未验证（需本项目实测） |
| Grammarly 收购 Superhuman 的公告月份/金额 | 未确认（金额未披露） |
