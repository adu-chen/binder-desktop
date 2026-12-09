#!/usr/bin/env node
// PreToolUse 钩子：编辑时刻强制 ADP Scope Lock（多 Scope 版本，GOV-MULTI-SCOPE-01）。
//
// 定位规则（按优先级）：
//   1. 环境变量 BINDER_SCOPE_ID 指定的 Scope（.governance/scopes/<ID>.json 或归档目录）
//   2. .governance/active_scope.json 指针文件的 active_scope_id
//   3. 旧版单体 active_scope.json（无指针字段）→ 整文件作为活跃 Scope
// 允许范围 = 活跃 Scope 的 allowed_files ∪ 指针 parallel_scope_ids 登记 Scope 的 allowed_files。
// 无 Scope Lock 时一律放行，不干扰 DOC_ONLY / CODE_CHANGE_MINOR / 未开始的任务。
//
// 协议：读取 stdin 的 PreToolUse JSON；放行 exit 0；阻断 exit 2 并在 stderr 给出原因。
// 失败开放（fail-open）：自身解析或 IO 异常时放行，避免钩子故障锁死会话；
// 但「找到 Scope 且判定越权」一律阻断（fail-closed）。

import { readFileSync } from 'fs';
import { isAbsolute, relative } from 'path';
import {
  ACTIVE_SCOPE_REL,
  DEFAULT_SCOPES_DIR,
  loadScopeRegistry,
  matchesAnyPattern,
} from './scope_registry.mjs';
import { computeOwnership } from './scope_ownership.mjs';

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit']);

function allow() { process.exit(0); }
function block(reason) { process.stderr.write(`[scope_lock_guard] ${reason}\n`); process.exit(2); }

let raw = '';
try { raw = readFileSync(0, 'utf8'); } catch { allow(); }

let payload;
try { payload = JSON.parse(raw); } catch { allow(); }

const toolName = payload?.tool_name;
if (!EDIT_TOOLS.has(toolName)) allow();

const cwd = payload?.cwd || process.cwd();
const filePath = payload?.tool_input?.file_path;
if (!filePath) allow();

let registry;
try { registry = loadScopeRegistry(cwd); } catch { allow(); }
// 存储层损坏时 fail-open（钩子不得锁死会话）；审计侧另有 fail-closed 检查。
if (registry.error && !registry.legacy) allow();

const active = registry.active;
// 空闲态（active_scope_id=null）：按 ADP §1.2 放行 CODE_CHANGE_MINOR / DOC_ONLY；
// 已登记并行 Scope 的 forbidden_files 仍然阻断。
if (!active) {
  // 归属优先：被任一并行 Scope 有效认领的文件不再被兄弟 Scope 判 forbidden（DEBT-GOV-014）。
  const idleOwnership = computeOwnership([rel], registry.parallel || []);
  if (idleOwnership.forbidden.includes(rel)) {
    block(`文件 ${rel} 无归属且命中已登记并行 Scope 的 forbidden_files，禁止修改（SC-01 SCOPE_VIOLATION）。`);
  }
  allow();
}

// 目标文件归一化为相对项目根的路径
let rel = isAbsolute(filePath) ? relative(cwd, filePath) : filePath;
rel = rel.split('\\').join('/');

// 指针与 Scope 存储自身始终可写，便于建立/更新锁
const scopesDir = registry.pointer?.scopes_dir || DEFAULT_SCOPES_DIR;
if (rel === ACTIVE_SCOPE_REL || rel === scopesDir || rel.startsWith(`${scopesDir}/`)) allow();

const scopeLabel = `${active.id ?? active.scope_id ?? '(unnamed)'}${process.env.BINDER_SCOPE_ID ? ' [BINDER_SCOPE_ID]' : ''}`;

// 已登记并行 Scope 与活跃 Scope 共同构成允许集合；forbidden 按「单 Scope 内优先、跨 Scope 间 owned 优先」判定。
const scopes = [active, ...(registry.parallel || [])];
const ownership = computeOwnership([rel], scopes);
if (ownership.forbidden.includes(rel)) {
  block(`文件 ${rel} 无归属且命中 Scope 的 forbidden_files，禁止修改（SC-01 SCOPE_VIOLATION）。`);
}

const confirmation = String(active.confirmation || '').toUpperCase();
if (confirmation !== 'YES') {
  block(`Scope Lock confirmation 当前为 "${active.confirmation ?? '未设置'}"（Scope ${scopeLabel}），人类确认 YES 前不得修改文件（ADP §3.1）。目标：${rel}`);
}

const allowed = scopes.some((scope) => matchesAnyPattern(rel, scope.allowed_files));
if (!allowed) {
  block(`文件 ${rel} 不在 Scope ${scopeLabel}（含已登记并行 Scope）的 allowed_files 范围内（SC-01 SCOPE_VIOLATION）。如需扩展范围，按 ADP §3.3 等待人类确认。`);
}

allow();
