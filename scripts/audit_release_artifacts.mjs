#!/usr/bin/env node
/**
 * 轻量发布产物安全扫描脚本（SYS-AG-AUD-P0）
 *
 * 只读扫描：
 * 1. dist/ 下的 .js / .mjs / .html 产物不得包含开发期全局符号（__bdocxBench / __bdocxTiming / runLoadBench）
 * 2. src-tauri/tauri.conf.json 中 app.security.csp 必须非空且不得包含 unsafe-eval / http://localhost / ws://localhost
 *
 * 输出 JSON 报告；通过退出码 0，失败退出码 1。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const DIST_DIR = path.join(ROOT, 'dist');
const TAURI_CONF_PATH = path.join(ROOT, 'src-tauri', 'tauri.conf.json');

const FORBIDDEN_DIST_TOKENS = [
  '__bdocxBench',
  '__bdocxTiming',
  'runLoadBench',
  '__BINDER_E2E_',
];

const FORBIDDEN_CSP_TOKENS = [
  'unsafe-eval',
  'http://localhost',
  'ws://localhost',
];

const SCANNED_EXTS = new Set(['.js', '.mjs', '.html']);

function walkFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, out);
    } else if (entry.isFile() && SCANNED_EXTS.has(path.extname(entry.name))) {
      out.push(full);
    }
  }
  return out;
}

function scanDistArtifacts() {
  const findings = [];
  if (!fs.existsSync(DIST_DIR)) {
    findings.push({
      check: 'dist_exists',
      message: 'dist/ 目录不存在，请先执行 npm run build',
    });
    return { scanned_files: 0, findings };
  }

  const files = walkFiles(DIST_DIR);
  if (files.length === 0) {
    findings.push({
      check: 'dist_non_empty',
      message: 'dist/ 下未找到任何 .js / .mjs / .html 产物',
    });
    return { scanned_files: 0, findings };
  }

  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    const rel = path.relative(ROOT, file);
    for (const token of FORBIDDEN_DIST_TOKENS) {
      if (content.includes(token)) {
        findings.push({
          check: 'forbidden_dev_global',
          file: rel,
          token,
          message: `发布产物 ${rel} 包含禁止的开发期符号 ${token}`,
        });
      }
    }
  }

  return { scanned_files: files.length, findings };
}

function scanTauriCsp() {
  const findings = [];
  if (!fs.existsSync(TAURI_CONF_PATH)) {
    findings.push({
      check: 'tauri_conf_exists',
      message: 'src-tauri/tauri.conf.json 不存在',
    });
    return { csp_present: false, findings };
  }

  let conf;
  try {
    conf = JSON.parse(fs.readFileSync(TAURI_CONF_PATH, 'utf8'));
  } catch (err) {
    findings.push({
      check: 'tauri_conf_parse',
      message: `无法解析 src-tauri/tauri.conf.json: ${err instanceof Error ? err.message : String(err)}`,
    });
    return { csp_present: false, findings };
  }

  const csp = conf?.app?.security?.csp;
  if (typeof csp !== 'string' || csp.trim().length === 0) {
    findings.push({
      check: 'csp_non_empty',
      message: 'app.security.csp 必须为非空字符串',
    });
    return { csp_present: false, findings };
  }

  const lower = csp.toLowerCase();
  for (const token of FORBIDDEN_CSP_TOKENS) {
    if (lower.includes(token)) {
      findings.push({
        check: 'csp_forbidden_token',
        token,
        message: `app.security.csp 包含禁止项 ${token}`,
      });
    }
  }

  return { csp_present: true, csp_length: csp.length, findings };
}

const distResult = scanDistArtifacts();
const cspResult = scanTauriCsp();
const allFindings = [...distResult.findings, ...cspResult.findings];

const report = {
  ok: allFindings.length === 0,
  dist: {
    scanned_files: distResult.scanned_files,
    forbidden_tokens: FORBIDDEN_DIST_TOKENS,
    findings_count: distResult.findings.length,
  },
  tauri_csp: {
    csp_present: cspResult.csp_present,
    csp_length: cspResult.csp_length ?? 0,
    forbidden_tokens: FORBIDDEN_CSP_TOKENS,
    findings_count: cspResult.findings.length,
  },
  findings: allFindings,
};

console.log(JSON.stringify(report, null, 2));
process.exit(report.ok ? 0 : 1);
