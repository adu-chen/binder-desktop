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
    ].map((path) => readFileSync(join(DEFAULT_ROOT, path), 'utf8'));
    const requirements = parseBlocks(requirementSource, 'REQ');
    const mappings = designSources.flatMap((source) => parseBlocks(source, 'REQ_MAP'));
    const activeRequirements = requirements.filter((entry) => entry.status === 'active');
    const deferredRequirements = requirements
      .filter((entry) => entry.status === 'deferred')
      .map((entry) => entry.req_id)
      .sort();

    expect(requirements).toHaveLength(21);
    expect(activeRequirements).toHaveLength(19);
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
    expect(inventory.system_validation).toHaveLength(2);
    expect(inventory.modules.ED.frontend_owned).toBe(13);
    expect(inventory.assets
      .filter((asset) => asset.kind === 'frontend' && asset.owner === 'ED')
      .reduce((sum, asset) => sum + asset.test_count, 0)).toBe(345); // HTML：初始提案回滚、SVG 混排、保存已应用/未应用提案 +4（341→345）。ED-SAVE-ALL-01：工作区保存全部与后台 Markdown/BDocx 修订序列化 +10（331→341）；BDocx 保存清投影+干净恢复重读盘 & 切文档重置撤销栈回归 +2（329→331）；分页垂直漂移与单栏跨页表头回归 +2（327→329）；独立 HTML 快照恢复 +1；Binder 柱状图改值与重开 +1；M7：edOperations.test.ts +1（319→320）；形状装载 +1（318→319）；形状模型 +3（315→318）；表格行移动 +1（314→315）；表格结构命令 +1（313→314）；属性更新 +1（312→313）；浮动条动作 +1（311→312）；函数图对话框 +1（310→311）；对象动作 +2（308→310）；对象选中命令 +1（307→308）；对象选中模型 +2（305→307）；对象注册表 +3（302→305）；函数图像 +3（299→302）；保存回退计数 +1（298→299）；线上变更集 +2（296→298）；块模型往返 +2（294→296）；块级变更集 +3（291→294）；结构化快照 +3（288→291）；合成节点回归 +1（287→288）；分节补全 +2（285→287）；导入封面纯文本 +1（284→285）；颜色格式归一 +1（283→284）；媒体地址投影 +1（282→283）；影子报告汇总 +1（281→282）；投影影子装载比较 +5（276→281）；投影装载适配器 +2（274→276）；编辑快照延迟序列化 +1（273→274）；页脚锚定回归 +1（272→273）；保存版本冲突回归 +1（271→272）；DOC-PAGE-LAYOUT-REPLACEMENT-01 公式富文本与 MathLive 剪贴板回归 +2（269→271）；后续：混合纸张共享换页 +1（268→269）；原替换：共享容量/显式分页/阶段取消/奇偶补页/页眉继承/紧行距字形边界 +6，迁移/恢复/来源映射 +3（259→268）；ED-TEXT-SAVE-REPAIR-01：旧草稿保存恢复 +2，错误展示重试 +1；AG-ASSIST 采纳 seam +4；DOCX-NATIVE-ENGINE-01：EditorExtensions.test.ts +2、EditorControls.test.tsx +1（247→250）；DOCX-NATIVE-ALIGNMENT-01：EditorExtensions.test.ts +5、EditorControls.test.tsx +3、edOperations.test.ts +1（250→259）。
    expect(inventory.modules.SYS.frontend_owned).toBe(3);
    expect(inventory.assets
      .filter((asset) => asset.kind === 'frontend' && asset.owner === 'SYS')
      .reduce((sum, asset) => sum + asset.test_count, 0)).toBe(63); // ED-SAVE-ALL-01：WorkspaceSaveAll 快捷键/结果浮层 +4（59→63）
    expect(inventory.modules.WS.frontend_owned).toBe(2);
    expect(inventory.assets
      .filter((asset) => asset.kind === 'frontend' && asset.owner === 'WS')
      .reduce((sum, asset) => sum + asset.test_count, 0)).toBe(43); // 2026-08-22 PDF 预览路由回归 +1（40→41）；2026-08-24 WS-RESOURCE-WRITE-GUARD-01 +1（41→42）；2026-11-09 DOCX-NATIVE-ALIGNMENT-01 +1（WorkspaceUI：原生 DOCX 直达 EditDraft 创建与已有草稿/会话复用分流，42→43）
    expect(inventory.modules.DE.frontend_owned).toBe(2);
    expect(inventory.assets
      .filter((asset) => asset.kind === 'frontend' && asset.owner === 'DE')
      .reduce((sum, asset) => sum + asset.test_count, 0)).toBe(80); // M8：DiffReview +1（多批次 DiffList 聚合摘要与折叠，79→80）；STRUCTURED-SAVE-PROTOCOL-01：edProjection +1（块模型/变更集载荷，78→79）；AG-1.0-IMP-CONSECUTIVE-PROPOSAL-01：deRuntime +4（连续 Proposal 前卡失效，BR-SYS-STATE-008，人类批准基线调整 69→73）；AG-PROPOSAL-BATCH-WP7-01：deRuntime +3（缺组/乱序、失败关闭、兄弟卡独立，73→76）；AG-UI-RECOVERY-WP8-01：deRuntime/DiffReview +2（持久化批次恢复与缺组裁决门禁，人类确认 76→78）
    expect(inventory.modules.AG.frontend_owned).toBe(3);
    expect(inventory.assets
      .filter((asset) => asset.kind === 'frontend' && asset.owner === 'AG')
      .reduce((sum, asset) => sum + asset.test_count, 0)).toBe(193); // M3 前端 AG 优化（双态 KaTeX/代码高亮复制、凭证脱敏、QuestionDecisionCard、QueueDock、工具摘要与长历史分页）+5（188→193）；失败重试收口旧 draft 与僵尸工具卡 +1（187→188）；P0/P1/P2 信息流降噪与块级流式 Markdown +1（186→187）；Agent-V2 V4：同批次兄弟 DiffCard 预览回执防误报 +1（185→186）；565164a：跨重启重试与核对 UI +2（183→185）。本轮自动续跑/打断/AG_TURN_ACTIVE/TaskRunDock 回归 +4（179→183）；AgentUI 53 + agRuntime 94 + assistRuntime 21 + ...；AG-EDIT-TARGET-TERMINAL-FIX-01 CreateDocumentBundle 恢复同步 activeTarget +1（agRuntime.test.ts，178→179）。
    expect(inventory.modules.PRV.frontend_owned).toBe(2);
    expect(inventory.assets
      .filter((asset) => asset.kind === 'frontend' && asset.owner === 'PRV')
      .reduce((sum, asset) => sum + asset.test_count, 0)).toBe(31); // 不等宽分栏边界 +1（28→29）；PRV-MEDIA-PREVIEW-RESTORE-01：PrvToolbar.test.tsx +5（19→24）；DOCX-NATIVE-ALIGNMENT-01：PrvToolbar.test.tsx +4（MAX_DOCX_BYTES 字节/响应头拒止、LRU 缓存键、MAX_DOCX_BLOCKS/字体替代提示横幅、doc-saved 重载与 enterEdit 去重，24→28）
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
