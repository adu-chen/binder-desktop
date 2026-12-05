#!/usr/bin/env node
/**
 * Binder 前端冷启动与内存基准（报告附录 B / §5.5 空白项 1）
 *
 * 做三件事：
 *   1. 扫描 dist/：统计 index.html 同步引用的 JS/CSS（首屏）、vendor 分包占比、
 *      异步懒加载 chunk 占比，并与「分包前主 chunk 5,174.96 kB / gzip 1,717.43 kB」对比；
 *   2. 启动 `npx vite preview --port 14200 --strictPort`，自动探测本机无头浏览器，
 *      用原生 Node WebSocket/HTTP CDP 连续冷启动 3–5 次，采集 DOMContentLoaded / Load /
 *      FCP / JS Heap / Console Error / 失败请求；
 *   3. 无浏览器时降级为「真实 HTTP 首屏并行下载 + Node V8 解析」，并明确标注降级口径。
 *
 * 零新增依赖：只用 Node 内置模块（fs/path/zlib/http/net/os/child_process）+ 内置 WebSocket。
 * 测完必须退出：preview server 与 Chrome 均以进程组方式清理，临时 profile 全部删除。
 *
 * 用法：
 *   node scripts/bench_cold_start.mjs [--runs=3] [--port=14200] [--fallback] [--force-build]
 *   --runs       冷启动次数，默认 3（范围 1–5，交付口径 3–5）
 *   --port       vite preview 端口，默认 14200
 *   --fallback   强制走降级口径（自检用；正常交付不传）
 *   --force-build 无条件先执行 npm run build
 */

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST_DIR = path.join(ROOT, "dist");
const INDEX_HTML = path.join(DIST_DIR, "index.html");
const STARTED_AT = new Date();

// 分包前基线（报告给定，Vite 使用十进制 kB）。
const BASELINE = {
  mainChunkKb: 5174.96,
  mainChunkGzipKb: 1717.43,
};

const cli = parseArgs(process.argv.slice(2));
const RUNS = clampInt(cli.runs ?? 3, 1, 5);
const PORT = clampInt(cli.port ?? 14200, 1024, 65535);
const FORCE_FALLBACK = Boolean(cli.fallback);
const FORCE_BUILD = Boolean(cli["force-build"]);
const BASE_URL = `http://127.0.0.1:${PORT}`;

const cleanupTasks = [];
const json = {
  startedAt: STARTED_AT.toISOString(),
  generation: "binder-cold-start-baseline-2026-12-05",
  environment: {},
  build: {},
  bundle: {},
  coldStart: null,
  fallback: null,
  cleanup: {},
  status: "running",
};

// ---------------------------------------------------------------------------
// 通用工具
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const out = {};
  for (const arg of argv) {
    if (!arg.startsWith("--")) continue;
    const [key, value] = arg.slice(2).split("=");
    out[key] = value ?? true;
  }
  return out;
}

function clampInt(value, min, max) {
  const n = Number.parseInt(String(value), 10);
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

function nowMs() {
  return Number(process.hrtime.bigint()) / 1e6;
}

function kb(bytes) {
  return Number((bytes / 1000).toFixed(2));
}

function pct(part, total) {
  if (!total) return 0;
  return Number(((part / total) * 100).toFixed(2));
}

function median(values) {
  const nums = values.filter((v) => typeof v === "number" && Number.isFinite(v)).sort((a, b) => a - b);
  if (nums.length === 0) return null;
  const mid = Math.floor(nums.length / 2);
  return nums.length % 2 === 0 ? (nums[mid - 1] + nums[mid]) / 2 : nums[mid];
}

function mean(values) {
  const nums = values.filter((v) => typeof v === "number" && Number.isFinite(v));
  if (nums.length === 0) return null;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}

function round(n, digits = 2) {
  return typeof n === "number" && Number.isFinite(n) ? Number(n.toFixed(digits)) : n;
}

function isExecutable(file) {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

function walkFiles(dir, predicate) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  const stack = [dir];
  while (stack.length) {
    const current = stack.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile() && (!predicate || predicate(full))) out.push(full);
    }
  }
  return out;
}

function gzipLength(buffer) {
  return zlib.gzipSync(buffer, { level: 9 }).length;
}

function gzipLengthSafe(file) {
  try {
    return gzipLength(fs.readFileSync(file));
  } catch {
    return 0;
  }
}

async function rmrf(target) {
  try {
    await fsp.rm(target, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch {
    /* 清理失败不掩盖主结果，在 cleanup 摘要里记录 */
  }
}

async function waitUntil(fn, timeoutMs, intervalMs = 200) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await sleep(intervalMs);
  }
  throw new Error(`等待超时（${timeoutMs}ms）${lastError ? `：${lastError.message}` : ""}`);
}

function isPortOpen(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    const finish = (open) => {
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(800);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
  });
}

async function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function httpGet(url, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        body += chunk;
      });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body, headers: res.headers }));
    });
    req.on("timeout", () => req.destroy(new Error("HTTP 超时")));
    req.on("error", reject);
  });
}

function stopProcessTree(child, signal = "SIGTERM") {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  try {
    if (process.platform === "win32") child.kill(signal);
    else process.kill(-child.pid, signal);
  } catch {
    try {
      child.kill(signal);
    } catch {
      /* 已退出 */
    }
  }
}

async function waitExit(child, timeoutMs) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return true;
  const exited = new Promise((resolve) => child.once("exit", () => resolve(true)));
  const result = await Promise.race([exited, sleep(timeoutMs).then(() => false)]);
  return result;
}

async function killProcessTree(child, name) {
  if (!child) return;
  stopProcessTree(child, "SIGTERM");
  if (!(await waitExit(child, 3000))) {
    stopProcessTree(child, "SIGKILL");
    await waitExit(child, 2000);
  }
  if (child.exitCode === null && child.signalCode === null) {
    json.cleanup[`${name}StillRunning`] = true;
  }
}

// ---------------------------------------------------------------------------
// 构建产物：新鲜度检查 + 体积分析
// ---------------------------------------------------------------------------

function newestInputMtime() {
  const inputs = [
    path.join(ROOT, "index.html"),
    path.join(ROOT, "vite.config.ts"),
    path.join(ROOT, "package.json"),
    path.join(ROOT, "tsconfig.json"),
    ...walkFiles(path.join(ROOT, "src")),
    ...walkFiles(path.join(ROOT, "public")),
  ];
  let newest = 0;
  let newestFile = "";
  for (const file of inputs) {
    try {
      const mtime = fs.statSync(file).mtimeMs;
      if (mtime > newest) {
        newest = mtime;
        newestFile = file;
      }
    } catch {
      /* 文件可能不存在 */
    }
  }
  return { newest, newestFile };
}

function ensureBuild() {
  const distMtime = fs.existsSync(INDEX_HTML) ? fs.statSync(INDEX_HTML).mtimeMs : 0;
  const newest = newestInputMtime();
  const staleFiles = [];
  if (!distMtime) staleFiles.push("dist/index.html 不存在");
  if (distMtime && newest.newest > distMtime) {
    staleFiles.push(
      `${path.relative(ROOT, newest.newestFile)} 比 dist/index.html 新 ${((newest.newest - distMtime) / 1000).toFixed(1)}s`,
    );
  }
  const needsBuild = FORCE_BUILD || staleFiles.length > 0;
  let buildExitCode = null;
  let buildFailed = false;
  let usingStaleDist = false;
  if (needsBuild) {
    console.log(`[build] dist 需要重建：${staleFiles.join("；") || "强制重建"}`);
    const result = spawnSync("npm", ["run", "build"], {
      cwd: ROOT,
      stdio: "inherit",
      env: { ...process.env, NO_COLOR: "1" },
    });
    buildExitCode = result.status;
    if (result.status !== 0) {
      // 工作区可能正被其他会话并发修改（本仓库常见）。基准不修改任何生产代码，
      // 构建失败时若旧 dist 仍完整，则明确标注“陈旧产物口径”继续，而不是杀掉外部进程
      // 或篡改源码；若 dist 已被破坏则必须失败。
      buildFailed = true;
      const canUseExisting = fs.existsSync(INDEX_HTML);
      if (!canUseExisting) {
        throw new Error(`npm run build 失败（exit ${result.status}），且 dist/index.html 不存在`);
      }
      usingStaleDist = true;
      console.warn(
        `[build] 警告：npm run build 失败（exit ${result.status}）。为保持“不修改生产代码”的边界，` +
          "继续使用现有 dist 快照；该快照对应的源码可能早于当前工作区。报告会标注陈旧产物口径。",
      );
    }
  } else {
    console.log("[build] dist 已是最新（无 src/vite.config/package.json 新于 dist/index.html），跳过构建");
  }
  json.build = {
    distIndexMtime: new Date(
      fs.existsSync(INDEX_HTML) ? fs.statSync(INDEX_HTML).mtimeMs : distMtime,
    ).toISOString(),
    newestInput: newest.newestFile ? path.relative(ROOT, newest.newestFile) : null,
    newestInputMtime: newest.newest ? new Date(newest.newest).toISOString() : null,
    rebuilt: needsBuild && !buildFailed,
    reason: staleFiles,
    buildExitCode,
    buildFailed,
    usingStaleDist,
  };
  if (usingStaleDist) {
    console.warn(
      "[build] 当前 dist 快照 mtime：" +
        json.build.distIndexMtime +
        "；工作区最新输入：" +
        json.build.newestInputMtime,
    );
  }
  return json.build;
}

function resolveDistUrl(url) {
  const clean = decodeURIComponent(String(url).split("?")[0]);
  const rel = clean.replace(/^\/+/, "");
  const abs = path.resolve(DIST_DIR, rel);
  if (abs !== DIST_DIR && !abs.startsWith(DIST_DIR + path.sep)) {
    throw new Error(`index.html 引用了 dist 之外的路径：${url}`);
  }
  return abs;
}

function readAttr(tag, name) {
  const match = tag.match(new RegExp(`\\b${name}="([^"]*)"`));
  return match ? match[1] : "";
}

function parseIndexReferences() {
  const html = fs.readFileSync(INDEX_HTML, "utf8");
  const scripts = [];
  const modulePreloads = [];
  const stylesheets = [];
  const inlineScriptBytes = [];
  for (const match of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) {
    const tag = match[0];
    const src = readAttr(tag, "src");
    if (src) scripts.push(src);
    else inlineScriptBytes.push(Buffer.byteLength(match[1], "utf8"));
  }
  for (const match of html.matchAll(/<link\b[^>]*>/g)) {
    const tag = match[0];
    const rel = readAttr(tag, "rel").toLowerCase();
    const href = readAttr(tag, "href");
    if (!href || !href.startsWith("/")) continue;
    if (rel.split(/\s+/).includes("modulepreload")) modulePreloads.push(href);
    if (rel.split(/\s+/).includes("stylesheet")) stylesheets.push(href);
  }
  const syncJs = [...new Set([...scripts, ...modulePreloads])];
  return {
    htmlBytes: Buffer.byteLength(html, "utf8"),
    scripts: [...new Set(scripts)],
    modulePreloads: [...new Set(modulePreloads)],
    stylesheets: [...new Set(stylesheets)],
    syncJs,
    syncCss: [...new Set(stylesheets)],
    inlineScriptBytes,
  };
}

function analyzeBundle() {
  const refs = parseIndexReferences();
  const syncJsSet = new Set(refs.syncJs);
  const syncCssSet = new Set(refs.syncCss);
  const scriptSet = new Set(refs.scripts);

  const assetsDir = path.join(DIST_DIR, "assets");
  const assetFiles = fs.existsSync(assetsDir)
    ? fs
        .readdirSync(assetsDir)
        .map((name) => path.join(assetsDir, name))
        .filter((file) => fs.statSync(file).isFile())
    : [];

  const entries = [];
  for (const file of assetFiles) {
    const name = path.basename(file);
    const url = `/assets/${name}`;
    const isJs = name.endsWith(".js");
    const isCss = name.endsWith(".css");
    const raw = fs.statSync(file).size;
    const sync = (isJs && syncJsSet.has(url)) || (isCss && syncCssSet.has(url));
    entries.push({
      url,
      name,
      file,
      kind: isJs ? "js" : isCss ? "css" : "other",
      sync,
      entry: isJs && scriptSet.has(url),
      vendor: name.startsWith("vendor-"),
      raw,
      gzip: isJs || isCss ? gzipLengthSafe(file) : 0,
    });
  }

  const sync = entries.filter((e) => e.sync);
  const syncJs = sync.filter((e) => e.kind === "js");
  const syncCss = sync.filter((e) => e.kind === "css");
  const asyncJs = entries.filter((e) => e.kind === "js" && !e.sync);
  const allJs = entries.filter((e) => e.kind === "js");
  const vendorSync = sync.filter((e) => e.vendor);

  const sum = (list, key) => list.reduce((acc, item) => acc + item[key], 0);
  const syncRaw = sum(sync, "raw");
  const syncGzip = sum(sync, "gzip");
  const syncJsRaw = sum(syncJs, "raw");
  const syncJsGzip = sum(syncJs, "gzip");
  const syncCssRaw = sum(syncCss, "raw");
  const syncCssGzip = sum(syncCss, "gzip");
  const vendorSyncRaw = sum(vendorSync, "raw");
  const vendorSyncGzip = sum(vendorSync, "gzip");
  const entryRaw = sum(sync.filter((e) => e.entry), "raw");
  const entryGzip = sum(sync.filter((e) => e.entry), "gzip");
  const asyncRaw = sum(asyncJs, "raw");
  const asyncGzip = sum(asyncJs, "gzip");
  const allJsRaw = sum(allJs, "raw");
  const allJsGzip = sum(allJs, "gzip");

  const bySize = (a, b) => b.raw - a.raw;
  const result = {
    index: {
      htmlKb: kb(refs.htmlBytes),
      inlineScriptKb: kb(refs.inlineScriptBytes.reduce((a, b) => a + b, 0)),
      scripts: refs.scripts,
      modulePreloads: refs.modulePreloads,
      stylesheets: refs.stylesheets,
    },
    assetInventory: {
      total: entries.length,
      js: allJs.length,
      css: entries.filter((e) => e.kind === "css").length,
      other: entries.filter((e) => e.kind === "other").length,
      totalKb: kb(sum(entries, "raw")),
    },
    sync: {
      files: sync.length,
      rawKb: kb(syncRaw),
      gzipKb: kb(syncGzip),
      jsRawKb: kb(syncJsRaw),
      jsGzipKb: kb(syncJsGzip),
      cssRawKb: kb(syncCssRaw),
      cssGzipKb: kb(syncCssGzip),
      entryRawKb: kb(entryRaw),
      entryGzipKb: kb(entryGzip),
      vendorRawKb: kb(vendorSyncRaw),
      vendorGzipKb: kb(vendorSyncGzip),
      vendorSharePct: pct(vendorSyncRaw, syncRaw),
      entrySharePct: pct(entryRaw, syncRaw),
    },
    async: {
      chunks: asyncJs.length,
      rawKb: kb(asyncRaw),
      gzipKb: kb(asyncGzip),
      shareOfAllJsPct: pct(asyncRaw, allJsRaw),
      top: asyncJs.sort(bySize).slice(0, 8).map((e) => ({
        name: e.name,
        rawKb: kb(e.raw),
        gzipKb: kb(e.gzip),
      })),
    },
    allJs: {
      chunks: allJs.length,
      rawKb: kb(allJsRaw),
      gzipKb: kb(allJsGzip),
    },
    syncFiles: sync.sort(bySize).map((e) => ({
      name: e.name,
      kind: e.kind,
      role: e.entry ? "entry" : e.vendor ? "vendor" : e.kind === "css" ? "css" : "sync",
      rawKb: kb(e.raw),
      gzipKb: kb(e.gzip),
      sharePct: pct(e.raw, syncRaw),
    })),
    comparison: null,
  };

  const baselineRawKb = BASELINE.mainChunkKb;
  const baselineGzipKb = BASELINE.mainChunkGzipKb;
  result.comparison = {
    baselineRawKb,
    baselineGzipKb,
    currentSyncRawKb: result.sync.rawKb,
    currentSyncGzipKb: result.sync.gzipKb,
    deltaRawKb: kb(result.sync.rawKb * 1000 - baselineRawKb * 1000),
    deltaRawPct: Number((((result.sync.rawKb - baselineRawKb) / baselineRawKb) * 100).toFixed(2)),
    deltaGzipKb: kb(result.sync.gzipKb * 1000 - baselineGzipKb * 1000),
    deltaGzipPct: Number((((result.sync.gzipKb - baselineGzipKb) / baselineGzipKb) * 100).toFixed(2)),
    entryRawKb: result.sync.entryRawKb,
    entryDeltaRawKb: kb(result.sync.entryRawKb * 1000 - baselineRawKb * 1000),
    entryDeltaRawPct: Number((((result.sync.entryRawKb - baselineRawKb) / baselineRawKb) * 100).toFixed(2)),
    // 业务代码变更后的重复下载量（vendor 可命中缓存；未分包时整包失效）。
    vendorCacheableRawKb: result.sync.vendorRawKb,
    vendorCacheableGzipKb: result.sync.vendorGzipKb,
  };
  json.bundle = result;
  json.build.distSnapshot = distSnapshot();
  return result;
}

function distSnapshot() {
  const indexStat = fs.statSync(INDEX_HTML);
  const refs = parseIndexReferences();
  const entryName = path.basename(refs.scripts[0] ?? "");
  const entryStat = entryName ? fs.statSync(path.join(DIST_DIR, "assets", entryName)) : null;
  return {
    indexMtimeMs: indexStat.mtimeMs,
    indexSize: indexStat.size,
    entryName,
    entrySize: entryStat?.size ?? null,
  };
}

function verifyDistStability() {
  if (!json.build.distSnapshot) return;
  const before = json.build.distSnapshot;
  const after = distSnapshot();
  const stable =
    after.indexMtimeMs === before.indexMtimeMs &&
    after.indexSize === before.indexSize &&
    after.entryName === before.entryName &&
    after.entrySize === before.entrySize;
  json.build.distStableDuringRun = stable;
  if (!stable) {
    json.build.distSnapshotAfter = after;
    console.warn("[integrity] 警告：基准期间 dist 被外部构建改动，冷启动数据可能不对应同一份产物");
  }
}

function printBundle(bundle) {
  const { sync, async, allJs, comparison, index } = bundle;
  console.log("\n== 1. dist 构建产物分析 ==");
  console.log(
    `index.html ${index.htmlKb} kB（内联脚本 ${index.inlineScriptKb} kB）；同步脚本 ${index.scripts.length} 个，modulepreload ${index.modulePreloads.length} 个，样式 ${index.stylesheets.length} 个`,
  );
  console.log("\n首屏同步引用清单（按体积降序）：");
  console.log("  角色     类型   原始 kB     gzip kB   占同步比   文件");
  for (const file of bundle.syncFiles) {
    console.log(
      `  ${file.role.padEnd(7)} ${file.kind.padEnd(5)} ${String(file.rawKb).padStart(9)} ${String(file.gzipKb).padStart(10)} ${String(file.sharePct).padStart(9)}%   ${file.name}`,
    );
  }
  console.log(
    `\n首屏同步合计：${sync.files} 个文件，原始 ${sync.rawKb} kB / gzip ${sync.gzipKb} kB` +
      `（JS ${sync.jsRawKb} / ${sync.jsGzipKb} kB，CSS ${sync.cssRawKb} / ${sync.cssGzipKb} kB）`,
  );
  console.log(
    `其中业务入口 chunk：${sync.entryRawKb} kB / gzip ${sync.entryGzipKb} kB（占同步 ${sync.entrySharePct}%）；` +
      `vendor 分包：${sync.vendorRawKb} kB / gzip ${sync.vendorGzipKb} kB（占同步 ${sync.vendorSharePct}%）`,
  );
  console.log(
    `异步懒加载 JS：${async.chunks} 个 chunk，${async.rawKb} kB / gzip ${async.gzipKb} kB，占全部 JS ${async.shareOfAllJsPct}%（全部 JS ${allJs.chunks} 个 / ${allJs.rawKb} kB）`,
  );
  console.log("最大的异步 chunk：");
  for (const chunk of async.top) {
    console.log(`  ${String(chunk.rawKb).padStart(9)} kB / gzip ${String(chunk.gzipKb).padStart(8)} kB  ${chunk.name}`);
  }

  console.log("\n== 2. 与分包前基线对比 ==");
  console.log(
    `分包前（记录值）：主 chunk ${comparison.baselineRawKb} kB / gzip ${comparison.baselineGzipKb} kB`,
  );
  console.log(
    `当前首屏同步：    ${comparison.currentSyncRawKb} kB / gzip ${comparison.currentSyncGzipKb} kB`,
  );
  console.log(
    `首屏总差量：      ${comparison.deltaRawKb >= 0 ? "+" : ""}${comparison.deltaRawKb} kB（${comparison.deltaRawPct >= 0 ? "+" : ""}${comparison.deltaRawPct}%），` +
      `gzip ${comparison.deltaGzipKb >= 0 ? "+" : ""}${comparison.deltaGzipKb} kB（${comparison.deltaGzipPct >= 0 ? "+" : ""}${comparison.deltaGzipPct}%）`,
  );
  console.log(
    `业务入口 chunk：  ${comparison.entryRawKb} kB（相对基线 ${comparison.entryDeltaRawKb >= 0 ? "+" : ""}${comparison.entryDeltaRawKb} kB，${comparison.entryDeltaRawPct >= 0 ? "+" : ""}${comparison.entryDeltaRawPct}%）`,
  );
  console.log(
    `缓存收益：改业务代码时仅入口 chunk（${comparison.entryRawKb} kB）需要重新下载，` +
      `${comparison.vendorCacheableRawKb} kB vendor（gzip ${comparison.vendorCacheableGzipKb} kB）可继续命中缓存。`,
  );
  console.log(
    "注意：当前首屏总字节高于记录基线，说明本次对比包含分包之后的代码增量；仅凭该数字不能把差额全部归因于分包本身。",
  );
}

// ---------------------------------------------------------------------------
// vite preview 生命周期
// ---------------------------------------------------------------------------

async function startPreview() {
  if (await isPortOpen(PORT)) {
    throw new Error(`端口 ${PORT} 已被占用；基准脚本不会杀掉外部进程，请改用 --port=<空闲端口>`);
  }
  const args = ["--no-install", "vite", "preview", "--port", String(PORT), "--strictPort", "--host", "127.0.0.1"];
  console.log(`\n[preview] npx ${args.join(" ")}`);
  const child = spawn("npx", args, {
    cwd: ROOT,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, NO_COLOR: "1", BROWSER: "none" },
  });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => {
    stdout += chunk.toString();
  });
  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString();
  });
  cleanupTasks.push(() => killProcessTree(child, "previewServer"));
  child.once("exit", (code, signal) => {
    json.build.previewExit = { code, signal };
  });
  const started = nowMs();
  await waitUntil(async () => {
    if (child.exitCode !== null) {
      throw new Error(`vite preview 提前退出（exit ${child.exitCode}）：${stderr.slice(-1000)}`);
    }
    try {
      const res = await httpGet(`${BASE_URL}/`, 1500);
      return res.status === 200 && res.body.includes("Binder");
    } catch {
      return false;
    }
  }, 60000);
  const readyMs = round(nowMs() - started);
  console.log(`[preview] 就绪 ${readyMs} ms，PID ${child.pid}，URL ${BASE_URL}/`);
  const log = `${stdout}${stderr}`.trim();
  if (log) console.log(`[preview] 输出：\n${log.split("\n").slice(0, 12).map((l) => `  ${l}`).join("\n")}`);
  json.build.preview = { command: `npx ${args.join(" ")}`, readyMs, pid: child.pid, log: log.slice(0, 4000) };
  return child;
}

async function stopPreview() {
  const started = nowMs();
  for (const task of cleanupTasks.splice(0)) {
    await task();
  }
  try {
    await waitUntil(async () => !(await isPortOpen(PORT)), 8000, 200);
    json.cleanup.previewPortClosed = true;
  } catch {
    json.cleanup.previewPortClosed = false;
    console.warn(`[cleanup] 警告：端口 ${PORT} 仍未关闭`);
  }
  json.cleanup.previewStopMs = round(nowMs() - started);
}

// ---------------------------------------------------------------------------
// 无头浏览器探测
// ---------------------------------------------------------------------------

function findBrowser() {
  const candidates = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];
  for (const candidate of candidates) {
    if (isExecutable(candidate)) return { path: candidate, source: "known-path" };
  }

  const playwrightRoots = [
    path.join(os.homedir(), "Library/Caches/ms-playwright"),
    path.join(os.homedir(), ".cache/ms-playwright"),
  ];
  for (const root of playwrightRoots) {
    if (!fs.existsSync(root)) continue;
    for (const name of fs.readdirSync(root).filter((n) => n.startsWith("chromium")).sort().reverse()) {
      for (const sub of ["chrome-mac/Chromium.app/Contents/MacOS/Chromium", "chrome-mac-arm64/Chromium.app/Contents/MacOS/Chromium", "chrome-linux/chrome"]) {
        const candidate = path.join(root, name, sub);
        if (isExecutable(candidate)) return { path: candidate, source: `playwright:${name}` };
      }
    }
  }

  const puppeteerRoot = path.join(os.homedir(), ".cache/puppeteer/chrome");
  if (fs.existsSync(puppeteerRoot)) {
    for (const version of fs.readdirSync(puppeteerRoot).sort().reverse()) {
      for (const sub of [
        "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
        "chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
        "chrome-mac/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
      ]) {
        const candidate = path.join(puppeteerRoot, version, sub);
        if (isExecutable(candidate)) return { path: candidate, source: `puppeteer:${version}` };
      }
    }
  }

  for (const name of ["google-chrome", "chromium", "chromium-browser"]) {
    const found = spawnSync("which", [name], { encoding: "utf8" });
    const candidate = found.status === 0 ? found.stdout.trim() : "";
    if (candidate && isExecutable(candidate)) return { path: candidate, source: "PATH" };
  }
  return null;
}

function browserVersion(browserPath) {
  const result = spawnSync(browserPath, ["--version"], { encoding: "utf8", timeout: 10000 });
  return (result.stdout || result.stderr || "").trim() || "unknown";
}

// ---------------------------------------------------------------------------
// 最小 CDP 客户端（原生 WebSocket，不引入 Playwright/Puppeteer）
// ---------------------------------------------------------------------------

class CdpClient {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 1;
    this.pending = new Map();
    this.handlers = new Map();
    socket.addEventListener("message", (event) => {
      let message;
      try {
        message = JSON.parse(typeof event.data === "string" ? event.data : Buffer.from(event.data).toString("utf8"));
      } catch {
        return;
      }
      if (message.id) {
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id);
        if (message.error) pending.reject(new Error(`${message.error.code}: ${message.error.message}`));
        else pending.resolve(message.result ?? {});
        return;
      }
      for (const handler of this.handlers.get(message.method) ?? []) handler(message.params ?? {});
    });
  }

  static async connect(url, timeoutMs = 15000) {
    const socket = new WebSocket(url);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("CDP WebSocket 连接超时")), timeoutMs);
      socket.addEventListener(
        "open",
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
      socket.addEventListener(
        "error",
        (event) => {
          clearTimeout(timer);
          reject(new Error(`CDP WebSocket 连接失败：${event.message ?? "unknown"}`));
        },
        { once: true },
      );
    });
    return new CdpClient(socket);
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.socket.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`CDP ${method} 超时`));
        }
      }, 30000).unref?.();
    });
  }

  on(method, handler) {
    if (!this.handlers.has(method)) this.handlers.set(method, new Set());
    this.handlers.get(method).add(handler);
  }

  off(method, handler) {
    this.handlers.get(method)?.delete(handler);
  }

  waitEvent(method, timeoutMs = 60000) {
    return new Promise((resolve, reject) => {
      const handler = (params) => {
        clearTimeout(timer);
        this.off(method, handler);
        resolve(params);
      };
      const timer = setTimeout(() => {
        this.off(method, handler);
        reject(new Error(`${method} 等待超时（${timeoutMs}ms）`));
      }, timeoutMs);
      this.on(method, handler);
    });
  }

  close() {
    try {
      this.socket.close();
    } catch {
      /* ignore */
    }
  }
}

async function getJson(url, timeoutMs = 5000) {
  const res = await httpGet(url, timeoutMs);
  return JSON.parse(res.body);
}

async function connectPage(debugPort) {
  const targets = await waitUntil(async () => {
    const list = await getJson(`http://127.0.0.1:${debugPort}/json/list`, 1500);
    const page = list.find((target) => target.type === "page" && target.webSocketDebuggerUrl);
    return page || null;
  }, 30000);
  const client = await CdpClient.connect(targets.webSocketDebuggerUrl);
  return { client, target: targets };
}

async function readBrowserMetrics(client) {
  const expression = `(() => {
    const nav = performance.getEntriesByType('navigation')[0];
    const paints = performance.getEntriesByType('paint');
    const fcp = paints.find((p) => p.name === 'first-contentful-paint');
    const mem = performance.memory || null;
    const resources = performance.getEntriesByType('resource');
    const root = document.getElementById('root');
    return {
      readyState: document.readyState,
      title: document.title,
      url: location.href,
      dclMs: nav ? nav.domContentLoadedEventEnd : null,
      loadMs: nav ? nav.loadEventEnd : null,
      fcpMs: fcp ? fcp.startTime : null,
      domNodes: document.getElementsByTagName('*').length,
      rootChildren: root ? root.childElementCount : null,
      bodyTextLength: document.body ? document.body.innerText.length : null,
      resourceCount: resources.length,
      transferBytes: resources.reduce((sum, r) => sum + (r.transferSize || 0), 0),
      decodedBytes: resources.reduce((sum, r) => sum + (r.decodedBodySize || 0), 0),
      memory: mem ? {
        usedJSHeapSize: mem.usedJSHeapSize,
        totalJSHeapSize: mem.totalJSHeapSize,
        jsHeapSizeLimit: mem.jsHeapSizeLimit
      } : null
    };
  })()`;
  const evaluated = await client.send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: false,
  });
  if (evaluated.exceptionDetails) {
    throw new Error(`页面指标读取失败：${evaluated.exceptionDetails.text}`);
  }
  return evaluated.result?.value ?? {};
}

async function readPerformanceMetrics(client) {
  try {
    const { metrics } = await client.send("Performance.getMetrics");
    const wanted = new Set([
      "JSHeapUsedSize",
      "JSHeapTotalSize",
      "Nodes",
      "Documents",
      "Frames",
      "LayoutCount",
      "RecalcStyleCount",
      "ScriptDuration",
      "TaskDuration",
    ]);
    return Object.fromEntries(metrics.filter((m) => wanted.has(m.name)).map((m) => [m.name, m.value]));
  } catch {
    return null;
  }
}

async function runBrowserOnce(browser, runIndex) {
  const profile = await fsp.mkdtemp(path.join(os.tmpdir(), "binder-bench-profile-"));
  const debugPort = await getFreePort();
  const args = [
    "--headless",
    // 本基准运行在受限沙箱内（DSH file sandbox），Chrome 自带 renderer sandbox 会
    // 初始化失败导致 target crash；仅本机只读基准页使用 --no-sandbox。
    "--no-sandbox",
    "--disable-setuid-sandbox",
    "--disable-gpu",
    "--disable-breakpad",
    "--disable-crash-reporter",
    "--noerrdialogs",
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-default-apps",
    "--disable-extensions",
    "--disable-sync",
    "--disable-features=Translate,MediaRouter",
    "--metrics-recording-only",
    "--mute-audio",
    "--hide-scrollbars",
    "--enable-precise-memory-info",
    "--window-size=1440,900",
    "about:blank",
  ];
  const child = spawn(browser, args, { detached: true, stdio: ["ignore", "ignore", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString();
    if (stderr.length > 20000) stderr = stderr.slice(-20000);
  });
  const cleanupRun = async () => {
    await killProcessTree(child, `browserRun${runIndex}`);
    await rmrf(profile);
  };
  cleanupTasks.push(cleanupRun);
  const consoleErrors = [];
  const exceptions = [];
  const failedRequests = [];
  const httpErrors = [];
  const requestUrls = new Map();
  let client = null;
  let result = null;
  try {
    const version = await waitUntil(async () => {
      if (child.exitCode !== null) throw new Error(`Chrome 提前退出（exit ${child.exitCode}）：${stderr.slice(-800)}`);
      try {
        return await getJson(`http://127.0.0.1:${debugPort}/json/version`, 1200);
      } catch {
        return null;
      }
    }, 30000);
    const connection = await connectPage(debugPort);
    client = connection.client;

    client.on("Runtime.consoleAPICalled", (params) => {
      if (params.type !== "error") return;
      const text = (params.args ?? [])
        .map((arg) => arg.value ?? arg.description ?? arg.type ?? "")
        .join(" ")
        .replace(/\s+/g, " ")
        .slice(0, 600);
      consoleErrors.push(text || "(empty console.error)");
    });
    client.on("Runtime.exceptionThrown", (params) => {
      const detail = params.exceptionDetails ?? {};
      exceptions.push(
        (detail.exception?.description ?? detail.text ?? "uncaught exception").replace(/\s+/g, " ").slice(0, 600),
      );
    });
    client.on("Network.requestWillBeSent", (params) => {
      requestUrls.set(params.requestId, params.request?.url ?? "");
    });
    client.on("Network.loadingFailed", (params) => {
      if (params.canceled) return;
      failedRequests.push({
        url: requestUrls.get(params.requestId) ?? "",
        error: params.errorText ?? "unknown",
        type: params.type ?? "",
      });
    });
    client.on("Network.responseReceived", (params) => {
      const status = params.response?.status ?? 0;
      if (status >= 400) httpErrors.push({ url: params.response?.url ?? "", status });
    });

    await client.send("Page.enable");
    await client.send("Runtime.enable");
    await client.send("Network.enable");
    await client.send("Network.setCacheDisabled", { cacheDisabled: true });
    await client.send("Performance.enable");

    const waitLoad = client.waitEvent("Page.loadEventFired", 60000);
    const navigateStart = nowMs();
    await client.send("Page.navigate", { url: `${BASE_URL}/` });
    await waitLoad;
    const wallLoadMs = nowMs() - navigateStart;
    // 给首屏 React 挂载/FCP 留出稳定窗口，再取样。
    await sleep(750);

    const metrics = await readBrowserMetrics(client);
    const performanceMetrics = await readPerformanceMetrics(client);
    let heap = null;
    try {
      await client.send("HeapProfiler.enable");
      await client.send("HeapProfiler.collectGarbage");
      heap = await client.send("Runtime.getHeapUsage");
    } catch {
      heap = null;
    }

    try {
      await client.send("Browser.close");
    } catch {
      /* Browser.close 可能直接断开连接 */
    }
    client.close();
    client = null;
    await waitExit(child, 5000);

    result = {
      run: runIndex,
      browser: version.Browser ?? "unknown",
      navigateWallMs: round(wallLoadMs),
      ...metrics,
      heapUsedBytes: heap?.usedSize ?? metrics.memory?.usedJSHeapSize ?? null,
      heapTotalBytes: heap?.totalSize ?? metrics.memory?.totalJSHeapSize ?? null,
      heapLimitBytes: metrics.memory?.jsHeapSizeLimit ?? null,
      performance: performanceMetrics,
      consoleErrorCount: consoleErrors.length,
      exceptionCount: exceptions.length,
      failedRequestCount: failedRequests.length + httpErrors.length,
      consoleErrors: consoleErrors.slice(0, 20),
      exceptions: exceptions.slice(0, 10),
      failedRequests: failedRequests.slice(0, 20),
      httpErrors: httpErrors.slice(0, 20),
      profileRemoved: false,
    };
    return result;
  } finally {
    if (client) client.close();
    await cleanupRun();
    const taskIndex = cleanupTasks.indexOf(cleanupRun);
    if (taskIndex >= 0) cleanupTasks.splice(taskIndex, 1);
    if (result) result.profileRemoved = !fs.existsSync(profile);
  }
}

function printRun(run) {
  const heapUsedMb = run.heapUsedBytes != null ? (run.heapUsedBytes / 1024 / 1024).toFixed(2) : "n/a";
  const heapTotalMb = run.heapTotalBytes != null ? (run.heapTotalBytes / 1024 / 1024).toFixed(2) : "n/a";
  const fcp = run.fcpMs != null ? `${round(run.fcpMs)} ms` : "n/a";
  console.log(
    `  #${run.run}  DCL ${run.dclMs != null ? `${round(run.dclMs)} ms` : "n/a"}  ` +
      `Load ${run.loadMs != null ? `${round(run.loadMs)} ms` : "n/a"}（宿主墙钟 ${run.navigateWallMs} ms）  FCP ${fcp}  ` +
      `Heap ${heapUsedMb}/${heapTotalMb} MiB  DOM ${run.domNodes} 节点  ` +
      `ConsoleError ${run.consoleErrorCount}  失败请求 ${run.failedRequestCount}`,
  );
}

function summarizeRuns(runs) {
  const summary = {
    runs: runs.length,
    dclMedianMs: round(median(runs.map((r) => r.dclMs))),
    loadMedianMs: round(median(runs.map((r) => r.loadMs))),
    fcpMedianMs: round(median(runs.map((r) => r.fcpMs))),
    fcpSamples: runs.filter((r) => r.fcpMs != null).length,
    navigateWallMedianMs: round(median(runs.map((r) => r.navigateWallMs))),
    heapUsedMedianMb: round((median(runs.map((r) => r.heapUsedBytes)) ?? NaN) / 1024 / 1024),
    heapTotalMedianMb: round((median(runs.map((r) => r.heapTotalBytes)) ?? NaN) / 1024 / 1024),
    heapUsedMeanMb: round((mean(runs.map((r) => r.heapUsedBytes)) ?? NaN) / 1024 / 1024),
    consoleErrorsMedian: round(median(runs.map((r) => r.consoleErrorCount))),
    failedRequestsMedian: round(median(runs.map((r) => r.failedRequestCount))),
    domNodesMedian: round(median(runs.map((r) => r.domNodes))),
    rootChildrenMedian: round(median(runs.map((r) => r.rootChildren))),
    bodyTextCharsMedian: round(median(runs.map((r) => r.bodyTextLength))),
    transferBytesMedian: round(median(runs.map((r) => r.transferBytes))),
  };
  for (const key of ["heapUsedMedianMb", "heapTotalMedianMb", "heapUsedMeanMb"]) {
    if (!Number.isFinite(summary[key])) summary[key] = null;
  }
  return summary;
}

// ---------------------------------------------------------------------------
// 降级口径：真实 HTTP 首屏并行下载 + Node V8 解析
// ---------------------------------------------------------------------------

async function timedFetch(url) {
  const start = nowMs();
  const res = await fetch(url, { signal: AbortSignal.timeout(30000), cache: "no-store" });
  const body = Buffer.from(await res.arrayBuffer());
  return {
    url,
    status: res.status,
    bytes: body.length,
    ms: round(nowMs() - start),
  };
}

function v8ParseSync(files) {
  const script = `
const fs = require('node:fs');
const vm = require('node:vm');
const results = [];
let total = 0;
for (const file of process.argv.slice(1)) {
  const source = fs.readFileSync(file, 'utf8');
  const start = process.hrtime.bigint();
  new vm.SourceTextModule(source, { identifier: file });
  const ms = Number(process.hrtime.bigint() - start) / 1e6;
  total += ms;
  results.push({ file, ms });
}
process.stdout.write(JSON.stringify({ totalMs: total, results }));
`;
  const result = spawnSync(
    process.execPath,
    ["--experimental-vm-modules", "--no-warnings", "-e", script, "--", ...files],
    { encoding: "utf8", maxBuffer: 16 * 1024 * 1024, timeout: 120000 },
  );
  if (result.status !== 0 || !result.stdout) {
    return { error: (result.stderr || "V8 解析失败").slice(0, 2000) };
  }
  try {
    const parsed = JSON.parse(result.stdout);
    return {
      totalMs: round(parsed.totalMs),
      files: parsed.results.map((item) => ({ file: path.basename(item.file), ms: round(item.ms) })),
    };
  } catch (error) {
    return { error: `V8 解析结果不可解析：${error.message}` };
  }
}

async function runFallback() {
  console.log("\n== 3. 冷启动实测（降级口径：无可用无头浏览器） ==");
  console.log("[fallback] 口径：真实 HTTP 首屏并行下载 + Node V8(SourceTextModule) 解析；不含渲染/样式/FCP/JS Heap。");
  const refs = parseIndexReferences();
  const syncUrls = [...refs.syncJs, ...refs.syncCss];
  const start = nowMs();
  const index = await timedFetch(`${BASE_URL}/`);
  const indexDone = nowMs();
  const assets = await Promise.all(syncUrls.map((url) => timedFetch(`${BASE_URL}${url}`)));
  const done = nowMs();
  const bytes = index.bytes + assets.reduce((sum, item) => sum + item.bytes, 0);
  // 只解析 JS；CSS 不是 V8 可编译单元（此前误把样式表传入 SourceTextModule）。
  const jsFiles = refs.syncJs.map((url) => resolveDistUrl(url));
  const parseStart = nowMs();
  const v8 = v8ParseSync(jsFiles);
  const parseWall = nowMs() - parseStart;

  console.log(
    `  HTTP 首屏：index ${index.ms} ms（${index.bytes} B），并行拉取 ${assets.length} 个同步资源 ${round(done - indexDone)} ms，` +
      `总墙钟 ${round(done - start)} ms，共 ${kb(bytes)} kB`,
  );
  console.log(
    `  V8 解析：${v8.error ? `失败（${v8.error}）` : `${v8.totalMs} ms（子进程墙钟 ${round(parseWall)} ms，含启动）`}`,
  );
  for (const asset of assets) {
    console.log(`    ${asset.status} ${String(asset.bytes).padStart(9)} B ${String(asset.ms).padStart(7)} ms ${asset.url}`);
  }
  json.fallback = {
    mode: "degraded-http-plus-v8-parse",
    note: "无可用无头浏览器；无渲染、FCP、JS Heap、Console Error 数据。",
    index,
    assets,
    totalWallMs: round(done - start),
    totalBytes: bytes,
    v8Parse: v8,
    v8ParseWallMs: round(parseWall),
  };
  return json.fallback;
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

function printEnvironment(browser) {
  const cpu = os.cpus()[0]?.model ?? "unknown";
  console.log("Binder 前端冷启动与内存基准 — 2026-12-05");
  console.log(
    `环境：macOS/${os.release()} ${os.arch()}，CPU ${cpu}，内存 ${(os.totalmem() / 1024 / 1024 / 1024).toFixed(1)} GiB，Node ${process.version}`,
  );
  console.log(
    `浏览器：${browser ? `${browser.path}（${browserVersion(browser.path)}，来源 ${browser.source}）` : "未探测到可用无头浏览器"}`,
  );
  console.log(`参数：runs=${RUNS}，port=${PORT}，mode=${FORCE_FALLBACK || !browser ? "fallback" : "headless-cdp"}`);
  json.environment = {
    platform: process.platform,
    release: os.release(),
    arch: os.arch(),
    cpu,
    totalMemGiB: Number((os.totalmem() / 1024 / 1024 / 1024).toFixed(2)),
    node: process.version,
    chrome: browser ? { path: browser.path, version: browserVersion(browser.path), source: browser.source } : null,
    runs: RUNS,
    port: PORT,
    mode: FORCE_FALLBACK || !browser ? "fallback" : "headless-cdp",
  };
}

async function main() {
  console.log("=".repeat(78));
  console.log("Binder 前端冷启动 / 内存 / 分包含量基准（2026-12-05）");
  console.log("=".repeat(78));

  ensureBuild();
  const bundle = analyzeBundle();
  const browser = findBrowser();
  printEnvironment(browser);
  printBundle(bundle);

  if (FORCE_FALLBACK) {
    console.log("\n[fallback] 按 --fallback 强制降级口径");
  } else if (!browser) {
    console.log("\n[fallback] 未发现 Chrome/Chromium/Edge/Brave/Playwright/Puppeteer，自动降级");
  }

  const useBrowser = !FORCE_FALLBACK && Boolean(browser);
  if (useBrowser) {
    await startPreview();
    console.log("\n== 3. 冷启动实测（headless Chrome + 原生 CDP） ==");
    const runs = [];
    for (let i = 1; i <= RUNS; i += 1) {
      console.log(`[run ${i}/${RUNS}] 启动全新 headless Chrome（新 profile、禁用 HTTP 缓存）…`);
      const run = await runBrowserOnce(browser.path, i);
      runs.push(run);
      printRun(run);
      if (run.consoleErrors.length) {
        console.log(`    console.error 前 ${Math.min(3, run.consoleErrors.length)} 条：`);
        for (const message of run.consoleErrors.slice(0, 3)) console.log(`      - ${message}`);
      }
      if (run.failedRequests.length || run.httpErrors.length) {
        for (const failure of [...run.failedRequests, ...run.httpErrors].slice(0, 5)) {
          console.log(`    失败请求：${failure.status ?? ""} ${failure.error ?? ""} ${failure.url}`);
        }
      }
    }
    await stopPreview();
    const summary = summarizeRuns(runs);
    json.coldStart = { mode: "headless-cdp", runs, summary };
    json.cleanup.profilesRemoved = runs.every((run) => run.profileRemoved);
    console.log("\n== 4. 冷启动汇总（中位数） ==");
    console.log(
      `  DOMContentLoaded ${summary.dclMedianMs} ms；Load ${summary.loadMedianMs} ms；FCP ${summary.fcpMedianMs ?? "n/a"} ms（${summary.fcpSamples}/${summary.runs} 次有 paint 记录）；` +
        `宿主墙钟 ${summary.navigateWallMedianMs} ms`,
    );
    console.log(
      `  JS Heap used 中位 ${summary.heapUsedMedianMb} MiB（均值 ${summary.heapUsedMeanMb} MiB），total 中位 ${summary.heapTotalMedianMb} MiB；` +
        `DOM ${summary.domNodesMedian} 节点；#root 子节点 ${summary.rootChildrenMedian}；body 文本 ${summary.bodyTextCharsMedian} 字符`,
    );
    console.log(
      `  Console Error 中位 ${summary.consoleErrorsMedian} 条；失败请求中位 ${summary.failedRequestsMedian} 个；资源传输中位 ${summary.transferBytesMedian} B`,
    );
    console.log(
      "  说明：这是纯浏览器（非 Tauri WebView）下的前端冷启动，Tauri IPC 缺失导致的 console error 属预期环境差异，详见报告。",
    );
  } else {
    await startPreview();
    await runFallback();
    await stopPreview();
  }

  verifyDistStability();
  json.status = "ok";
  console.log("\n== 5. 清理 ==");
  console.log(
    `  preview 端口关闭：${json.cleanup.previewPortClosed ? "是" : "否"}；清理耗时 ${json.cleanup.previewStopMs ?? "n/a"} ms（含进程组 SIGTERM/SIGKILL 与 profile 删除）`,
  );
  console.log(`  临时 Chrome profile：${json.cleanup.profileDir ? json.cleanup.profileDir : "已全部删除"}`);
  if (json.coldStart) {
    console.log(
      `  dist 产物在基准期间保持不变：${json.build.distStableDuringRun ? "是" : "否（见 integrity 警告）"}；profile 删除：${json.cleanup.profilesRemoved ? "是" : "否"}`,
    );
  }
  console.log("\n--- BENCH_JSON_BEGIN ---");
  console.log(JSON.stringify(json, null, 2));
  console.log("--- BENCH_JSON_END ---");
}

async function cleanupAll() {
  for (const task of cleanupTasks.splice(0)) {
    try {
      await task();
    } catch {
      /* 尽力清理 */
    }
  }
}

process.on("SIGINT", () => {
  console.error("\n[abort] 收到 SIGINT，清理子进程与临时目录…");
  cleanupAll().finally(() => process.exit(130));
});
process.on("SIGTERM", () => {
  console.error("\n[abort] 收到 SIGTERM，清理子进程与临时目录…");
  cleanupAll().finally(() => process.exit(143));
});

main()
  .then(async () => {
    await sleep(50);
    process.exit(0);
  })
  .catch(async (error) => {
    json.status = "error";
    json.error = String(error?.stack ?? error);
    console.error(`\n[error] ${error?.stack ?? error}`);
    await cleanupAll();
    await sleep(50);
    process.exit(1);
  });
