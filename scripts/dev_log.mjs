#!/usr/bin/env node
/**
 * 开发期 Agent 双轨日志只读检索工具（供开发者与 AI 编码助手自动读取）。
 *
 * 默认读取 `/tmp/binder-dev-logs/latest/trace.jsonl` 与 `model-io.jsonl`
 * （可通过 `--dir <path>` 或 `BINDER_DEV_LOG_DIR` 覆盖）。
 *
 * 用法示例：
 *   npm run dev:log -- --last-turn
 *   npm run dev:log -- --turn <id前缀> --errors
 *   npm run dev:log -- --turn <id前缀> --io
 *   npm run dev:log -- --check-gaps
 *   npm run dev:log -- --tail 30
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function parseArgs(argv) {
  const opts = {
    dir: process.env.BINDER_DEV_LOG_DIR || path.join(os.tmpdir(), "binder-dev-logs", "latest"),
    lastTurn: false,
    turn: null,
    round: null,
    errors: false,
    io: false,
    checkGaps: false,
    tail: null,
    json: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dir" && argv[i + 1]) {
      opts.dir = argv[++i];
    } else if (arg === "--last-turn") {
      opts.lastTurn = true;
    } else if (arg === "--turn" && argv[i + 1]) {
      opts.turn = argv[++i];
    } else if (arg === "--round" && argv[i + 1]) {
      opts.round = Number(argv[++i]);
    } else if (arg === "--errors") {
      opts.errors = true;
    } else if (arg === "--io") {
      opts.io = true;
    } else if (arg === "--check-gaps") {
      opts.checkGaps = true;
    } else if (arg === "--tail" && argv[i + 1]) {
      opts.tail = Number(argv[++i]);
    } else if (arg === "--json") {
      opts.json = true;
    }
  }
  return opts;
}

function readJsonl(filePath) {
  if (!fs.existsSync(filePath)) return [];
  const raw = fs.readFileSync(filePath, "utf8");
  const records = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      records.push(JSON.parse(trimmed));
    } catch {
      records.push({ parseError: true, raw: trimmed.slice(0, 200) });
    }
  }
  return records;
}

function formatLine(entry) {
  const d = new Date(entry.tsMs || 0);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  const ss = String(d.getUTCSeconds()).padStart(2, "0");
  const ms = String(d.getUTCMilliseconds()).padStart(3, "0");
  const trace = entry.traceId ? `[t:${String(entry.traceId).slice(0, 8)}]` : "";
  const round = typeof entry.roundIndex === "number" ? `[r${entry.roundIndex}]` : "";
  const lvl = entry.level === "ERROR" || entry.level === "WARN" ? `[${entry.level}]` : "";
  const ref = entry.payloadRef ? ` (io:${entry.payloadRef.recordId.slice(0, 8)})` : "";
  return `[${hh}:${mm}:${ss}.${ms}][${entry.source}][#${entry.seq}]${trace}${round}[${entry.layer}]${lvl} ${entry.event} | ${entry.summary}${ref}`;
}

function checkGaps(entries) {
  let prev = null;
  const gaps = [];
  const duplicates = [];
  const seen = new Set();
  for (const entry of entries) {
    if (typeof entry.seq !== "number") continue;
    if (seen.has(entry.seq)) {
      duplicates.push(entry.seq);
    }
    seen.add(entry.seq);
    if (prev !== null && entry.seq !== prev + 1) {
      gaps.push({ expected: prev + 1, actual: entry.seq });
    }
    prev = entry.seq;
  }
  return { total: entries.length, gaps, duplicates };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const resolvedDir = fs.existsSync(opts.dir) ? fs.realpathSync(opts.dir) : opts.dir;
  const tracePath = path.join(resolvedDir, "trace.jsonl");
  const modelIoPath = path.join(resolvedDir, "model-io.jsonl");

  const entries = readJsonl(tracePath);
  if (entries.length === 0) {
    console.log(`[dev:log] 未找到日志记录: ${tracePath}`);
    process.exit(0);
  }

  if (opts.checkGaps) {
    const report = checkGaps(entries);
    console.log(JSON.stringify({ tracePath, ...report }, null, 2));
    process.exit(report.gaps.length > 0 || report.duplicates.length > 0 ? 1 : 0);
  }

  let filtered = entries;
  if (opts.lastTurn && !opts.turn) {
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      if (entries[i].traceId) {
        opts.turn = entries[i].traceId;
        break;
      }
    }
  }
  if (opts.turn) {
    filtered = filtered.filter((e) => e.traceId && String(e.traceId).startsWith(opts.turn));
  }
  if (opts.round !== null && !Number.isNaN(opts.round)) {
    filtered = filtered.filter((e) => e.roundIndex === opts.round);
  }
  if (opts.errors) {
    filtered = filtered.filter((e) => e.level === "ERROR" || e.level === "WARN");
  }
  if (opts.tail !== null && !Number.isNaN(opts.tail)) {
    filtered = filtered.slice(-opts.tail);
  }

  let ioRecords = [];
  if (opts.io) {
    const wantedIds = new Set(
      filtered.map((e) => e.payloadRef?.recordId).filter(Boolean),
    );
    const allIo = readJsonl(modelIoPath);
    ioRecords = wantedIds.size > 0
      ? allIo.filter((r) => wantedIds.has(r.record_id))
      : allIo.filter((r) => !opts.turn || (r.turn_id && String(r.turn_id).startsWith(opts.turn)));
  }

  if (opts.json) {
    console.log(JSON.stringify({ tracePath, count: filtered.length, entries: filtered, ioRecords }, null, 2));
    return;
  }

  console.log(`# trace=${tracePath} (matched=${filtered.length}/${entries.length})`);
  for (const entry of filtered) {
    console.log(formatLine(entry));
  }
  if (opts.io) {
    console.log(`\n# model-io=${modelIoPath} (matched=${ioRecords.length})`);
    for (const rec of ioRecords) {
      console.log(JSON.stringify(rec, null, 2));
    }
  }
}

main();
