import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  DEFAULT_ROOT,
  auditTestGovernance,
  buildCoverageMapFromInventory,
  buildRelatedTestPlan,
  buildTestInventory,
  expandAffectedModules,
  extractCovers,
  extractCoverCases,
  extractRuleModules,
  globToRegExp,
  loadTestGovernance,
  matchesGlob,
} from './test_governance.mjs';
import {
  activeRecords,
  deferralKey,
  loadTriageRegistry,
} from './triage_registry.mjs';
import {
  auditProductCapabilityRegistry,
  buildCapabilityView,
  renderCapabilityAtlas,
  writeProductCapabilityArtifacts,
} from './product_capability.mjs';
import {
  activeDocumentMayOwnRule,
  activeReferenceMayUseRule,
  extractDocumentStatus,
  ruleRegistryStatus,
  ruleSourceStatus,
} from './rule_lifecycle.mjs';
import { computeOwnership } from './scope_ownership.mjs';
import { loadScopeRegistry } from './scope_registry.mjs';
import { parseIssueScope, validateIssueTrace } from './issue_trace_format.mjs';
import {
  compareBlockBaseline,
  countUnannotatedByModule,
  shouldEvaluateTermOrphans,
  buildBaselineDoc,
  validateAnnotationExemptions,
  validateBaselineDoc,
} from './governance_warning_policy.mjs';

describe('Test Governance', () => {
  const { registry } = loadTestGovernance(DEFAULT_ROOT);
  const inventory = buildTestInventory(DEFAULT_ROOT, registry);

  it('规则生命周期由 RULE 真源状态派生，并阻断退役规则的活动引用', () => {
    expect(extractDocumentStatus('文档状态：R\n')).toBe('R');
    expect(ruleSourceStatus({})).toBe('active');
    expect(ruleRegistryStatus({})).toBe('registered');
    expect(activeDocumentMayOwnRule('A', {})).toBe(true);
    expect(activeDocumentMayOwnRule('R', {})).toBe(false);

    const retired = { status: 'superseded' };
    expect(ruleRegistryStatus(retired)).toBe('superseded');
    expect(activeDocumentMayOwnRule('R', retired)).toBe(true);
    expect(activeReferenceMayUseRule(ruleSourceStatus(retired))).toBe(false);
  });

  it('支持稳定的路径 glob，且 **/ 可匹配零级或多级目录', () => {
    expect(matchesGlob('src/components/ed/Editor.test.tsx', 'src/components/ed/**/*.test.tsx')).toBe(true);
    expect(matchesGlob('src/components/ed/deep/Editor.test.tsx', 'src/components/ed/**/*.test.tsx')).toBe(true);
    expect(matchesGlob('src/components/ag/Editor.test.tsx', 'src/components/ed/**/*.test.tsx')).toBe(false);
    expect(globToRegExp('src-tauri/src/**/*.rs').test('src-tauri/src/lib.rs')).toBe(true);
  });

  it('从 covers 与规则引用提取正式模块，不把自然语言当映射', () => {
    const source = [
      '// covers: BR-ED-DATA-001',
      '// covers: BR-DE-STATE-001',
      'const note = "ED is text only";',
    ].join('\n');
    expect(extractCovers(source)).toEqual(['BR-ED-DATA-001', 'BR-DE-STATE-001']);
    expect(extractRuleModules(source)).toEqual(['ED', 'DE']);
  });

  it('依赖扩展只执行一跳，避免下游模块递归放大全项目', () => {
    expect(expandAffectedModules(['AG'], registry)).toEqual(['AG', 'SYS']);
    expect(expandAffectedModules(['ED'], registry)).toEqual(['AG', 'DE', 'ED', 'PRV', 'SYS']);
  });

  it('直接修改测试文件时直选该文件，不伪造业务源变更', () => {
    const path = 'src/components/ed/extensions/EditorExtensions.test.ts';
    const plan = buildRelatedTestPlan(DEFAULT_ROOT, [path], registry, inventory);
    expect(plan.status).toBe('passed');
    expect(plan.direct_tests).toEqual([path]);
    expect(plan.selected_frontend_tests).toEqual([path]);
    expect(plan.full_rust).toBe(false);
    expect(plan.commands.find((entry) => entry.id === 'frontend-related')?.args).toContain(path);
  });

  it('E2E spec 由 node runner 执行，不进入 vitest 选择', () => {
    const path = 'tests/e2e/specs/sys-cold-start.e2e.mjs';
    const plan = buildRelatedTestPlan(DEFAULT_ROOT, [path], registry, inventory);
    expect(plan.status).toBe('passed');
    expect(plan.direct_tests).toEqual([path]);
    expect(plan.selected_e2e_tests).toEqual([path]);
    expect(plan.selected_frontend_tests).toEqual([]);
    const command = plan.commands.find((entry) => entry.id === 'e2e-related');
    expect(command?.args).toEqual(['tests/e2e/run_e2e.mjs', '--only=sys-cold-start']);
  });

  it('Rust 内联测试承载文件仍按生产源码触发 Rust 全量与治理审计', () => {
    const path = 'src-tauri/src/lib.rs';
    const plan = buildRelatedTestPlan(DEFAULT_ROOT, [path], registry, inventory);
    expect(plan.status).toBe('passed');
    expect(plan.direct_tests).not.toContain(path);
    expect(plan.mapping).toContainEqual(expect.objectContaining({
      file: path,
      source: 'path_rule_or_gov',
    }));
    expect(plan.full_rust).toBe(true);
    expect(plan.commands.map((entry) => entry.id)).toEqual(expect.arrayContaining([
      'rust-full', 'governance-audit',
    ]));
  });

  it('直接修改 Rust 集成测试时触发 Rust 全量但不伪造生产源码变化', () => {
    const path = 'src-tauri/tests/core_chain.rs';
    const plan = buildRelatedTestPlan(DEFAULT_ROOT, [path], registry, inventory);
    expect(plan.status).toBe('passed');
    expect(plan.direct_tests).toEqual([path]);
    expect(plan.full_rust).toBe(true);
    expect(plan.commands.map((entry) => entry.id)).toEqual(['rust-full']);
  });

  it('高风险业务变更触发所属模块、直接消费者与完整 Rust 回归', () => {
    const plan = buildRelatedTestPlan(DEFAULT_ROOT, ['src/services/edService.ts'], registry, inventory);
    expect(plan.status).toBe('passed');
    expect(plan.direct_modules).toContain('ED');
    expect(plan.affected_modules).toEqual(expect.arrayContaining(['ED', 'DE', 'AG', 'PRV', 'SYS']));
    expect(plan.selected_frontend_tests).toContain('src/services/edRuntime.test.ts');
    expect(plan.commands.map((entry) => entry.id)).toEqual(expect.arrayContaining([
      'frontend-full', 'typescript', 'rust-full', 'governance-audit',
    ]));
  });

  it('治理能力变更只触发治理自测和审计，不冒充业务模块变化', () => {
    const plan = buildRelatedTestPlan(DEFAULT_ROOT, ['scripts/test_governance.mjs'], registry, inventory);
    expect(plan.status).toBe('passed');
    expect(plan.direct_modules).toEqual(['CORE']);
    expect(plan.commands.map((entry) => entry.id)).toEqual(['test-governance', 'governance-audit']);
  });

  it('ADUS 完整登记 Agent 需求、需求映射与状态机', () => {
    const parseBlocks = (source, type) => [...source.matchAll(
      new RegExp(`<!--[ \\t]*${type}[ \\t]*\\r?\\n([\\s\\S]*?)-->`, 'g'),
    )].map((match) => Object.fromEntries(match[1]
      .split(/\r?\n/)
      .map((line) => {
        const separator = line.indexOf(':');
        return separator < 0
          ? null
          : [line.slice(0, separator).trim(), line.slice(separator + 1).trim()];
      })
      .filter(Boolean)));

    const requirementSource = readFileSync(
      join(DEFAULT_ROOT, 'docs/01_modules/AG/A-AG-M-D-01_代理功能需求描述.md'),
      'utf8',
    );
    const designSources = [
      'docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md',
      'docs/01_modules/AG/A-AG-M-T-02_提示词架构设计.md',
      'docs/01_modules/AG/A-AG-M-S-01_代理状态机设计.md',
      // 协议文档同样承载 REQ_MAP（REQ-AG-022/023 等映射在 A-AG-I-P-01 §14/§16）。
      'docs/01_modules/AG/A-AG-I-P-01_代理接口协议.md',
    ].map((path) => readFileSync(join(DEFAULT_ROOT, path), 'utf8'));
    const requirements = parseBlocks(requirementSource, 'REQ');
    const mappings = designSources.flatMap((source) => parseBlocks(source, 'REQ_MAP'));
    const activeRequirements = requirements.filter((entry) => entry.status === 'active');
    const deferredRequirements = requirements
      .filter((entry) => entry.status === 'deferred')
      .map((entry) => entry.req_id)
      .sort();

    // 2026-12-03：REQ-AG-025（内置地图引擎）登记后，按实际文档校正为 25/23；
    // 原 21/19 已落后于 REQ-AG-022/023/024 的连续登记（既有基线漂移）。
    expect(requirements).toHaveLength(25);
    expect(activeRequirements).toHaveLength(23);
    expect(activeRequirements.map(entry => entry.req_id)).toContain('REQ-AG-010');
    expect(activeRequirements.map(entry => entry.req_id)).toContain('REQ-AG-012');
    expect(activeRequirements.map(entry => entry.req_id)).toContain('REQ-AG-018');
    expect(activeRequirements.map(entry => entry.req_id)).toContain('REQ-AG-019');
    expect(activeRequirements.map(entry => entry.req_id)).toContain('REQ-AG-020');
    expect(activeRequirements.map(entry => entry.req_id)).toContain('REQ-AG-021');
    expect(deferredRequirements).toEqual([
      'REQ-AG-014', 'REQ-AG-016',
    ]);
    for (const requirement of activeRequirements) {
      expect(mappings.some((mapping) => (
        mapping.req_id === requirement.req_id && mapping.status === 'mapped'
      )), `${requirement.req_id} 缺少 mapped REQ_MAP`).toBe(true);
    }

    const adus = readFileSync(
      join(DEFAULT_ROOT, 'docs/00_core/A-CORE-C-R-01_ADUS.md'),
      'utf8',
    );
    expect(adus).toContain('### 需求注册表');
    expect(adus).toContain('### 需求映射表');
    expect(adus).toContain('### 状态机注册表');
    expect(adus).toMatch(/\|\s*REQ-AG-010\s*\|[^\n]*\|\s*active\s*\|/);
    expect(adus).toMatch(/\|\s*REQ-AG-012\s*\|[^\n]*\|\s*active\s*\|/);
    expect(adus).toMatch(/\|\s*REQ-AG-014\s*\|[^\n]*\|\s*deferred\s*\|/);
    expect(adus).toMatch(/\|\s*REQ-AG-009\s*\|\s*CONSTRAINT\s*\|\s*X-SHARED-002\s*\|\s*mapped\s*\|/);
    for (const machineId of ['SM-AG-01', 'SM-AG-02', 'SM-AG-03', 'SM-AG-04']) {
      expect(adus).toMatch(new RegExp(`\\|\\s*${machineId}\\s*\\|\\s*AG\\s*\\|`));
    }
  });

  it('产品能力图谱变更强制触发其自测、治理自测与审计', () => {
    const plan = buildRelatedTestPlan(DEFAULT_ROOT, ['.governance/product-capability-registry.json'], registry, inventory);
    expect(plan.status).toBe('passed');
    expect(plan.direct_modules).toEqual(['CORE']);
    expect(plan.commands.map((entry) => entry.id)).toEqual(expect.arrayContaining([
      'product-capability', 'test-governance', 'governance-audit',
    ]));
    expect(plan.commands.find((entry) => entry.id === 'product-capability')?.display).toBe('npm run product:test');
  });

  it('无法映射的可执行变更失败关闭', () => {
    const plan = buildRelatedTestPlan(DEFAULT_ROOT, ['src/unknown/newCapability.ts'], registry, inventory);
    expect(plan.status).toBe('failed');
    expect(plan.unmapped_executable).toEqual(['src/unknown/newCapability.ts']);
  });

  it('真实测试 inventory 全部具备 owner、layer 且治理 audit 通过', () => {
    expect(inventory.totals.frontend_files).toBeGreaterThanOrEqual(21);
    expect(inventory.totals.rust_inline_files).toBeGreaterThan(0);
    expect(inventory.totals.rust_integration_files).toBe(2);
    expect(inventory.system_validation).toHaveLength(3); // 2026-12-07：WP-3.5b 新增 VAL-EDIT-BXLSX-PHASE3（XLSX Phase 3 G5 场景卡）。
    expect(inventory.modules.ED.frontend_owned).toBe(31); // 2026-12-10：ED-MD-MATH-PASSTHROUGH-01 新增 markdownCodec.test.ts（DEF-R2-P1-02 公式透传回归），30→31。
    expect(inventory.assets
      .filter((asset) => asset.kind === 'frontend' && asset.owner === 'ED')
      .reduce((sum, asset) => sum + asset.test_count, 0)).toBe(686); // 2026-12-10：ED-CSP-EVAL-01 修复将 ED 用例计数 +1（685→686，按当前 inventory 同步）。 // 2026-12-08：SYS-VISUAL-PROBE-PPTX-HTML-01 同步 ED 用例基线（+4 HTML 750cf38e+2dc52a2a、+4 PPTX ED-PPTX-PPT2-4 → 669→677）。 // 2026-12-08：SYS-HTML-1-3-WIRE-01 同步 ED 用例基线（+8 PPTX 2.3 0c784789、+5 HTML Phase 1 cadd038f、+4 HTML Phase 2 → 652→669）。 // 2026-12-07：WP-3.4b ED-XLSX-WP3-4B-VISUAL-EXPORT-01（选区 SVG/PNG 导出 + 图表 PNG/SVG 入口）+4（648→652）。 // 2026-12-07：WP-3.4a ED-XLSX-WP3-4A-INLINE-ASSIST-01（⌘K 表格局部 AI 弹窗 + 结果解析 + 解释模式）+4（644→648）。 // 2026-12-07：WP-3.3 ED-XLSX-WP3-3-DIFFCARD-01（提案结构标签/明细/批量裁决 + 纯函数摘要）+5（639→644）。 // 2026-12-07：WP-2.5C ED-XLSX-WP2-5C-SORT-CF-MD-01（多列排序弹窗 + 条件格式管理改阈值/删除 + Markdown 计算值 + Markdown 序列化纯函数）+4（635→639）。 // 2026-12-07：WP-2.5B ED-XLSX-WP2-5B-RIBBON-COMMANDS-01（斑马纹单事务/仅外圈粗框线/汇总行 SUBTOTAL/筛选 CSV/空动态托盘/格式刷双击锁定与 Esc + 筛选 CSV 与汇总行纯函数）+7（628→635）。 // 2026-12-07：WP-2.5 ED-XLSX-WP2-5-RIBBON-SPLIT-QAT-01（6+3 页签与 QAT 撤销重做、⌘P 打印预览、⌘⇧V 仅粘贴值、⌘K/右键引用至 AI、图表标题内联弹层）+5（623→628）。 // 2026-12-07：WP-2.4B-5 ED-XLSX-WP2-4B-5-POINT-MODE-FINDALL-01（光标位插入/区间 F4 + 权威分块查找 + 框选引用/跨表点选/查找未加载区域交互）+5（618→623）。 // 2026-12-07：WP-2.4B-4 ED-XLSX-WP2-4B-4-CHART-SYNC-HANDLES-01（世界坐标↔视口换算/冻结象限 + 8 向手柄边界 + 只读选中与手柄守卫）+5（613→618）。 // 2026-12-07：WP-2.4B-3 ED-XLSX-WP2-4B-3-CHART-SOURCE-FRAME-01（图表数据源彩框渲染）+1（612→613）。 // 2026-12-07：WP-2.4b-2 ED-XLSX-WP2-4B-2-AUTOSCROLL-01（拖拽边缘自动滚动增量）+1（611→612）。 // 2026-12-07：WP-2.4b 第一批 ED-XLSX-WP2-4B-INTERACTION-P1-01（F4 绝对/相对切换、数据验证拦截 +2、编辑态 F4 交互 +1）+3（608→611）；WP-2.4a-2 ED-XLSX-WP2-4A-2-POINTER-MACHINE-01（缩放态命中几何 + 缩放锚定换算）+2（606→608）；WP-2.4a ED-XLSX-WP2-4A-INTERACTION-P0-01（合并格导航脱离/右键先选中/内联弹窗 +3、剪贴板带样式 HTML 与公式位移 +2）+5（601→606）；WP-2.3 ED-XLSX-WP2-3-VISUAL-FIDELITY-01（NumFmtEngine 四段式/时长/会计/万亿 +4、GridCanvasRenderer 分 Pass/合并外框/旋转/溢出 +4，，渲染回归并入既有 ED 测试资产以守住 30 个测试文件预算）+8（593→601）；WP-2.2 ED-XLSX-WP2-2-PERF-RAF-CACHE-01（滚动纯 rAF 绘制合并 + 编辑态滚动重绘守卫）+2（591→593）；WP-2.1 ED-XLSX-WP2-1-UNIFIED-PREVIEW-KEEPALIVE-01（SheetEditor 只读预览守卫 + 升格视图交接与保活快捷键隔离）+2（589→591）；Wave 8 ED-WAVE8-MATH-HASH-COLWIDTH-FIX-01 +2（587→589）。
    expect(inventory.modules.SYS.frontend_owned).toBe(8); // 2026-12-09：SYS-AG-AUD-P0 新增 FloatingAgentApp.test.tsx（BR-SYS-DATA-017）；此前新增 SettingsPlaceholders.test.tsx、themeStore.test.ts、binderEvents.test.ts
    expect(inventory.assets
      .filter((asset) => asset.kind === 'frontend' && asset.owner === 'SYS')
      .reduce((sum, asset) => sum + asset.test_count, 0)).toBe(139); // 2026-12-10：SYS-E2E-BRIDGE-01 新增 e2e:command 控制桥指令单测 +1（138→139）；SYS-E2E-PREP-01 新增 e2eProbe 探针捕获与清理用例 +1（137→138）；SYS-IC-05 新增原生菜单合并同步/只读选区右键/滚动穿透/命令面板切标签/浮窗 tab.close 用例 +5（132→137）；SYS-IC-04 新增 IME 守卫/右键焦点/CommandPalette 用例 +3（129→132）；SYS-IC-03 新增 TabStrip 右键与 Mod+1..9 用例 +2（127→129）；SYS-IC-W1 新增 CommandRegistry/右键菜单/浮窗菜单命令用例 +6（121→127）；2026-12-09：SYS-AG-AUD-P0 新增 FloatingAgentApp.test.tsx +5（116→121）；此前 +2 设置页渲染、+1 themeStore、+2 binderEvents；2026-12-07：AG-EMB-01 +6（96→102）；Wave 6 +1；Wave 5 +3。
    expect(inventory.modules.WS.frontend_owned).toBe(3); // 2026-12-09：L0-2 新增 workspaceService.switch.test.ts（BR-WS-STATE-010 覆盖）
    expect(inventory.assets
      .filter((asset) => asset.kind === 'frontend' && asset.owner === 'WS')
      .reduce((sum, asset) => sum + asset.test_count, 0)).toBe(70); // 2026-12-10：SYS-E2E-PREP-01 新增 E2E 目录选择器旁路与非 E2E 回退用例 +2（68→70）；WS-CLEAN-01 工作区移除真实接线 +3（65→68）；WS-IC-04 文件树三面右键菜单 +4（61→65）；2026-12-09：+2 工作区切换事务用例（BR-WS-STATE-010）；2026-12-05：按实际 inventory 校正（59；批次 3B2 书籍编排 +2）；历史：2026-08-22 PDF 预览路由回归 +1（40→41）；2026-08-24 WS-RESOURCE-WRITE-GUARD-01 +1（41→42）；2026-11-09 DOCX-NATIVE-ALIGNMENT-01 +1（WorkspaceUI：原生 DOCX 直达 EditDraft 创建与已有草稿/会话复用分流，42→43）
    expect(inventory.modules.CORE.frontend_owned).toBe(10); // 2026-12-10：QA-E2E-05/06/07/08 登记 8 条 tests/e2e specs（2→10）
    expect(inventory.modules.DE.frontend_owned).toBe(2);
    expect(inventory.assets
      .filter((asset) => asset.kind === 'frontend' && asset.owner === 'DE')
      .reduce((sum, asset) => sum + asset.test_count, 0)).toBe(110); // 2026-12-06：Wave 2 DE-WAVE2-FIX-01（F1 局部重叠残余保留/LIFO/DiffReview/F6 traceId）+14（96→110）；2026-12-05：按实际 inventory 校正（96）。
    expect(inventory.modules.AG.frontend_owned).toBe(3); // 2026-12-09：外部会话 4a7cd9db 合并 AG 测试套件（4→3）
    expect(inventory.assets
      .filter((asset) => asset.kind === 'frontend' && asset.owner === 'AG')
      .reduce((sum, asset) => sum + asset.test_count, 0)).toBe(256); // 2026-12-10：AG-IC-05 右键菜单 +3（253→256）；2026-12-09：外部会话 4a7cd9db 合并 AG 测试套件后按实际 inventory 校正（262→253）；此前：AG-TASK-RESUME-FORK-01 显式续跑用例 +1（261→262）；AG-SESSION-COMPACT-LLM-01 手动压缩 LLM/降级/传参用例 +4（257→261）；按实际 inventory 校正 256→257（悬浮窗用例净 +3，254→257）；Agent 独立悬浮窗与打开态对齐 +3；AG-SESSION-UX-FORK-01 上下文胶囊/压缩保留/分支谱系 +3（251→254）、会话上下文预算快照用例 +1（250→251）；2026-12-07：Wave 6 GW-THINKING-BUDGET-FIX-01（cloud/dev-gateway/providers.test.mjs）+1（249→250）；Wave 5 AG-WAVE5-FIX-01 +1（248→249）。
    expect(inventory.modules.PRV.frontend_owned).toBe(4); // 2026-12-09：新增 lzcomp.test.ts（BR-PRV-DATA-006）
    expect(inventory.assets
      .filter((asset) => asset.kind === 'frontend' && asset.owner === 'PRV')
      .reduce((sum, asset) => sum + asset.test_count, 0)).toBe(42); // 2026-12-09：+2 字体解码结构用例（BR-PRV-DATA-006）；2026-12-05：PRV 预算基线 2→3（原生预览）后按实际 inventory 校正（40）；历史：不等宽分栏边界 +1（28→29）；PRV-MEDIA-PREVIEW-RESTORE-01：PrvToolbar.test.tsx +5（19→24）；DOCX-NATIVE-ALIGNMENT-01：PrvToolbar.test.tsx +4（MAX_DOCX_BYTES 字节/响应头拒止、LRU 缓存键、MAX_DOCX_BLOCKS/字体替代提示横幅、doc-saved 重载与 enterEdit 去重，24→28）
    expect(inventory.assets.every((asset) => asset.owner && asset.layer !== 'unclassified')).toBe(true);
    expect(auditTestGovernance(DEFAULT_ROOT, registry, inventory).status).toBe('passed');
  }, 10_000);
});

describe('Triage Registry', () => {
  function withRegistryFiles(files, callback) {
    const root = mkdtempSync(join(tmpdir(), 'binder-triage-registry-'));
    try {
      for (const [relativePath, content] of Object.entries(files)) {
        const path = join(root, relativePath);
        mkdirSync(join(path, '..'), { recursive: true });
        writeFileSync(path, content);
      }
      callback(root);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }

  it('只接受七类正式 triage，并保留文件与 codes 的结构化字段', () => {
    withRegistryFiles({
      'docs/ED_triage.md': [
        'codes: CODE-ED-001',
        '文件: src/ed.ts',
        '分类: VALID_EMPTY',
        '原因: pure helper',
        '已采取动作: documented',
        '需要人类介入: 否',
        '已解决: 否',
      ].join('\n'),
    }, root => {
      const registry = loadTriageRegistry(root);
      expect(registry.findings).toEqual([]);
      expect(registry.triageRecords).toHaveLength(1);
      expect(registry.triageRecords[0].fields.codes).toBe('CODE-ED-001');
      expect(registry.triageRecords[0].sourceFile).toBe('src/ed.ts');
    });
  });

  it('只从活动文档树读取登记，并继续报告活动文档间的重复键', () => {
    const record = [
      'codes: CODE-ED-001', '文件: src/ed.ts', '分类: VALID_EMPTY', '原因: pure helper',
      '已采取动作: documented', '需要人类介入: 否', '已解决: 否',
    ].join('\n');
    withRegistryFiles({
      'docs/ED_triage.md': record,
      'docs/modules/ED_triage.md': record,
      'reference/docs/ED_triage.md': record,
      'docs/.archive/ED_triage.md': record,
      'docs/archive/ED_triage.md': record,
    }, root => {
      const registry = loadTriageRegistry(root);
      expect(registry.triageRecords).toHaveLength(2);
      expect(registry.findings.map(item => item.type)).toEqual(['TRIAGE_RECORD_DUPLICATE']);
    });
  });

  it('拒绝 BLOCK_UNANNOTATED 和缺字段，避免把负空间发现当作正式分类', () => {
    withRegistryFiles({
      'docs/CORE_triage.md': [
        'codes: CODE-CORE-001',
        '文件: src/core.ts',
        '分类: BLOCK_UNANNOTATED',
        '原因: missing annotation',
        '已采取动作: deferred',
        '需要人类介入: 否',
        '已解决: 否',
        '',
        'codes: CODE-CORE-002',
        '文件: src/core.ts',
        '分类: VALID_EMPTY',
      ].join('\n'),
    }, root => {
      const registry = loadTriageRegistry(root);
      expect(registry.findings.map(finding => finding.type)).toEqual(expect.arrayContaining([
        'TRIAGE_RECORD_INVALID',
      ]));
      expect(registry.findings.some(finding => finding.classification === 'BLOCK_UNANNOTATED')).toBe(true);
    });
  });

  it('标注延期以文件与符号组成唯一键，不因同名符号而跨文件匹配', () => {
    withRegistryFiles({
      'docs/CORE_标注延期清单.md': [
        'symbol: App',
        '文件: src/shell/App.tsx',
        '原因: shell scaffold',
        '承接计划: PI-SYS-05',
        '退出条件: add @GOV when business logic lands',
        '复核日期: 2026-08-01',
        '需要人类介入: 否',
        '已解决: 否',
      ].join('\n'),
    }, root => {
      const registry = loadTriageRegistry(root);
      const records = activeRecords(registry.deferralRecords);
      const keys = new Set(records.map(record => deferralKey(record.sourceFile, record.fields.symbol)));
      expect(keys.has('src/shell/App.tsx::App')).toBe(true);
      expect(keys.has('src/other/App.tsx::App')).toBe(false);
    });
  });
});

// covers: BR-PCG-DATA-001
// covers: BR-PCG-STATE-001
// covers: BR-PCG-VERIFY-001
// covers: BR-PCG-VERIFY-002
describe('Product Capability Graph', () => {
  function withCapabilityFixture(callback) {
    const root = mkdtempSync(join(tmpdir(), 'binder-pcg-'));
    try {
      mkdirSync(join(root, 'docs'), { recursive: true });
      mkdirSync(join(root, 'src'), { recursive: true });
      writeFileSync(join(root, 'docs', 'authority.md'), `<!-- REQ\nreq_id: REQ-DEMO-001\n-->\n<!-- RULE\nrule_id: BR-PCG-DATA-001\n-->\n<!-- RULE\nrule_id: BR-PCG-STATE-001\n-->\n<!-- RULE\nrule_id: BR-PCG-VERIFY-001\n-->\n<!-- RULE\nrule_id: BR-PCG-VERIFY-002\n-->\n<!-- CHAIN\nchain_id: PCG-GENERATE\n-->\n<!-- TERM\nterm_id: TERM-PCG-001\n-->\nvalidation_id: VAL-DEMO-001\n`);
      writeFileSync(join(root, 'src', 'demo.test.ts'), 'export {};\n');
      callback(root);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }

  function validCapabilityRegistry() {
    return {
      schema_version: 1,
      product_areas: [{ id: 'AREA-1', name: '文档协作' }],
      journeys: [{ id: 'JOURNEY-1', area_id: 'AREA-1', name: '编辑文档', stages: ['编辑'] }],
      capabilities: [{
        id: 'CAP-1', area_id: 'AREA-1', journey_ids: ['JOURNEY-1'], name: '安全保存', summary: '用户可以安全保存文档。', term_refs: ['TERM-PCG-001'],
        variants: [{
          id: 'VAR-1', name: '保存 Markdown', stage: '编辑', actor: 'user', formats: ['markdown'], operation: 'save', support: 'supported', side_effect: true, canonical_chain: 'PCG-GENERATE',
          requirements: ['REQ-DEMO-001'], rules: ['BR-PCG-DATA-001', 'BR-PCG-STATE-001', 'BR-PCG-VERIFY-001', 'BR-PCG-VERIFY-002'], terms: ['TERM-PCG-001'], acceptance: ['用户保存后可重新打开相同内容。'],
          evidence: { tests: ['src/demo.test.ts'], validations: ['VAL-DEMO-001'] },
          state: { definition: 'confirmed', delivery: 'implemented', automation: 'passed', system_validation: 'passed', release: 'available' },
        }],
      }],
    };
  }

  it('接受具有完整追溯、主链和独立状态的注册表', () => withCapabilityFixture((root) => {
    const audit = auditProductCapabilityRegistry(root, validCapabilityRegistry());
    expect(audit.status).toBe('passed');
    expect(audit.summary).toMatchObject({ product_areas: 1, journeys: 1, capabilities: 1, variants: 1 });
  }));

  it('拒绝副作用变体缺失正式主链，并拒绝以自动化结果伪造可发布状态', () => withCapabilityFixture((root) => {
    const registry = validCapabilityRegistry();
    const variant = registry.capabilities[0].variants[0];
    delete variant.canonical_chain;
    variant.state.system_validation = 'pending';
    const audit = auditProductCapabilityRegistry(root, registry);
    expect(audit.findings.map((finding) => finding.type)).toEqual(expect.arrayContaining(['PCG_CANONICAL_CHAIN_MISSING', 'PCG_RELEASE_PROMOTION_INVALID']));
  }));

  it('验证 fallback、证据路径和失效证据', () => withCapabilityFixture((root) => {
    const registry = validCapabilityRegistry();
    const variant = registry.capabilities[0].variants[0];
    variant.fallbacks = [{ fallback_of: 'OTHER-CHAIN', when: '', result: '' }];
    variant.evidence.tests = ['src/missing.test.ts'];
    variant.evidence_stale = true;
    const audit = auditProductCapabilityRegistry(root, registry);
    expect(audit.findings.map((finding) => finding.type)).toEqual(expect.arrayContaining(['PCG_FALLBACK_INVALID', 'PCG_TEST_EVIDENCE_UNKNOWN', 'PCG_EVIDENCE_STALE']));
  }));

  it('生成可点击的产品故事地图和格式矩阵', () => withCapabilityFixture((root) => {
    const registry = validCapabilityRegistry();
    const audit = auditProductCapabilityRegistry(root, registry);
    const html = renderCapabilityAtlas(buildCapabilityView(registry), audit);
    expect(html).toContain('Binder 产品能力沙盘');
    expect(html).toContain('data-variant-id="VAR-1"');
    expect(html).toContain('格式支持矩阵');
    expect(html).toContain('系统验证');
  }));

  it('只向生成目录写 HTML、覆盖 JSON 与主链报告', () => withCapabilityFixture((root) => {
    const registry = validCapabilityRegistry();
    const audit = auditProductCapabilityRegistry(root, registry);
    writeProductCapabilityArtifacts(root, { product_capability_output_dir: 'generated' }, buildCapabilityView(registry), audit);
    expect(readFileSync(join(root, 'generated', 'product-capability-atlas.html'), 'utf8')).toContain('VAR-1');
    expect(JSON.parse(readFileSync(join(root, 'generated', 'product-capability-coverage.json'), 'utf8')).variants).toHaveLength(1);
    expect(readFileSync(join(root, 'generated', 'product-capability-chain-audit.md'), 'utf8')).toContain('正式主链');
  }));

  it('AG STATE_MACHINE rules 闭包覆盖关键规则且不混入外部效果规则', () => {
    const text = readFileSync(join(DEFAULT_ROOT, 'docs/01_modules/AG/A-AG-M-S-01_代理状态机设计.md'), 'utf8');
    const blocks = [...text.matchAll(/<!--\s*STATE_MACHINE\s*([\s\S]*?)-->/g)]
      .map((match) => {
        const body = match[1];
        const id = /machine_id:\s*(SM-AG-\d+)/.exec(body)?.[1];
        const rules = (/rules:\s*(.+)/.exec(body)?.[1] ?? '')
          .split(',')
          .map((rule) => rule.trim())
          .filter(Boolean);
        return { id, rules };
      })
      .filter((block) => block.id);
    const required = {
      'SM-AG-01': ['BR-AG-STATE-001', 'BR-AG-STATE-002', 'BR-AG-STATE-005', 'BR-SYS-STATE-007', 'BR-SYS-STATE-008', 'BR-AG-DATA-003', 'BR-AG-DATA-008', 'BR-AG-OBS-001'],
      'SM-AG-02': ['BR-AG-STATE-002', 'BR-AG-DATA-011', 'BR-AG-DATA-012', 'BR-AG-DATA-013', 'BR-SYS-STATE-008', 'BR-AG-OBS-001'],
      'SM-AG-03': ['BR-AG-STATE-003', 'BR-AG-DATA-002', 'BR-AG-DATA-007'],
      'SM-AG-04': ['BR-SYS-STATE-008', 'BR-AG-STATE-001', 'BR-AG-STATE-002', 'BR-CORE-STATE-001'],
    };
    const failures = [];
    for (const [id, expected] of Object.entries(required)) {
      const block = blocks.find((entry) => entry.id === id);
      if (!block) {
        failures.push(`${id}: STATE_MACHINE block missing`);
        continue;
      }
      for (const rule of expected) {
        if (!block.rules.includes(rule)) failures.push(`${id}: missing ${rule}`);
      }
      for (const rule of block.rules) {
        if (!/^BR-(AG|SYS|CORE)-/.test(rule)) failures.push(`${id}: external rule ${rule}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it('规则覆盖映射到测试用例名而非 file-level', () => {
    const rust = [
      '// covers: BR-AG-DATA-009',
      '#[test]',
      'fn target_case() {}',
      '',
      '// covers: BR-AG-DATA-010',
      '#[tokio::test]',
      'async fn async_case() {}',
    ].join('\n');
    expect(extractCoverCases(rust, 'rust_inline')).toEqual([
      { rule: 'BR-AG-DATA-009', test: 'target_case' },
      { rule: 'BR-AG-DATA-010', test: 'async_case' },
    ]);

    const ts = [
      '// covers: BR-AG-DATA-010',
      'it("anchor case", () => {});',
    ].join('\n');
    expect(extractCoverCases(ts, 'frontend')).toEqual([
      { rule: 'BR-AG-DATA-010', test: 'anchor case' },
    ]);

    const map = buildCoverageMapFromInventory({
      assets: [{
        path: 'x.rs',
        covers: ['BR-AG-DATA-009'],
        cover_cases: [{ rule: 'BR-AG-DATA-009', test: 'target_case' }],
      }],
    });
    expect(map.get('BR-AG-DATA-009')).toEqual(['x.rs::target_case']);
  });

  it('AG EFFECT 块必须声明 does_not 边界', () => {
    const agDir = join(DEFAULT_ROOT, 'src-tauri/src/ag');
    const failures = [];
    for (const file of readdirSync(agDir).filter((entry) => entry.endsWith('.rs'))) {
      const source = readFileSync(join(agDir, file), 'utf8');
      for (const match of source.matchAll(/\/\*\*[\s\S]*?@GOV[\s\S]*?\*\//g)) {
        const block = match[0];
        if (!/type:\s*EFFECT/.test(block)) continue;
        if (!/does_not=/.test(block)) {
          const line = source.slice(0, match.index).split('\n').length;
          failures.push(`${file}:${line}`);
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it('AG 链路边表覆盖内部转移与跨模块 handoff', () => {
    const text = readFileSync(join(DEFAULT_ROOT, 'docs/01_modules/AG/A-AG-M-S-01_代理状态机设计.md'), 'utf8');
    const edges = new Set([...text.matchAll(/^\| (EDGE-AG-\d{3}) \|/gm)].map((match) => match[1]));
    const required = Array.from({ length: 14 }, (_, index) => `EDGE-AG-${String(index + 1).padStart(3, '0')}`);
    expect(required.filter((edge) => !edges.has(edge))).toEqual([]);
  });

  it('链路视图按 primary_chain 唯一分组，跨链只出现在 consumer_chains', () => {
    const text = readFileSync(join(DEFAULT_ROOT, 'docs/00_core/A-CORE-C-R-01_ADUS.md'), 'utf8');
    const start = text.indexOf('### 链路视图');
    const end = text.indexOf('### 规则视图');
    const region = text.slice(start, end);
    const owners = new Map();
    let section = null;
    for (const line of region.split('\n')) {
      const heading = /^#### ([A-Z0-9-]+)$/.exec(line.trim());
      if (heading) {
        section = heading[1];
        continue;
      }
      if (!section || !line.startsWith('| BR-')) continue;
      const cells = line.split('|').map((cell) => cell.trim());
      for (const code of (cells[1] ?? '').split(',').map((entry) => entry.trim()).filter(Boolean)) {
        if (!owners.has(code)) owners.set(code, new Set());
        owners.get(code).add(section);
      }
    }
    const duplicates = [...owners.entries()]
      .filter(([, sections]) => sections.size > 1)
      .map(([code, sections]) => `${code}: ${[...sections].join(', ')}`);
    expect(duplicates).toEqual([]);
    for (const chain of ['AG-TURN', 'AG-TOOL', 'AG-ASSIST', 'AG-MODEL-CATALOG']) {
      expect([...owners.values()].some((sections) => sections.has(chain))).toBe(true);
    }
  });

  it('P1-1 pilot 十七条规则只有指定 primary，其余块标 consumer', () => {
    const primary = {
      'BR-AG-STATE-001': 'BR-AG-STATE-001-RB-AG-AG-TURN-001',
      'BR-AG-STATE-002': 'BR-AG-STATE-002-RB-AG-AG-TOOL-001',
      'BR-AG-STATE-003': 'BR-AG-STATE-003-RB-AG-AG-ASSIST-001',
      'BR-AG-PERSIST-001': 'BR-AG-PERSIST-001-EFFECT-AG-AG-TURN-003',
      'BR-AG-DATA-001': 'BR-AG-DATA-001-DATA-AG-AG-TURN-011',
      'BR-AG-DATA-002': 'BR-AG-DATA-002-DATA-AG-AG-TURN-031',
      'BR-AG-DATA-003': 'BR-AG-DATA-003-DATA-AG-AG-TARGETSET-001',
      'BR-AG-DATA-008': 'BR-AG-DATA-008-GUARD-AG-AG-TURN-052',
      'BR-AG-DATA-004': 'BR-AG-DATA-004-DATA-AG-AG-TURN-046',
      'BR-AG-DATA-005': 'BR-AG-DATA-005-DATA-AG-AG-TURN-011',
      'BR-AG-DATA-010': 'BR-AG-DATA-010-GUARD-AG-AG-TOOL-061',
      'BR-AG-OBS-001': 'BR-AG-OBS-001-EFFECT-AG-AG-TURN-044',
      'BR-AG-UI-001': 'BR-AG-UI-001-RB-AG-AG-TURN-013',
      'BR-AG-VERIFY-001': 'BR-AG-VERIFY-001-GUARD-AG-AG-TURN-020',
      'BR-SYS-STATE-007': 'BR-SYS-STATE-007-RB-AG-AG-TURN-001',
      'BR-SYS-STATE-008': 'BR-SYS-STATE-008-EFFECT-AG-AG-TASK-002',
      'BR-SYS-DATA-008': 'BR-SYS-DATA-008-DATA-SYS-DATA-MIGRATE-001',
    };
    const roots = ['src-tauri/src/ag', 'src/components/ag', 'src/components/ed', 'src/services', 'src/store', 'src-tauri/src/ipc', 'src-tauri/src/de', 'src-tauri/src/types'];
    const files = [];
    const walk = (dir) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (/\.(rs|ts|tsx)$/.test(entry.name)) files.push(path);
      }
    };
    for (const root of roots) walk(join(DEFAULT_ROOT, root));
    const failures = [];
    const seenPrimary = new Set();
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      for (const match of source.matchAll(/\/\*\*[\s\S]*?@GOV[\s\S]*?\*\//g)) {
        const block = match[0];
        const codes = /codes:\s*(.+)/.exec(block)?.[1] ?? '';
        const rules = (/rules:\s*(.+)/.exec(block)?.[1] ?? '').split(',').map((rule) => rule.trim()).filter(Boolean);
        const boundary = /boundary:\s*([\s\S]*?)(?:\*\/|$)/.exec(block)?.[1] ?? '';
        const consumers = [...boundary.matchAll(/consumer=([\s\S]*?)(?=\||$)/g)]
          .flatMap((match) => [...match[1].matchAll(/BR-[A-Z0-9-]+/g)].map((entry) => entry[0]));
        const rel = file.slice(DEFAULT_ROOT.length + 1);
        for (const rule of rules) {
          if (!(rule in primary)) continue;
          const isPrimary = codes.includes(primary[rule]);
          if (isPrimary) {
            seenPrimary.add(rule);
            if (consumers.includes(rule)) failures.push(`${rel}: ${rule} primary also consumer`);
          } else if (!consumers.includes(rule)) {
            failures.push(`${rel}: ${rule} missing consumer`);
          }
        }
      }
    }
    for (const [rule, code] of Object.entries(primary)) {
      if (!seenPrimary.has(rule)) failures.push(`${rule}: primary ${code} not found`);
    }
    expect(failures).toEqual([]);
  });


  it('AG primary 块对外部规则只做 consumer，不抢 ED/DE/WS/REF/SYS/CORE 主责', () => {
    const pinned = new Set(['BR-SYS-STATE-007', 'BR-SYS-STATE-008', 'BR-SYS-DATA-008']);
    const external = (rule) => /^BR-(CORE|DE|ED|REF|SYS|WS)-/.test(rule) && !pinned.has(rule);
    const roots = ['src-tauri/src/ag', 'src/components/ag', 'src/components/ed', 'src/services', 'src/store', 'src-tauri/src/ipc', 'src-tauri/src/de'];
    const files = [];
    const walk = (dir) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (/\.(rs|ts|tsx)$/.test(entry.name)) files.push(path);
      }
    };
    for (const root of roots) walk(join(DEFAULT_ROOT, root));
    const failures = [];
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      for (const match of source.matchAll(/\/\*\*[\s\S]*?@GOV[\s\S]*?\*\//g)) {
        const block = match[0];
        const chain = /chain:\s*(.+)/.exec(block)?.[1]?.split(',')[0]?.trim() ?? '';
        if (!chain.startsWith('AG-')) continue;
        const rules = (/rules:\s*(.+)/.exec(block)?.[1] ?? '').split(',').map((rule) => rule.trim()).filter(Boolean);
        const boundary = /boundary:\s*([\s\S]*?)(?:\*\/|$)/.exec(block)?.[1] ?? '';
        const consumers = [...boundary.matchAll(/consumer=([\s\S]*?)(?=\||$)/g)]
          .flatMap((entry) => [...entry[1].matchAll(/BR-[A-Z0-9-]+/g)].map((rule) => rule[0]));
        const rel = file.slice(DEFAULT_ROOT.length + 1);
        for (const rule of rules.filter(external)) {
          if (!consumers.includes(rule)) failures.push(`${rel}: ${rule} missing external consumer`);
        }
      }
    }
    expect(failures).toEqual([]);
  });


  it('turn_tool_loop 只保留 4 个工具循环逻辑块，冗余块 ID 已退役', () => {
    const source = [
      readFileSync(join(DEFAULT_ROOT, 'src-tauri/src/ag/turn_tool_loop.rs'), 'utf8'),
      readFileSync(join(DEFAULT_ROOT, 'src-tauri/src/ag/turn_loop_batch.rs'), 'utf8'),
    ].join('\n');
    const codes = new Set([...source.matchAll(/BR-AG-(?:STATE|DATA|SYS|OBS|VERIFY)-\d{3}-[A-Z]+-AG-AG-TOOL-\d{3}/g)].map((match) => match[0]));
    const retired = ['073', '074', '075', '076', '077', '079', '080', '081', '082', '083', '084'];
    const kept = ['018', '072', '078', '085'];
    expect(retired.filter((suffix) => [...codes].some((code) => code.endsWith(`TOOL-${suffix}`)))).toEqual([]);
    expect(kept.filter((suffix) => ![...codes].some((code) => code.endsWith(`TOOL-${suffix}`)))).toEqual([]);
  });
});

describe('Scope Ownership（GOV-AUDIT-FORBIDDEN-01）', () => {
  const scope = (id, allowed = [], forbidden = []) => ({ id, allowed_files: allowed, forbidden_files: forbidden });

  it('① 兄弟 Scope 的 forbidden 不得覆盖另一 Scope 的有效归属', () => {
    const A = scope('A', ['src/a/**']);
    const B = scope('B', [], ['src/a/**']);
    const r = computeOwnership(['src/a/x.ts'], [A, B]);
    expect(r.owned).toEqual(['src/a/x.ts']);
    expect(r.forbidden).toEqual([]);
  });

  it('② 无主文件仍被 forbidden 拦截', () => {
    const B = scope('B', [], ['secret/**']);
    const r = computeOwnership(['secret/x.ts'], [B]);
    expect(r.unowned).toEqual(['secret/x.ts']);
    expect(r.forbidden).toEqual(['secret/x.ts']);
  });

  it('③ 空闲态（仅并行 Scope）同样适用归属优先', () => {
    const A = scope('A', ['dir/**']);
    const B = scope('B', [], ['dir/file.ts']);
    const r = computeOwnership(['dir/file.ts'], [A, B]);
    expect(r.owned).toEqual(['dir/file.ts']);
    expect(r.forbidden).toEqual([]);
  });

  it('④ 同一 Scope 内 forbid 优先于 allow；有兄弟 Scope 认领时则归其所有', () => {
    const A = scope('A', ['dir/**'], ['dir/file.ts']);
    const lone = computeOwnership(['dir/file.ts'], [A]);
    expect(lone.owned).toEqual([]);
    expect(lone.forbidden).toEqual(['dir/file.ts']);

    const B = scope('B', ['dir/file.ts']);
    const withSibling = computeOwnership(['dir/file.ts'], [A, B]);
    expect(withSibling.owned).toEqual(['dir/file.ts']);
    expect(withSibling.forbidden).toEqual([]);
  });

  it('⑤ 无任何 Scope 时只判 unowned，不误报 forbidden', () => {
    const r = computeOwnership(['src/x.ts'], []);
    expect(r.owned).toEqual([]);
    expect(r.unowned).toEqual(['src/x.ts']);
    expect(r.forbidden).toEqual([]);
  });

  it('⑥ .governance/audits/** 豁免于 unowned 与 forbidden', () => {
    const B = scope('B', ['src/b/**'], ['.governance/**']);
    const r = computeOwnership(
      ['.governance/audits/AUD-TEST-CLOSURE-01.md', '.governance/audits/sub/report.json', 'src/b/x.ts'],
      [B],
    );
    expect(r.owned).toEqual(['src/b/x.ts']);
    expect(r.unowned).toEqual([]);
    expect(r.forbidden).toEqual([]);
    expect(r.exempt).toEqual([
      '.governance/audits/AUD-TEST-CLOSURE-01.md',
      '.governance/audits/sub/report.json',
    ]);
  });
});

describe('Governance Warning Policy（L0/L2）', () => {
  it('TERM_ORPHAN 仅在项目全量标注完成后判定', () => {
    expect(shouldEvaluateTermOrphans(0)).toBe(true);
    expect(shouldEvaluateTermOrphans(1)).toBe(false);
    expect(shouldEvaluateTermOrphans(1573)).toBe(false);
  });

  it('按模块统计未标注符号，无法解析归 UNMAPPED', () => {
    const blocks = [{ file: 'src/a.ts' }, { file: 'src/a.ts' }, { file: 'src-b.ts' }, { file: 'x' }];
    const r = countUnannotatedByModule(blocks, (f) => (f.startsWith('src/') ? 'ED' : f === 'src-b.ts' ? 'AG' : ''));
    expect(r.byModule).toEqual({ ED: 2, AG: 1, UNMAPPED: 1 });
    expect(r.total).toBe(4);
  });

  it('基线回归：模块超基线 / 新模块 / 总量超基线', () => {
    const base = { total: 10, by_module: { ED: 6, AG: 4 } };
    expect(compareBlockBaseline({ ED: 6, AG: 4 }, base).regressions).toEqual([]);

    const modReg = compareBlockBaseline({ ED: 7, AG: 4 }, base);
    expect(modReg.regressions).toEqual([{ module: 'ED', baseline: 6, current: 7, delta: 1 }]);

    const newMod = compareBlockBaseline({ ED: 6, AG: 4, DOC: 2 }, base);
    expect(newMod.new_modules).toEqual([{ module: 'DOC', current: 2 }]);

    const totalReg = compareBlockBaseline({ ED: 6, AG: 5 }, base);
    expect(totalReg.total_regression).toBe(true);
  });

  it('基线缺失时首次初始化不判红，下降记录负 delta', () => {
    expect(compareBlockBaseline({ ED: 3 }, null).initialized).toBe(false);

    const down = compareBlockBaseline({ ED: 4 }, { total: 10, by_module: { ED: 6, AG: 4 } });
    expect(down.regressions).toEqual([]);
    expect(down.total_delta).toBe(-6);
    expect(down.total_regression).toBe(false);
  });
});

describe('Baseline 文档校验与构造（L2 hardening）', () => {
  it('构造的基线 total 恒等于各模块之和', () => {
    const doc = buildBaselineDoc({ ED: 3, AG: 2 }, '2026-12-09T00:00:00.000Z');
    expect(doc.total).toBe(5);
    expect(doc.schema).toBe(1);
    expect(validateBaselineDoc(doc)).toEqual({ valid: true, errors: [] });
  });

  it('拒绝非法结构：非对象 / schema 不符 / 负数 / 合计不一致', () => {
    expect(validateBaselineDoc(null).valid).toBe(false);
    expect(validateBaselineDoc({ schema: 2, total: 1, by_module: { ED: 1 } }).valid).toBe(false);
    expect(validateBaselineDoc({ schema: 1, total: 1, by_module: { ED: -1 } }).valid).toBe(false);
    const mismatch = validateBaselineDoc({ schema: 1, total: 9, by_module: { ED: 1 } });
    expect(mismatch.valid).toBe(false);
    expect(mismatch.errors.join(' ')).toContain('sum');
  });
});

describe('Annotation Exemptions（L1）', () => {
  const entry = { file: 'src/x.tsx', symbol: 'X', reason: '纯展示', owner: 'ED', review_by: '2027-03-09' };

  it('接受合法豁免表并原样返回条目', () => {
    const result = validateAnnotationExemptions({ schema: 1, entries: [entry] });
    expect(result.valid).toBe(true);
    expect(result.entries).toHaveLength(1);
  });

  it('拒绝非法外层结构', () => {
    expect(validateAnnotationExemptions(null).valid).toBe(false);
    expect(validateAnnotationExemptions({ schema: 2, entries: [] }).valid).toBe(false);
    expect(validateAnnotationExemptions({ schema: 1, entries: 'nope' }).valid).toBe(false);
  });

  it('拒绝缺字段、坏日期与重复精确键', () => {
    expect(validateAnnotationExemptions({ schema: 1, entries: [{ ...entry, reason: '' }] }).valid).toBe(false);
    expect(validateAnnotationExemptions({ schema: 1, entries: [{ ...entry, review_by: '03/09/2027' }] }).valid).toBe(false);
    const dup = validateAnnotationExemptions({ schema: 1, entries: [entry, { ...entry, reason: 'dup' }] });
    expect(dup.valid).toBe(false);
    expect(dup.errors.join(' ')).toContain('duplicates');
  });
});

describe('Issue Trace 格式（2026-12-09 裁决）', () => {
  const newTrace = `# Issue Trace: X

## 1. 任务目标与范围
做点什么。

## 2. 涉及模块与静态规则
- BR-X-DATA-001

## 3. 允许修改与禁止触碰边界
见下。

## 4. 验证计划
- npm run test:governance

## Scope Lock

- 允许修改：\`src/a.ts\`、\`src/b.ts\`。
- 禁止修改：\`src/c.ts\`。
`;

  const legacyEleven = `# Issue Trace: Y

## 1. 用户可见症状
现象。

## 11. 验证计划
跑测试。
`;

  it('接受四段 + Scope Lock 新格式', () => {
    const result = validateIssueTrace(newTrace);
    expect(result.ok).toBe(true);
    expect(result.format).toBe('scope-section');
    expect(result.scope.allowedFiles).toEqual(['src/a.ts', 'src/b.ts']);
    expect(result.scope.forbiddenFiles).toEqual(['src/c.ts']);
  });

  it('接受 ADU 十一项历史格式（无 Scope Lock，grandfathered）', () => {
    const result = validateIssueTrace(legacyEleven);
    expect(result.ok).toBe(true);
    expect(result.scope).toBeNull();
  });

  it('缺目标段或验证段必须报错', () => {
    expect(validateIssueTrace('# x\n\n## 1. 目标\n无验证').errors).toContain('missing-validation-section');
    expect(validateIssueTrace('# x\n\n## 9. 验证计划\n无目标').errors).toContain('missing-goal-section');
  });

  it('Scope Lock 只允许一侧、另一侧委托 Scope 文件时视为 scope-reference', () => {
    const delegated = `## 1. 任务目标与范围\nx\n\n## 4. 验证计划\ny\n\n## Scope Lock\n\n- 允许修改：见 \`.governance/scopes/S-01.json\`。\n`;
    const result = validateIssueTrace(delegated);
    expect(result.ok).toBe(true);
    expect(result.format).toBe('scope-reference');
    expect(result.scope.scopeRef).toBe('.governance/scopes/S-01.json');
  });

  it('ADP 代码块的 forbidden_files 单行标量可被解析', () => {
    const adp = `## Scope Lock\n\n\`\`\`\ntask_type: CODE_CHANGE\nallowed_files:\n  - src/a.ts\nforbidden_files: ADU/ADP / src/b.ts\nconfirmation: YES\n\`\`\`\n`;
    const scope = parseIssueScope(adp);
    expect(scope.allowedFiles).toEqual(['src/a.ts']);
    expect(scope.forbiddenFiles).toEqual(['ADU/ADP', 'src/b.ts']);
    expect(scope.confirmation).toBe('YES');
  });
});

describe('Scope Registry 并行自动发现（P2）', () => {
  const makeRoot = () => {
    const root = mkdtempSync(join(tmpdir(), 'binder-scope-'));
    mkdirSync(join(root, '.governance/scopes'), { recursive: true });
    return root;
  };
  const writePointer = (root, extra = {}) => writeFileSync(
    join(root, '.governance/active_scope.json'),
    JSON.stringify({ schema_version: 2, scopes_dir: '.governance/scopes', active_scope_id: null, active_scope_file: null, parallel_scope_ids: [], ...extra }),
  );
  const writeScope = (root, id, status) => writeFileSync(
    join(root, `.governance/scopes/${id}.json`),
    JSON.stringify({ id, status, allowed_files: ['src/a.ts'], forbidden_files: [] }),
  );

  it('未在指针登记的 IN_PROGRESS Scope 自动纳入并行集合', () => {
    const root = makeRoot();
    try {
      writePointer(root);
      writeScope(root, 'A-01', 'IN_PROGRESS');
      writeScope(root, 'B-01', 'READY');
      const registry = loadScopeRegistry(root);
      expect(registry.parallel.map((scope) => scope.id)).toContain('A-01');
      expect(registry.parallel.map((scope) => scope.id)).not.toContain('B-01');
      expect(registry.parallel_auto_ids).toContain('A-01');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('指针显式登记的并行 Scope 仍然生效（向后兼容）', () => {
    const root = makeRoot();
    try {
      writePointer(root, { parallel_scope_ids: ['C-01'] });
      writeScope(root, 'C-01', 'READY');
      const registry = loadScopeRegistry(root);
      expect(registry.parallel.map((scope) => scope.id)).toContain('C-01');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
