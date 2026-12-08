#!/usr/bin/env node
/**
 * Binder 自动清理脚本
 *
 * 用法:
 *   node scripts/clean_artifacts.mjs [选项]
 *
 * 选项:
 *   --prune             智能瘦身（默认）：清理 dist、日志、.DS_Store，并清理超过 N 天的 Rust 增量/依赖缓存
 *   --all               彻底清理：删除整个 src-tauri/target、dist、日志和 .DS_Store
 *   --days=<N>          --prune 模式下保留最近 N 天内的 Rust 编译缓存（默认: 7）
 *   --max-target-gb=<N> --prune 模式下若 target 仍超过 N GB 则自动彻底清理（默认: 15）
 *   --dry-run           仅预览将要清理的内容，不实际删除
 *
 * 注意：不会触碰 deepseek-harness/、genoffice/、node_modules/、.git/、gw.db* 与 gw.master.key。
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const args = process.argv.slice(2);
const isAll = args.includes('--all');
const isDryRun = args.includes('--dry-run');

function getNumArg(prefix, fallback) {
  const match = args.find((a) => a.startsWith(prefix));
  if (!match) return fallback;
  const val = Number(match.slice(prefix.length));
  return Number.isFinite(val) && val >= 0 ? val : fallback;
}

const retainDays = getNumArg('--days=', 7);
const maxTargetGb = getNumArg('--max-target-gb=', 15);
const cutoffMs = Date.now() - retainDays * 24 * 60 * 60 * 1000;

const SKIP_DIRS = new Set(['deepseek-harness', 'genoffice', 'node_modules', '.git']);

let freedBytes = 0;
let removedEntries = 0;

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let idx = -1;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(val >= 10 ? 1 : 2)} ${units[idx]}`;
}

function getPathSize(targetPath) {
  try {
    const stat = fs.lstatSync(targetPath);
    if (!stat.isDirectory()) return stat.size;
    const out = execFileSync('du', ['-sk', targetPath], { encoding: 'utf8' });
    const kb = Number.parseInt(out.trim().split(/\s+/)[0], 10);
    return Number.isFinite(kb) ? kb * 1024 : 0;
  } catch {
    return 0;
  }
}

function forceDelete(targetPath) {
  try {
    execFileSync('rm', ['-rf', targetPath]);
  } catch {
    fs.rmSync(targetPath, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

function removePath(targetPath, label) {
  if (!fs.existsSync(targetPath)) return;
  const size = getPathSize(targetPath);
  if (isDryRun) {
    console.log(`[dry-run] 将删除 ${label} (${formatBytes(size)})`);
  } else {
    forceDelete(targetPath);
    console.log(`[cleaned] ${label} (${formatBytes(size)})`);
  }
  freedBytes += size;
  removedEntries += 1;
}

function cleanDsStore(dir, depth = 0) {
  if (depth > 4) return;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      cleanDsStore(fullPath, depth + 1);
    } else if (entry.isFile() && entry.name === '.DS_Store') {
      removePath(fullPath, path.relative(ROOT, fullPath));
    }
  }
}

function pruneOldEntries(dir) {
  if (!fs.existsSync(dir)) return;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  let prunedCount = 0;
  let prunedSize = 0;
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    try {
      const stat = fs.lstatSync(fullPath);
      if (stat.mtimeMs < cutoffMs) {
        const size = entry.isDirectory() ? getPathSize(fullPath) : stat.size;
        if (!isDryRun) {
          forceDelete(fullPath);
        }
        prunedCount += 1;
        prunedSize += size;
      }
    } catch {
      // ignore transient files
    }
  }
  if (prunedCount > 0) {
    const rel = path.relative(ROOT, dir);
    console.log(
      `${isDryRun ? '[dry-run] 将清理' : '[pruned]'} ${rel} 中超过 ${retainDays} 天的 ${prunedCount} 项 (${formatBytes(prunedSize)})`
    );
    freedBytes += prunedSize;
    removedEntries += prunedCount;
  }
}

console.log(`Binder 清理模式: ${isAll ? '彻底清理 (--all)' : `智能瘦身 (--prune, 保留 ${retainDays} 天内缓存)`}${isDryRun ? ' [预览模式]' : ''}`);

// 1. 前端构建输出 dist/
removePath(path.join(ROOT, 'dist'), 'dist/');

// 2. 根目录 *.log 日志
for (const entry of fs.readdirSync(ROOT, { withFileTypes: true })) {
  if (entry.isFile() && entry.name.endsWith('.log')) {
    removePath(path.join(ROOT, entry.name), entry.name);
  }
}

// 3. dev-gateway 日志文件（保留 gw.db* 和 gw.master.key）
const gwDataDir = path.join(ROOT, 'cloud', 'dev-gateway', '.data');
if (fs.existsSync(gwDataDir)) {
  for (const entry of fs.readdirSync(gwDataDir, { withFileTypes: true })) {
    if (entry.isFile() && /^gateway\.log(\.\d+)?$/.test(entry.name)) {
      removePath(path.join(gwDataDir, entry.name), path.join('cloud/dev-gateway/.data', entry.name));
    }
  }
}

// 4. .DS_Store
cleanDsStore(ROOT);

// 5. Rust 编译产物 src-tauri/target
const targetDir = path.join(ROOT, 'src-tauri', 'target');
if (fs.existsSync(targetDir)) {
  if (isAll) {
    removePath(targetDir, 'src-tauri/target/');
  } else {
    pruneOldEntries(path.join(targetDir, 'debug', 'deps'));
    pruneOldEntries(path.join(targetDir, 'debug', 'incremental'));
    pruneOldEntries(path.join(targetDir, 'debug', 'build'));

    const remainingBytes = getPathSize(targetDir);
    const maxTargetBytes = maxTargetGb * 1024 * 1024 * 1024;
    if (remainingBytes > maxTargetBytes) {
      console.log(
        `[threshold] src-tauri/target 当前体积 ${formatBytes(remainingBytes)} 超过阈值 ${maxTargetGb} GB，执行彻底清理...`
      );
      removePath(targetDir, 'src-tauri/target/');
    }
  }
}

console.log(
  `\n完成：${isDryRun ? '预计可释放' : '共释放'} ${formatBytes(freedBytes)}（处理 ${removedEntries} 项）。`
);
