// Issue Trace 格式校验（统一口径，2026-12-09 人类裁决 A′）：
// - 新写 Issue Trace：实践四段 + `## Scope Lock`（允许修改/禁止修改 + confirmation）；
// - 历史格式：ADU 十一项（用户可见症状…验证计划）、更早英文格式（Expected Behavior…）
//   以及 Task Runtime Report 结尾形态，继续被接受，不要求重写；
// - Scope Lock 缺失的历史 trace 视为已确认（grandfathered），但不做范围越界校验。

const GOAL_HEADING_RE = /目标|症状|问题|Expected Behavior/;
const GOAL_BODY_RE = /用户可见(症状|问题)|任务目标|Expected Behavior/;
const VALIDATION_HEADING_RE = /验证|验收|Validation Commands|Task Runtime Report/;
const VALIDATION_BODY_RE = /验证计划|验收计划|Validation Commands|Task Runtime Report/;

function issueHeadings(text) {
  return [...String(text || '').matchAll(/^##\s+(.+)$/gm)].map((match) => match[1].trim());
}
const SCOPE_HEADINGS = ['Scope Lock', '文件范围控制', '文件范围'];

export function extractIssueSection(text, heading) {
  const m = new RegExp(`^## ${heading}\\s*$`, 'm').exec(text);
  if (!m) return null;
  const after = text.slice(m.index + m[0].length);
  const next = after.search(/^## /m);
  return next === -1 ? after : after.slice(0, next);
}

function collectKeyText(body, key, stopKeys) {
  const lines = String(body || '').split('\n');
  let capturing = false;
  const out = [];
  for (const line of lines) {
    if (!capturing) {
      if (line.includes(key)) {
        capturing = true;
        out.push(line.slice(line.indexOf(key) + key.length));
      }
      continue;
    }
    if (stopKeys.some((stop) => line.includes(stop))) break;
    if (/^\s*[-*]\s+/.test(line)) break;
    out.push(line);
  }
  return capturing ? out.join('\n').trim() : null;
}

function backticked(text) {
  return [...String(text || '').matchAll(/`([^`]+)`/g)].map((m) => m[1].trim()).filter(Boolean);
}

function hasSubstantiveText(text) {
  return typeof text === 'string' && text.replace(/[`\s、，,。；;：:]/g, '').length > 0;
}

function adpScopeBlock(text) {
  const fenceRe = /```[\w-]*\n([\s\S]*?)```/g;
  let match;
  while ((match = fenceRe.exec(text)) !== null) {
    const body = match[1];
    if (/^\s*task_type\s*:/m.test(body) && /^\s*confirmation\s*:/m.test(body)) return body;
  }
  return null;
}

function listUnderKey(body, key) {
  const lines = String(body || '').split('\n');
  const keyRe = new RegExp(`^\\s*${key}\\s*:\\s*(.*)$`);
  for (let i = 0; i < lines.length; i += 1) {
    const match = keyRe.exec(lines[i]);
    if (!match) continue;
    const inline = (match[1] || '').split('#')[0].trim();
    const out = [];
    if (inline) {
      // 单行标量：`forbidden_files: ADU/ADP/APC / ipc/mod.rs` 视为 `/` 或 `,` 分隔。
      for (const part of inline.split(/\s+\/\s+|\s*,\s*/)) {
        const item = part.trim();
        if (item) out.push(item);
      }
      if (out.length) return out;
    }
    for (let j = i + 1; j < lines.length; j += 1) {
      const line = lines[j];
      if (/^\s*-\s+/.test(line)) {
        const item = line.replace(/^\s*-\s+/, '').split('#')[0].trim();
        if (item) out.push(item);
      } else if (/^\s*[\w-]+\s*:/.test(line)) {
        break;
      }
    }
    return out;
  }
  return [];
}

/** 解析 Scope 声明：ADP 代码块 → 中文 Scope Lock 段 → 英文标题段；均无则返回 null。 */
export function parseIssueScope(text) {
  const block = adpScopeBlock(text);
  if (block) {
    const allowedFiles = listUnderKey(block, 'allowed_files');
    const forbiddenFiles = listUnderKey(block, 'forbidden_files');
    if (allowedFiles.length || forbiddenFiles.length) {
      const confirmation = (/^\s*confirmation\s*:\s*(\w+)/m.exec(block) || [])[1] || null;
      return {
        source: 'adp-block',
        allowedFiles,
        forbiddenFiles,
        hasAllowed: allowedFiles.length > 0,
        hasForbidden: forbiddenFiles.length > 0,
        confirmation,
      };
    }
  }

  for (const heading of SCOPE_HEADINGS) {
    const body = extractIssueSection(text, heading);
    if (body === null) continue;

    const zhAllowed = collectKeyText(body, '允许修改', ['禁止修改', '不得修改']);
    const zhForbidden = collectKeyText(body, '禁止修改', ['允许修改', '不得修改']);
    if (zhAllowed !== null || zhForbidden !== null) {
      const allowedFiles = backticked(zhAllowed);
      const forbiddenFiles = backticked(zhForbidden);
      // 「允许修改：见 .governance/scopes/<ID>.json」式委托：由 audit 解析被引用 Scope。
      // 委托判定：只声明 Scope 文件本身，或整段未声明禁止修改（历史写法「见 <scope>.json」）。
      const refEntry = allowedFiles.find((entry) => /^\.governance\/scopes\/.+\.json$/.test(entry)) || null;
      const scopeRef = refEntry && (allowedFiles.length === 1 || zhForbidden === null) ? refEntry : null;
      return {
        source: scopeRef ? 'scope-reference' : 'scope-section',
        scopeRef,
        allowedFiles,
        forbiddenFiles,
        hasAllowed: hasSubstantiveText(zhAllowed),
        hasForbidden: hasSubstantiveText(zhForbidden),
        confirmation: 'YES',
      };
    }

    const enAllowed = collectKeyText(body, 'Allowed Files', ['Forbidden Files']);
    const enForbidden = collectKeyText(body, 'Forbidden Files', ['Allowed Files']);
    if (enAllowed !== null || enForbidden !== null) {
      return {
        source: 'legacy-english',
        allowedFiles: backticked(enAllowed),
        forbiddenFiles: backticked(enForbidden),
        hasAllowed: hasSubstantiveText(enAllowed),
        hasForbidden: hasSubstantiveText(enForbidden),
        confirmation: 'YES',
      };
    }
  }
  return null;
}

/**
 * 校验一份 Issue Trace 是否满足当前口径。
 * 返回 errors 的取值：missing-goal-section / missing-validation-section /
 * scope-allowed-empty / scope-forbidden-empty。
 */
export function validateIssueTrace(text) {
  const source = String(text || '');
  const headings = issueHeadings(source);
  const hasGoal = headings.some((heading) => GOAL_HEADING_RE.test(heading)) || GOAL_BODY_RE.test(source);
  const hasValidation = headings.some((heading) => VALIDATION_HEADING_RE.test(heading)) || VALIDATION_BODY_RE.test(source);
  const scope = parseIssueScope(source);
  const errors = [];
  if (!hasGoal) errors.push('missing-goal-section');
  if (!hasValidation) errors.push('missing-validation-section');
  if (scope && !scope.scopeRef) {
    if (!scope.hasAllowed) errors.push('scope-allowed-empty');
    if (!scope.hasForbidden) errors.push('scope-forbidden-empty');
  }
  return {
    ok: errors.length === 0,
    hasGoal,
    hasValidation,
    scope,
    errors,
    format: scope ? scope.source : (hasGoal ? 'legacy-sections' : 'unknown'),
  };
}
