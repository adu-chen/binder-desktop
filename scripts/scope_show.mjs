#!/usr/bin/env node
/**
 * `npm run scope:show` — 打印当前 Scope 注册表快照（GOV-MULTI-SCOPE-01 收尾）。
 *
 * 输出：pointer 路径与模式、活跃 Scope（或空闲态）、并行 Scope 列表（含 allowed_files 数量与状态）、
 * 归档数量。仅读取，不写任何文件。
 */

import { loadScopeRegistry, ACTIVE_SCOPE_REL } from './scope_registry.mjs';

const root = process.cwd();

function summarize(scope) {
  return {
    id: scope.id ?? scope.scope_id ?? '(unnamed)',
    status: scope.status ?? null,
    phase: scope.governance_phase ?? null,
    confirmation: scope.confirmation ?? null,
    task_type: scope.task_type ?? null,
    allowed_files: (scope.allowed_files ?? []).length,
    forbidden_files: (scope.forbidden_files ?? []).length,
    issue_trace: scope.issue_trace ?? null,
    file: scope._scope_file ?? null,
  };
}

let registry;
try {
  registry = loadScopeRegistry(root);
} catch (error) {
  console.error(`[scope:show] 无法加载 Scope 注册表: ${error?.message ?? error}`);
  process.exit(1);
}

console.log(`pointer           : ${ACTIVE_SCOPE_REL}`);
console.log(`schema_version    : ${registry.schemaVersion ?? '(missing)'}`);

if (registry.error && !registry.legacy) {
  console.error(`[scope:show] 注册表损坏: ${registry.error}`);
  process.exit(1);
}

if (registry.legacy) {
  console.log('mode              : legacy（旧版单体 active_scope.json）');
  console.log(`active_scope_id   : ${registry.active?.scope_id ?? '(none)'}`);
  console.log(`allowed_files     : ${(registry.active?.allowed_files ?? []).length}`);
  process.exit(0);
}

if (registry.idle) {
  console.log('mode              : idle（空闲态，无活跃 Scope Lock；ADP §1.2 轻量路径可用）');
} else {
  const active = summarize(registry.active);
  console.log('mode              : active');
  console.log(`active_scope_id   : ${active.id}`);
  console.log(`  file            : ${active.file}`);
  console.log(`  task_type       : ${active.task_type ?? '-'} | phase: ${active.phase ?? '-'} | status: ${active.status ?? '-'}`);
  console.log(`  confirmation    : ${active.confirmation ?? '-'}`);
  console.log(`  allowed_files   : ${active.allowed_files} | forbidden_files: ${active.forbidden_files}`);
  console.log(`  issue_trace     : ${active.issue_trace ?? '-'}`);
}

const parallel = registry.parallel ?? [];
console.log(`parallel_scopes   : ${parallel.length}`);
for (const scope of parallel) {
  const info = summarize(scope);
  console.log(`  - ${info.id} | status: ${info.status ?? '-'} | allowed_files: ${info.allowed_files} | file: ${info.file}`);
}

const archived = registry.archived ?? [];
const readyArchived = archived.filter((scope) => String(scope.status ?? '').toUpperCase() === 'READY').length;
console.log(`archived_scopes   : ${archived.length}（READY ${readyArchived}）`);
