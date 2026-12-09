#!/usr/bin/env node
/**
 * Scope 注册表加载器（GOV-MULTI-SCOPE-01）。
 *
 * 存储模型：
 *   .governance/active_scope.json        指针文件（schema_version=2）
 *   .governance/scopes/<SCOPE-ID>.json   活跃 / 并行 Scope
 *   .governance/scopes/archive/<ID>.json 历史归档 Scope
 *
 * 兼容：active_scope.json 若仍是旧版单体（无 active_scope_id 字段），加载器按旧结构回退，
 * 保证迁移过渡期脚本不中断。
 */

import { existsSync, readFileSync, readdirSync } from 'fs';
import { join } from 'path';

export const ACTIVE_SCOPE_REL = '.governance/active_scope.json';
export const DEFAULT_SCOPES_DIR = '.governance/scopes';
export const ARCHIVE_DIR_NAME = 'archive';
export const SCOPE_SCHEMA_VERSION = 2;

function readJson(root, relPath) {
  const full = join(root, relPath);
  if (!existsSync(full)) return null;
  try { return JSON.parse(readFileSync(full, 'utf8')); } catch { return null; }
}

function listJson(root, relDir) {
  const full = join(root, relDir);
  if (!existsSync(full)) return [];
  return readdirSync(full)
    .filter((name) => name.endsWith('.json'))
    .map((name) => `${relDir}/${name}`);
}

export function stripComment(pattern) {
  const hash = pattern.indexOf('#');
  return (hash === -1 ? pattern : pattern.slice(0, hash)).trim();
}

/** 支持 `dir/**` 与精确路径两种模式（与 scope_lock_guard / audit 历史语义一致）。 */
export function matchesScopePattern(file, pattern) {
  const p = stripComment(pattern || '');
  if (!p) return false;
  const normalized = file.split('\\').join('/');
  if (p.endsWith('/**')) {
    const prefix = p.slice(0, -3);
    return normalized === prefix || normalized.startsWith(`${prefix}/`);
  }
  return normalized === p;
}

export function matchesAnyPattern(file, patterns) {
  return (patterns || []).some((pattern) => matchesScopePattern(file, pattern));
}

export function loadScopeFile(root, relPath) {
  const scope = readJson(root, relPath);
  if (!scope) return null;
  return { ...scope, _scope_file: relPath };
}

/** 读取指针；旧版单体文件返回 { legacy: true, pointer: null }。 */
export function loadPointer(root) {
  const raw = readJson(root, ACTIVE_SCOPE_REL);
  if (!raw) return { pointer: null, legacy: raw, missing: true };
  // v2 指针以 schema_version / scopes_dir 判定；active_scope_id 允许为 null（空闲态）。
  const isPointer = raw.schema_version === SCOPE_SCHEMA_VERSION
    || (raw.scopes_dir && Object.prototype.hasOwnProperty.call(raw, 'active_scope_id'));
  if (!isPointer) return { pointer: null, legacy: raw, missing: false };
  return { pointer: raw, legacy: null, missing: false };
}

export function resolveScopeId(root, explicitId) {
  const envId = explicitId || process.env.BINDER_SCOPE_ID;
  if (envId) return envId;
  const { pointer } = loadPointer(root);
  return pointer?.active_scope_id ?? null;
}

function scopePathForId(pointer, scopeId) {
  const dir = pointer?.scopes_dir || DEFAULT_SCOPES_DIR;
  return `${dir}/${scopeId}.json`;
}

/**
 * 统一入口：返回 { schemaVersion, pointer, active, parallel, all, error, legacy }。
 * - error 非空表示存储层损坏（指针指向不存在的 Scope 文件等），调用方应 fail-closed。
 */
export function loadScopeRegistry(root, options = {}) {
  const pointerResult = loadPointer(root);
  const { pointer, legacy, missing } = pointerResult;

  if (missing) {
    return { schemaVersion: null, pointer: null, active: null, parallel: [], all: [], legacy: null, error: 'active_scope pointer missing' };
  }
  if (legacy) {
    // 旧版单体：整文件即 active scope；历史 *_work_package 作为旁路 key 保留在 legacy 中。
    return {
      schemaVersion: 1,
      pointer: null,
      active: { ...legacy, _scope_file: ACTIVE_SCOPE_REL },
      parallel: [],
      all: [{ ...legacy, _scope_file: ACTIVE_SCOPE_REL }],
      legacy,
      error: null,
    };
  }

  const scopesDir = pointer.scopes_dir || DEFAULT_SCOPES_DIR;
  const archiveDir = `${scopesDir}/${ARCHIVE_DIR_NAME}`;
  const archived = listJson(root, archiveDir)
    .map((relPath) => loadScopeFile(root, relPath))
    .filter(Boolean);

  const parallelIds = Array.isArray(pointer.parallel_scope_ids) ? pointer.parallel_scope_ids : [];
  const parallel = [];
  for (const id of parallelIds) {
    const scope = loadScopeFile(root, scopePathForId(pointer, id));
    if (!scope) {
      return { schemaVersion: SCOPE_SCHEMA_VERSION, pointer, active: null, parallel: [], all: [], archived, scopesDir, archiveDir, idle: false, legacy: null, error: `parallel scope file not found: ${scopePathForId(pointer, id)}` };
    }
    parallel.push(scope);
  }

  const explicitId = options.scopeId || process.env.BINDER_SCOPE_ID || null;
  const activeId = explicitId || pointer.active_scope_id || null;

  // P2（2026-12-09）：并行 Scope 自动发现——未归档且 status=IN_PROGRESS 的 Scope 自动纳入，
  // 不再要求并发会话改写指针 parallel_scope_ids（消除同一工作树多会话的写竞争）。
  const knownParallelIds = new Set(parallel.map((scope) => scope.id));
  const autoParallel = [];
  for (const relPath of listJson(root, scopesDir)) {
    if (pointer.active_scope_file && relPath === pointer.active_scope_file) continue;
    const scope = loadScopeFile(root, relPath);
    if (!scope || scope.status !== 'IN_PROGRESS') continue;
    const id = scope.id || relPath;
    if (knownParallelIds.has(id)) continue;
    if (activeId && id === activeId) continue;
    autoParallel.push(scope);
  }
  parallel.push(...autoParallel);

  // 空闲态（active_scope_id=null）：无活跃 Scope Lock，仅可能登记并行 Scope。
  // 与 ADP §1.2 一致：CODE_CHANGE_MINOR / DOC_ONLY 不需要活跃 Scope。
  if (!activeId) {
    return {
      schemaVersion: SCOPE_SCHEMA_VERSION,
      pointer,
      active: null,
      parallel,
      parallel_auto_ids: autoParallel.map((scope) => scope.id),
      all: [...parallel, ...archived],
      archived,
      scopesDir,
      archiveDir,
      idle: true,
      legacy: null,
      error: null,
    };
  }

  const activeRel = pointer.active_scope_file && activeId === pointer.active_scope_id
    ? pointer.active_scope_file
    : scopePathForId(pointer, activeId);
  const active = loadScopeFile(root, activeRel);
  if (!active) {
    return { schemaVersion: SCOPE_SCHEMA_VERSION, pointer, active: null, parallel, all: [...parallel, ...archived], archived, scopesDir, archiveDir, idle: false, legacy: null, error: `active scope file not found: ${activeRel}` };
  }

  return {
    schemaVersion: SCOPE_SCHEMA_VERSION,
    pointer,
    active,
    parallel,
    parallel_auto_ids: autoParallel.map((scope) => scope.id),
    all: [active, ...parallel, ...archived],
    archived,
    scopesDir,
    archiveDir,
    idle: false,
    legacy: null,
    error: null,
  };
}

/** 工作树路径是否被任一 Scope 允许（用于 guard 与 audit 门禁）。 */
export function pathAllowedByScopes(file, scopes) {
  return scopes.some((scope) => matchesAnyPattern(file, scope.allowed_files));
}

/** 命中 forbidden 的违规列表。 */
export function forbiddenHitsInScopes(file, scopes) {
  return scopes.filter((scope) => matchesAnyPattern(file, scope.forbidden_files));
}
