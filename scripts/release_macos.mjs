#!/usr/bin/env node
/**
 * W-05：macOS 打包、签名、公证与自动更新发布编排。
 *
 * 设计目标：
 *   1. 默认进入 dry-run 安全模式：没有 Apple Developer 证书也能完整跑通，
 *      只校验环境契约、探测工具链，并在仓库外的输出目录生成可校验的
 *      Tauri v2 自动更新清单（latest.json）与发布校验单（SHA256SUMS.txt）。
 *   2. 真实发布必须显式 --execute，并串联：
 *      npm run tauri build -> codesign -> notarytool submit --wait
 *      -> stapler staple -> spctl 验收 -> latest.json / SHA256SUMS.txt。
 *   3. 不修改任何业务源码或依赖；脚本只读取 tauri.conf.json 的版本与产品名。
 *
 * 边界：
 *   - 输出目录不允许位于仓库内部，避免 dry-run 或发布过程污染工作树。
 *   - 证书身份只从 APPLE_SIGNING_IDENTITY 读取，脚本与配置都不硬编码证书指纹。
 *   - 自动更新清单只生成，不负责客户端 updater 插件接线（另立任务）。
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_TARGET = 'aarch64-apple-darwin';
export const ALLOWED_TARGETS = Object.freeze(['aarch64-apple-darwin', 'universal-apple-darwin']);
export const API_KEY_ENV = Object.freeze([
  'APPLE_API_KEY',
  'APPLE_API_ISSUER',
  'APPLE_API_KEY_PATH',
]);
export const APPLE_ID_ENV = Object.freeze(['APPLE_ID', 'APPLE_PASSWORD', 'APPLE_TEAM_ID']);
export const REQUIRED_TOOLS = Object.freeze([
  { name: 'xcrun', purpose: 'notarytool 提交公证 / stapler 装订票据' },
  { name: 'codesign', purpose: 'Developer ID 代码签名与签名校验' },
  { name: 'hdiutil', purpose: 'DMG 校验与发布产物检查' },
  { name: 'spctl', purpose: 'Gatekeeper 安装与执行验收' },
]);

export const EXIT_CODES = Object.freeze({
  ok: 0,
  unexpected: 1,
  usage: 2,
  environment: 3,
  toolchain: 4,
  pipeline: 5,
});

export const USAGE = `Binder macOS 发布编排（W-05）

用法：
  node scripts/release_macos.mjs [选项]

默认以 --dry-run 安全模式运行：只校验环境契约、探测工具链，并在 --out-dir
生成 latest.json / SHA256SUMS.txt 模板，不执行构建、签名或公证。

选项：
  --dry-run              显式进入安全模式（默认行为，无需证书）
  --execute              执行真实发布流水线（需要证书与公证凭据）
  --target <triple>      aarch64-apple-darwin（默认）| universal-apple-darwin
  --out-dir <dir>        输出目录；默认 ${path.join(os.tmpdir(), 'binder-release-dryrun')}
                         真实发布默认 ${path.join(os.tmpdir(), 'binder-release')}
                         不允许位于仓库内部
  --notes <text>         写入 latest.json 的发布说明
  -h, --help             显示本帮助

真实发布必填环境变量：
  APPLE_SIGNING_IDENTITY                     Developer ID Application 身份
  公证凭据二选一：
    APPLE_API_KEY + APPLE_API_ISSUER + APPLE_API_KEY_PATH
    APPLE_ID + APPLE_PASSWORD + APPLE_TEAM_ID
  TAURI_SIGNING_PRIVATE_KEY（或 _PATH）       自动更新 tar.gz 的签名私钥
  RELEASE_BASE_URL 或 GITHUB_REPOSITORY        latest.json 下载地址前缀

退出码：
  0 成功 / 2 参数错误 / 3 环境契约缺失 / 4 工具链不完整 / 5 流水线命令失败
`;

export class ReleaseError extends Error {
  constructor(message, exitCode = EXIT_CODES.unexpected, details = []) {
    super(message);
    this.name = 'ReleaseError';
    this.exitCode = exitCode;
    this.details = details;
  }
}

export class UsageError extends ReleaseError {
  constructor(message, details = []) {
    super(message, EXIT_CODES.usage, details);
    this.name = 'UsageError';
  }
}

function isSet(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function unique(values) {
  return [...new Set(values)];
}

function stripTrailingSlash(value) {
  return String(value).replace(/\/+$/, '');
}

export function parseArgs(argv = []) {
  const options = {
    dryRun: true,
    target: DEFAULT_TARGET,
    outDir: null,
    notes: '',
    help: false,
  };
  let explicitMode = null;

  for (let index = 0; index < argv.length; index += 1) {
    const raw = argv[index];

    if (raw === '--help' || raw === '-h') {
      options.help = true;
      continue;
    }

    if (raw === '--dry-run') {
      if (explicitMode === 'execute') {
        throw new UsageError('不能同时使用 --dry-run 与 --execute。');
      }
      explicitMode = 'dry-run';
      options.dryRun = true;
      continue;
    }

    if (raw === '--execute') {
      if (explicitMode === 'dry-run') {
        throw new UsageError('不能同时使用 --dry-run 与 --execute。');
      }
      explicitMode = 'execute';
      options.dryRun = false;
      continue;
    }

    const equalsIndex = raw.indexOf('=');
    const flag = equalsIndex === -1 ? raw : raw.slice(0, equalsIndex);
    if (flag === '--target' || flag === '--out-dir' || flag === '--notes') {
      let value;
      if (equalsIndex !== -1) {
        value = raw.slice(equalsIndex + 1);
      } else {
        const next = argv[index + 1];
        if (next === undefined || next.startsWith('--')) {
          throw new UsageError(`参数 ${flag} 缺少值。`);
        }
        value = next;
        index += 1;
      }

      if (flag === '--target') {
        options.target = value.trim();
      } else if (flag === '--out-dir') {
        if (!value.trim()) {
          throw new UsageError('--out-dir 不能为空。');
        }
        options.outDir = value;
      } else {
        options.notes = value;
      }
      continue;
    }

    throw new UsageError(`未知参数：${raw}`);
  }

  if (!ALLOWED_TARGETS.includes(options.target)) {
    throw new UsageError(
      `不支持的 --target：${options.target}；允许值：${ALLOWED_TARGETS.join(' | ')}。`,
    );
  }

  return options;
}

export function resolveOutDir(options, cwd = process.cwd()) {
  if (options.outDir) {
    return path.resolve(cwd, options.outDir);
  }
  return path.join(os.tmpdir(), options.dryRun ? 'binder-release-dryrun' : 'binder-release');
}

export function assertOutDirOutsideRepo(outDir, repoRoot = REPO_ROOT) {
  const resolvedOut = path.resolve(outDir);
  const relative = path.relative(path.resolve(repoRoot), resolvedOut);
  const insideRepo =
    relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
  if (insideRepo) {
    throw new ReleaseError(
      `--out-dir 不能位于仓库内部：${resolvedOut}。请使用 /tmp 等仓库外目录，避免污染工作树。`,
      EXIT_CODES.usage,
    );
  }
  return resolvedOut;
}

/**
 * BR-AG-OBS-002 硬门禁：正式签名 DMG 发布构建严禁启用隔离压测特征 `eval-trace`。
 * 检查三处：1) 环境变量（CARGO_FEATURES / TAURI_CLI_FEATURES / RUSTFLAGS）；
 * 2) src-tauri/Cargo.toml 的 default features；3) 发布构建命令参数。
 */
export function assertReleaseBuildForbidsEvalTrace({
  repoRoot = REPO_ROOT,
  env = {},
  plan = [],
} = {}) {
  const violations = [];
  const evalFeaturePattern = /\beval[-_]trace\b/i;

  for (const key of ['CARGO_FEATURES', 'TAURI_CLI_FEATURES', 'RUSTFLAGS', 'CARGO_ENCODED_RUSTFLAGS']) {
    const val = env?.[key];
    if (typeof val === 'string' && evalFeaturePattern.test(val)) {
      violations.push(`环境变量 ${key} 携带禁用发布特征 eval-trace`);
    }
  }

  const cargoTomlPath = path.join(repoRoot, 'src-tauri', 'Cargo.toml');
  if (existsSync(cargoTomlPath)) {
    const raw = readFileSync(cargoTomlPath, 'utf8');
    const featuresSectionMatch = raw.match(/\[features\]([\s\S]*?)(\n\[|$)/);
    if (featuresSectionMatch) {
      const defaultMatch = featuresSectionMatch[1].match(/^\s*default\s*=\s*\[([^\]]*)\]/m);
      if (defaultMatch && evalFeaturePattern.test(defaultMatch[1])) {
        violations.push('src-tauri/Cargo.toml 的 default features 不得包含 eval-trace');
      }
    }
  }

  for (const step of plan || []) {
    const joined = Array.isArray(step?.args) ? step.args.join(' ') : '';
    if (evalFeaturePattern.test(joined)) {
      violations.push(`构建命令 "${step.command} ${joined}" 携带禁用发布特征 eval-trace`);
    }
  }

  if (violations.length > 0) {
    throw new ReleaseError(
      '正式签名发布构建禁止启用隔离压测特征 eval-trace（BR-AG-OBS-002）。',
      EXIT_CODES.environment,
      violations,
    );
  }
}

export function loadTauriMetadata(
  confPath = path.join(REPO_ROOT, 'src-tauri', 'tauri.conf.json'),
) {
  let config;
  try {
    config = JSON.parse(readFileSync(confPath, 'utf8'));
  } catch (error) {
    throw new ReleaseError(`无法读取 Tauri 配置：${confPath}（${error.message}）`, EXIT_CODES.usage);
  }
  if (!isSet(config.version)) {
    throw new ReleaseError(`Tauri 配置缺少 version 字段：${confPath}`, EXIT_CODES.usage);
  }
  return {
    productName: isSet(config.productName) ? config.productName : 'Binder',
    version: String(config.version).trim(),
    identifier: isSet(config.identifier) ? config.identifier : '',
  };
}

/**
 * 校验环境变量契约。
 *
 * @param {Record<string, string | undefined>} env
 * @param {{ requireUpdaterSigning?: boolean }} [options]
 */
export function validateEnvironment(env = {}, options = {}) {
  const requireUpdaterSigning = options.requireUpdaterSigning === true;
  const missing = [];
  const problems = [];
  const warnings = [];

  const identity = isSet(env.APPLE_SIGNING_IDENTITY) ? env.APPLE_SIGNING_IDENTITY.trim() : '';
  if (!identity) {
    missing.push('APPLE_SIGNING_IDENTITY');
    problems.push('签名身份缺失：APPLE_SIGNING_IDENTITY 必须指向 Developer ID Application 证书。');
  }

  const apiMissing = API_KEY_ENV.filter((key) => !isSet(env[key]));
  const appleIdMissing = APPLE_ID_ENV.filter((key) => !isSet(env[key]));
  const apiPresent = API_KEY_ENV.length - apiMissing.length;
  const appleIdPresent = APPLE_ID_ENV.length - appleIdMissing.length;

  let mode = null;
  let modeLabel = '未配置';

  if (apiPresent === API_KEY_ENV.length) {
    mode = 'api-key';
    modeLabel = 'App Store Connect API Key';
  } else if (appleIdPresent === APPLE_ID_ENV.length) {
    mode = 'apple-id';
    modeLabel = 'Apple ID + App 专用密码';
  } else {
    if (apiPresent === 0) {
      missing.push(...API_KEY_ENV);
    } else {
      missing.push(...apiMissing);
      problems.push(`APPLE_API_* 组不完整，缺少：${apiMissing.join('、')}。`);
    }

    if (appleIdPresent === 0) {
      missing.push(...APPLE_ID_ENV);
    } else {
      missing.push(...appleIdMissing);
      problems.push(`Apple ID 公证组不完整，缺少：${appleIdMissing.join('、')}。`);
    }

    if (apiPresent === 0 && appleIdPresent === 0) {
      problems.push(
        '公证凭据缺失：APPLE_API_KEY + APPLE_API_ISSUER + APPLE_API_KEY_PATH，' +
          '或 APPLE_ID + APPLE_PASSWORD + APPLE_TEAM_ID，必须完整提供其中一组。',
      );
    } else {
      problems.push('公证凭据两组均不完整：请补齐其中一组，或提供另一组的全部变量。');
    }
  }

  const updaterSigning =
    isSet(env.TAURI_SIGNING_PRIVATE_KEY) || isSet(env.TAURI_SIGNING_PRIVATE_KEY_PATH);
  if (!updaterSigning) {
    if (requireUpdaterSigning) {
      missing.push('TAURI_SIGNING_PRIVATE_KEY（或 TAURI_SIGNING_PRIVATE_KEY_PATH）');
      problems.push(
        '自动更新签名私钥缺失：latest.json 的 signature 是 Tauri updater 的强制校验字段，' +
          '真实发布必须提供 TAURI_SIGNING_PRIVATE_KEY 或 TAURI_SIGNING_PRIVATE_KEY_PATH。',
      );
    } else {
      warnings.push(
        '未配置 TAURI_SIGNING_PRIVATE_KEY（自动更新签名私钥）；dry-run 允许，--execute 会拒绝。',
      );
    }
  }

  return {
    ok: missing.length === 0 && problems.length === 0,
    identity,
    mode,
    modeLabel,
    missing: unique(missing),
    problems: unique(problems),
    warnings: unique(warnings),
    updaterSigning,
  };
}

export function formatEnvironmentReport(report) {
  const lines = ['环境变量契约：'];
  lines.push(
    `  ${report.identity ? '✅' : '❌'} APPLE_SIGNING_IDENTITY${report.identity ? ` = ${report.identity}` : ' 缺失'}`,
  );
  lines.push(`  ${report.mode ? '✅' : '❌'} 公证凭据：${report.modeLabel}`);
  lines.push(
    `  ${report.updaterSigning ? '✅' : '⚠️'} 自动更新签名私钥${report.updaterSigning ? '已配置' : '未配置'}`,
  );

  if (report.missing.length > 0) {
    lines.push('  缺失清单：');
    for (const item of report.missing) {
      lines.push(`    - ${item}`);
    }
  }
  for (const problem of report.problems) {
    lines.push(`  ❌ ${problem}`);
  }
  for (const warning of report.warnings) {
    lines.push(`  ⚠️ ${warning}`);
  }
  return lines.join('\n');
}

export function detectToolchain({ platform = process.platform, spawn = spawnSync } = {}) {
  const tools = REQUIRED_TOOLS.map(({ name, purpose }) => {
    if (platform !== 'darwin') {
      return {
        name,
        purpose,
        available: false,
        path: null,
        reason: '仅 macOS 可用',
      };
    }
    const result = spawn('/usr/bin/which', [name], { encoding: 'utf8' });
    const stdout = result && typeof result.stdout === 'string' ? result.stdout.trim() : '';
    const available = Boolean(result && result.status === 0 && stdout);
    return {
      name,
      purpose,
      available,
      path: available ? stdout.split('\n')[0] : null,
      reason: available ? null : '未找到可执行文件',
    };
  });

  return {
    platform,
    ready: tools.every((tool) => tool.available),
    tools,
  };
}

export function formatToolchainReport(report) {
  const readyCount = report.tools.filter((tool) => tool.available).length;
  const lines = [`macOS 工具链（${readyCount}/${report.tools.length} 就绪，平台 ${report.platform}）：`];
  for (const tool of report.tools) {
    lines.push(
      `  ${tool.available ? '✅' : '❌'} ${tool.name}${tool.path ? ` -> ${tool.path}` : ''}（${tool.purpose}${tool.reason ? `；${tool.reason}` : ''}）`,
    );
  }
  return lines.join('\n');
}

export function archLabel(target) {
  if (target === 'universal-apple-darwin') {
    return 'universal';
  }
  if (target === 'aarch64-apple-darwin') {
    return 'aarch64';
  }
  throw new UsageError(`未知 target：${target}`);
}

export function updaterPlatformKeys(target) {
  if (target === 'universal-apple-darwin') {
    // 通用包同时服务 Apple Silicon 与 Intel：Tauri updater 按运行时
    // arch 选择 darwin-aarch64 / darwin-x86_64，因此两个键指向同一个 tar.gz。
    return ['darwin-aarch64', 'darwin-x86_64'];
  }
  if (target === 'aarch64-apple-darwin') {
    return ['darwin-aarch64'];
  }
  throw new UsageError(`未知 target：${target}`);
}

export function artifactFileNames({ productName, version, target }) {
  const arch = archLabel(target);
  const safeProductName = String(productName).replace(/\s+/g, '_');
  return {
    dmg: `${safeProductName}_${version}_${arch}.dmg`,
    tarGz: `${safeProductName}_${version}_${arch}.app.tar.gz`,
  };
}

export function joinUrl(baseUrl, fileName) {
  return `${stripTrailingSlash(baseUrl)}/${encodeURIComponent(fileName)}`;
}

export function buildLatestJson({
  version,
  notes = '',
  pubDate = new Date().toISOString(),
  target = DEFAULT_TARGET,
  baseUrl,
  tarGzName,
  signature = '',
}) {
  if (!isSet(version)) {
    throw new ReleaseError('latest.json 需要 version。', EXIT_CODES.usage);
  }
  if (!isSet(baseUrl)) {
    throw new ReleaseError('latest.json 需要下载地址前缀 baseUrl。', EXIT_CODES.usage);
  }
  if (!isSet(tarGzName)) {
    throw new ReleaseError('latest.json 需要自动更新产物文件名 tarGzName。', EXIT_CODES.usage);
  }

  const url = joinUrl(baseUrl, tarGzName);
  const platforms = {};
  for (const platformKey of updaterPlatformKeys(target)) {
    platforms[platformKey] = { signature, url };
  }

  return {
    version,
    notes,
    pub_date: pubDate,
    platforms,
  };
}

export function buildSha256Sums(entries) {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new ReleaseError('SHA256SUMS.txt 至少需要一个产物。', EXIT_CODES.usage);
  }
  const sorted = [...entries].sort((left, right) => left.name.localeCompare(right.name));
  return (
    sorted
      .map(({ name, sha256 }) => {
        if (!/^[0-9a-f]{64}$/.test(sha256)) {
          throw new ReleaseError(`非法 SHA-256：${name} -> ${sha256}`, EXIT_CODES.usage);
        }
        return `${sha256}  ${name}`;
      })
      .join('\n') + '\n'
  );
}

export function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

export function resolveReleaseBaseUrl(env, version) {
  const explicit = isSet(env.RELEASE_BASE_URL) ? env.RELEASE_BASE_URL.trim() : '';
  if (explicit) {
    return stripTrailingSlash(explicit);
  }
  const repository = isSet(env.GITHUB_REPOSITORY) ? env.GITHUB_REPOSITORY.trim() : '';
  if (repository) {
    const tag = isSet(env.RELEASE_TAG) ? env.RELEASE_TAG.trim() : `v${version}`;
    return `https://github.com/${repository}/releases/download/${tag}`;
  }
  return null;
}

export function notarizationArgs(mode, env, artifactPath) {
  if (!isSet(artifactPath)) {
    throw new ReleaseError('notarytool 需要待公证产物路径。', EXIT_CODES.usage);
  }
  if (mode === 'api-key') {
    return [
      'notarytool',
      'submit',
      artifactPath,
      '--key',
      env.APPLE_API_KEY_PATH,
      '--key-id',
      env.APPLE_API_KEY,
      '--issuer',
      env.APPLE_API_ISSUER,
      '--wait',
    ];
  }
  if (mode === 'apple-id') {
    return [
      'notarytool',
      'submit',
      artifactPath,
      '--apple-id',
      env.APPLE_ID,
      '--password',
      env.APPLE_PASSWORD,
      '--team-id',
      env.APPLE_TEAM_ID,
      '--wait',
    ];
  }
  throw new ReleaseError(
    `未知公证凭据模式：${mode ?? '未配置'}；无法生成 notarytool 命令。`,
    EXIT_CODES.environment,
  );
}

function placeholderNotaryEnv(mode) {
  if (mode === 'apple-id') {
    return {
      APPLE_ID: '<APPLE_ID>',
      APPLE_PASSWORD: '<APPLE_PASSWORD>',
      APPLE_TEAM_ID: '<APPLE_TEAM_ID>',
    };
  }
  return {
    APPLE_API_KEY_PATH: '<APPLE_API_KEY_PATH>',
    APPLE_API_KEY: '<APPLE_API_KEY>',
    APPLE_API_ISSUER: '<APPLE_API_ISSUER>',
  };
}

function planNotarizationArgs(mode, artifactPath) {
  // dry-run 且凭据未配置时，用 API Key 分支做占位展示；
  // 真实执行前 main 已经用 validateEnvironment 拦住了 mode 为空的情况。
  const resolvedMode = mode ?? 'api-key';
  return notarizationArgs(resolvedMode, placeholderNotaryEnv(resolvedMode), artifactPath);
}

/**
 * 生成真实发布时将按序执行的命令清单；dry-run 原样打印，测试据此断言链路完整。
 */
export function buildReleasePlan({
  repoRoot = REPO_ROOT,
  target,
  productName,
  mode,
  identity,
  appPath,
  dmgPath,
  tarGzPath,
  zipPath,
  entitlementsPath = path.join(repoRoot, 'src-tauri', 'entitlements.plist'),
}) {
  const signingIdentity = identity || '<APPLE_SIGNING_IDENTITY>';
  const macosDir = path.dirname(appPath);

  return [
    {
      title: '构建 release 应用与 DMG（Tauri 打包阶段使用 APPLE_SIGNING_IDENTITY 签名）',
      command: 'npm',
      args: ['run', 'tauri', 'build', '--', '--target', target, '--bundles', 'app,dmg'],
    },
    {
      title: '校验 Tauri 生成的 DMG 镜像完整性',
      command: 'hdiutil',
      args: ['verify', dmgPath],
    },
    {
      title: '用 Developer ID Application 重新签名 .app（Hardened Runtime + entitlements）',
      command: 'codesign',
      args: [
        '--force',
        '--options',
        'runtime',
        '--timestamp',
        '--entitlements',
        entitlementsPath,
        '--sign',
        signingIdentity,
        appPath,
      ],
    },
    {
      title: '校验 .app 签名链',
      command: 'codesign',
      args: ['--verify', '--deep', '--strict', '--verbose=2', appPath],
    },
    {
      title: '生成公证用 zip（保留 .app 包结构）',
      command: 'ditto',
      args: ['-c', '-k', '--keepParent', appPath, zipPath],
    },
    {
      title: '提交 Apple 公证并等待结果（.app）',
      command: 'xcrun',
      args: planNotarizationArgs(mode, zipPath),
    },
    {
      title: '把公证票据钉到 .app',
      command: 'xcrun',
      args: ['stapler', 'staple', appPath],
    },
    {
      title: '验证 .app 票据',
      command: 'xcrun',
      args: ['stapler', 'validate', appPath],
    },
    {
      title: '生成 Tauri updater 使用的 .app.tar.gz',
      command: 'tar',
      args: ['-czf', tarGzPath, '-C', macosDir, `${productName}.app`],
    },
    {
      title: '用 Tauri signer 对 .app.tar.gz 签名（生成 .sig）',
      command: 'npx',
      args: ['--no-install', 'tauri', 'signer', 'sign', tarGzPath],
    },
    {
      title: '签名 DMG',
      command: 'codesign',
      args: ['--force', '--timestamp', '--sign', signingIdentity, dmgPath],
    },
    {
      title: '提交 Apple 公证并等待结果（DMG）',
      command: 'xcrun',
      args: planNotarizationArgs(mode, dmgPath),
    },
    {
      title: '把公证票据钉到 DMG',
      command: 'xcrun',
      args: ['stapler', 'staple', dmgPath],
    },
    {
      title: '验证 DMG 票据',
      command: 'xcrun',
      args: ['stapler', 'validate', dmgPath],
    },
    {
      title: 'Gatekeeper 验收 .app',
      command: 'spctl',
      args: ['-a', '-vv', '--type', 'execute', appPath],
    },
    {
      title: 'Gatekeeper 验收 DMG',
      command: 'spctl',
      args: [
        '-a',
        '-vv',
        '--type',
        'open',
        '--context',
        'context:primary-signature',
        dmgPath,
      ],
    },
    {
      title: '生成 latest.json 与 SHA256SUMS.txt（脚本内完成，不单独调用外部命令）',
      command: null,
      args: [],
    },
  ];
}

function shellQuote(value) {
  const text = String(value);
  if (text === '') {
    return "''";
  }
  if (/^[A-Za-z0-9_./:=@%+,-]+$/.test(text)) {
    return text;
  }
  return `'${text.replace(/'/g, `'\\''`)}'`;
}

export function formatCommand(command, args = []) {
  return [command, ...args].map(shellQuote).join(' ');
}

function redactArgs(args = []) {
  return args.map((arg, index) => {
    if (index > 0 && args[index - 1] === '--password') {
      return '<redacted>';
    }
    return arg;
  });
}

function printPlan(plan, log) {
  log('');
  log('真实发布执行步骤清单（--execute 时按以下顺序执行）：');
  plan.forEach((step, index) => {
    log(`  [${String(index + 1).padStart(2, '0')}] ${step.title}`);
    if (step.command) {
      log(`       $ ${formatCommand(step.command, redactArgs(step.args))}`);
    }
  });
}

function layoutPaths({ repoRoot, target, productName, outDir, names }) {
  const bundleRoot = path.join(repoRoot, 'src-tauri', 'target', target, 'release', 'bundle');
  const macosDir = path.join(bundleRoot, 'macos');
  return {
    bundleRoot,
    macosDir,
    appPath: path.join(macosDir, `${productName}.app`),
    dmgPath: path.join(bundleRoot, 'dmg', names.dmg),
    tarGzPath: path.join(outDir, names.tarGz),
    zipPath: path.join(outDir, '.work', `${productName}.zip`),
    dmgOutPath: path.join(outDir, names.dmg),
  };
}

export function runDryRun({ options, metadata, envReport, toolchainReport, env, outDir, repoRoot = REPO_ROOT, log = console.log }) {
  assertReleaseBuildForbidsEvalTrace({ repoRoot, env });
  mkdirSync(outDir, { recursive: true });

  const names = artifactFileNames({
    productName: metadata.productName,
    version: metadata.version,
    target: options.target,
  });
  const notes = isSet(options.notes) ? options.notes : `Binder ${metadata.version} macOS 发布`;
  const baseUrl =
    resolveReleaseBaseUrl(env, metadata.version) ??
    `https://github.com/OWNER/REPO/releases/download/v${metadata.version}`;
  const latest = buildLatestJson({
    version: metadata.version,
    notes,
    target: options.target,
    baseUrl,
    tarGzName: names.tarGz,
    signature: 'DRY_RUN_UNSIGNED_PLACEHOLDER',
  });

  const latestPath = path.join(outDir, 'latest.json');
  writeFileSync(latestPath, `${JSON.stringify(latest, null, 2)}\n`, 'utf8');

  const placeholderHeader = [
    `Binder ${metadata.version} macOS dry-run 占位产物`,
    `target: ${options.target}`,
    `file: ${names.dmg} / ${names.tarGz}`,
    '',
    '这不是可安装、可上传的构建产物。',
    'dry-run 只写入占位文件，用于生成可校验的 SHA256SUMS.txt；',
    '真实发布（--execute）会用 Tauri 构建、签名、公证后的文件替换它们。',
    '',
  ].join('\n');

  for (const fileName of [names.dmg, names.tarGz]) {
    writeFileSync(path.join(outDir, fileName), `${placeholderHeader}${fileName}\n`, 'utf8');
  }

  const sums = buildSha256Sums(
    [names.dmg, names.tarGz].map((name) => ({
      name,
      sha256: sha256File(path.join(outDir, name)),
    })),
  );
  const sumsPath = path.join(outDir, 'SHA256SUMS.txt');
  writeFileSync(sumsPath, sums, 'utf8');

  const paths = layoutPaths({
    repoRoot,
    target: options.target,
    productName: metadata.productName,
    outDir,
    names,
  });
  const plan = buildReleasePlan({
    repoRoot,
    target: options.target,
    productName: metadata.productName,
    mode: envReport.mode,
    identity: envReport.identity,
    appPath: paths.appPath,
    dmgPath: paths.dmgPath,
    tarGzPath: paths.tarGzPath,
    zipPath: paths.zipPath,
  });

  log('');
  log('════════ Binder macOS 发布 · DRY-RUN ════════');
  log(`仓库：${repoRoot}`);
  log(`产品 / 版本：${metadata.productName} ${metadata.version}`);
  log(`目标架构：${options.target}`);
  log(`输出目录：${outDir}`);
  log(
    `环境契约：${envReport.ok ? '✅ 完整' : '⚠️ 未满足（dry-run 允许；--execute 会以退出码 3 中止）'}`,
  );
  log(
    `工具链：${toolchainReport.ready ? '✅ 全部就绪' : '⚠️ 未全部就绪（dry-run 允许；--execute 会以退出码 4 中止）'}`,
  );
  if (!envReport.updaterSigning) {
    log('提示：配置 TAURI_SIGNING_PRIVATE_KEY 后，真实发布才能生成可用的 latest.json 签名。');
  }

  log('');
  log('已生成：');
  log(`  ✅ latest.json（平台键：${updaterPlatformKeys(options.target).join(', ')}）`);
  log('  ✅ SHA256SUMS.txt（占位产物的真实 SHA-256，可直接校验）');
  log(`  ✅ ${names.dmg}（占位，不可安装）`);
  log(`  ✅ ${names.tarGz}（占位，不可上传）`);
  log('');
  log('校验命令：');
  log(`  (cd ${shellQuote(outDir)} && shasum -a 256 -c SHA256SUMS.txt)`);

  printPlan(plan, log);

  log('');
  log('dry-run 未执行 npm run tauri build、hdiutil、codesign、notarytool 或 spctl；');
  log('未向仓库目录写入任何文件（--out-dir 已强制位于仓库外）。');

  return {
    outDir,
    latestPath,
    sumsPath,
    latest,
    plan,
    names,
  };
}

export function findBuiltDmg(bundleRoot, preferredName) {
  const dmgDir = path.join(bundleRoot, 'dmg');
  const preferredPath = path.join(dmgDir, preferredName);
  if (existsSync(preferredPath)) {
    return preferredPath;
  }
  if (!existsSync(dmgDir)) {
    throw new ReleaseError(`DMG 目录不存在：${dmgDir}`, EXIT_CODES.pipeline);
  }
  const candidates = readdirSync(dmgDir)
    .filter((fileName) => fileName.endsWith('.dmg'))
    .map((fileName) => {
      const filePath = path.join(dmgDir, fileName);
      return { filePath, mtimeMs: statSync(filePath).mtimeMs };
    })
    .sort((left, right) => right.mtimeMs - left.mtimeMs);
  if (candidates.length === 0) {
    throw new ReleaseError(`未在 ${dmgDir} 找到任何 .dmg 产物。`, EXIT_CODES.pipeline);
  }
  return candidates[0].filePath;
}

function runCommand(step, { log = console.log, spawn = spawnSync } = {}) {
  const shown = formatCommand(step.command, redactArgs(step.args));
  log('');
  log(`$ ${shown}`);
  const result = spawn(step.command, step.args, {
    cwd: step.cwd ?? REPO_ROOT,
    env: step.env ?? process.env,
    stdio: 'inherit',
  });
  if (result.error) {
    throw new ReleaseError(
      `命令无法启动：${step.command}（${result.error.message}）`,
      EXIT_CODES.pipeline,
      [shown],
    );
  }
  if (result.status !== 0) {
    throw new ReleaseError(
      `命令失败（退出码 ${result.status}）：${step.command}`,
      EXIT_CODES.pipeline,
      [shown],
    );
  }
  return result;
}

export function executeRelease({
  options,
  metadata,
  envReport,
  env,
  outDir,
  repoRoot = REPO_ROOT,
  log = console.log,
  runner = (step) => runCommand(step, { log }),
}) {
  if (process.platform !== 'darwin') {
    throw new ReleaseError(
      `真实发布只能在 macOS 上执行；当前平台为 ${process.platform}。`,
      EXIT_CODES.toolchain,
    );
  }
  if (!envReport.ok) {
    throw new ReleaseError(
      '环境变量契约未满足，真实发布已中止。',
      EXIT_CODES.environment,
      [...envReport.missing.map((item) => `缺少 ${item}`), ...envReport.problems],
    );
  }

  const baseUrl = resolveReleaseBaseUrl(env, metadata.version);
  if (!baseUrl) {
    throw new ReleaseError(
      '无法确定 latest.json 的下载地址：请设置 RELEASE_BASE_URL，或设置 GITHUB_REPOSITORY（可选 RELEASE_TAG）。',
      EXIT_CODES.environment,
    );
  }

  const names = artifactFileNames({
    productName: metadata.productName,
    version: metadata.version,
    target: options.target,
  });
  const paths = layoutPaths({
    repoRoot,
    target: options.target,
    productName: metadata.productName,
    outDir,
    names,
  });
  mkdirSync(outDir, { recursive: true });
  mkdirSync(path.dirname(paths.zipPath), { recursive: true });

  const buildEnv = { ...env };
  for (const key of [...API_KEY_ENV, ...APPLE_ID_ENV]) {
    delete buildEnv[key];
  }
  buildEnv.APPLE_SIGNING_IDENTITY = envReport.identity;
  buildEnv.CI = 'true';
  assertReleaseBuildForbidsEvalTrace({ repoRoot, env: buildEnv });

  log('');
  log('════════ Binder macOS 发布 · EXECUTE ════════');
  log(`产品 / 版本：${metadata.productName} ${metadata.version}`);
  log(`目标架构：${options.target}`);
  log(`输出目录：${outDir}`);
  log(`签名身份：${envReport.identity}`);
  log(`公证模式：${envReport.modeLabel}`);
  log(`下载前缀：${baseUrl}`);

  // 1. 构建。刻意剥离公证变量，让 Tauri 只负责签名，公证由本脚本显式执行，
  //    避免 Tauri 内建公证与本脚本重复提交。
  runner({
    command: 'npm',
    args: ['run', 'tauri', 'build', '--', '--target', options.target, '--bundles', 'app,dmg'],
    cwd: repoRoot,
    env: buildEnv,
  });

  if (!existsSync(paths.appPath)) {
    throw new ReleaseError(
      `未找到构建产物：${paths.appPath}。请检查 tauri build 输出与 --target 是否一致。`,
      EXIT_CODES.pipeline,
    );
  }
  const dmgSource = findBuiltDmg(paths.bundleRoot, names.dmg);

  // 先做镜像完整性检查，避免把损坏的 DMG 送去签名/公证。
  runner({ command: 'hdiutil', args: ['verify', dmgSource], env });

  const entitlementsPath = path.join(repoRoot, 'src-tauri', 'entitlements.plist');
  if (!existsSync(entitlementsPath)) {
    throw new ReleaseError(`entitlements 文件不存在：${entitlementsPath}`, EXIT_CODES.pipeline);
  }

  // 2. 显式重签 .app，确保 Hardened Runtime 与 entitlements 落到最终产物。
  runner({
    command: 'codesign',
    args: [
      '--force',
      '--options',
      'runtime',
      '--timestamp',
      '--entitlements',
      entitlementsPath,
      '--sign',
      envReport.identity,
      paths.appPath,
    ],
    env,
  });
  runner({
    command: 'codesign',
    args: ['--verify', '--deep', '--strict', '--verbose=2', paths.appPath],
    env,
  });

  // 3. 公证 .app：先打 zip 提交，拿到票据后 staple 到 .app，
  //    再基于已 staple 的 .app 生成 updater 的 tar.gz。
  runner({
    command: 'ditto',
    args: ['-c', '-k', '--keepParent', paths.appPath, paths.zipPath],
    env,
  });
  runner({
    command: 'xcrun',
    args: notarizationArgs(envReport.mode, env, paths.zipPath),
    env,
  });
  runner({ command: 'xcrun', args: ['stapler', 'staple', paths.appPath], env });
  runner({ command: 'xcrun', args: ['stapler', 'validate', paths.appPath], env });

  // 4. 生成并签名自动更新产物。
  runner({
    command: 'tar',
    args: ['-czf', paths.tarGzPath, '-C', paths.macosDir, `${metadata.productName}.app`],
    env,
  });
  runner({
    command: 'npx',
    args: ['--no-install', 'tauri', 'signer', 'sign', paths.tarGzPath],
    env,
  });
  const signaturePath = `${paths.tarGzPath}.sig`;
  if (!existsSync(signaturePath)) {
    throw new ReleaseError(
      `Tauri updater 签名文件未生成：${signaturePath}。请检查 TAURI_SIGNING_PRIVATE_KEY 是否正确。`,
      EXIT_CODES.pipeline,
    );
  }
  const signature = readFileSync(signaturePath, 'utf8').trim();
  if (!signature) {
    throw new ReleaseError(`Tauri updater 签名内容为空：${signaturePath}`, EXIT_CODES.pipeline);
  }

  // 5. DMG 签名、公证、装订、验收。
  //    DMG 由 Tauri 在构建阶段生成，内部 app 使用同一 identity + entitlements 签名；
  //    这里对 DMG 单独签名并公证，保证 Gatekeeper 对安装镜像本身的验收通过。
  copyFileSync(dmgSource, paths.dmgOutPath);
  runner({
    command: 'codesign',
    args: ['--force', '--timestamp', '--sign', envReport.identity, paths.dmgOutPath],
    env,
  });
  runner({
    command: 'xcrun',
    args: notarizationArgs(envReport.mode, env, paths.dmgOutPath),
    env,
  });
  runner({ command: 'xcrun', args: ['stapler', 'staple', paths.dmgOutPath], env });
  runner({ command: 'xcrun', args: ['stapler', 'validate', paths.dmgOutPath], env });
  runner({
    command: 'spctl',
    args: ['-a', '-vv', '--type', 'execute', paths.appPath],
    env,
  });
  runner({
    command: 'spctl',
    args: [
      '-a',
      '-vv',
      '--type',
      'open',
      '--context',
      'context:primary-signature',
      paths.dmgOutPath,
    ],
    env,
  });

  // 6. 生成自动更新清单与发布校验单。
  const latest = buildLatestJson({
    version: metadata.version,
    notes: isSet(options.notes) ? options.notes : `Binder ${metadata.version} macOS 发布`,
    target: options.target,
    baseUrl,
    tarGzName: names.tarGz,
    signature,
  });
  const latestPath = path.join(outDir, 'latest.json');
  writeFileSync(latestPath, `${JSON.stringify(latest, null, 2)}\n`, 'utf8');

  const sums = buildSha256Sums(
    [paths.dmgOutPath, paths.tarGzPath].map((filePath) => ({
      name: path.basename(filePath),
      sha256: sha256File(filePath),
    })),
  );
  const sumsPath = path.join(outDir, 'SHA256SUMS.txt');
  writeFileSync(sumsPath, sums, 'utf8');

  rmSync(path.dirname(paths.zipPath), { recursive: true, force: true });

  log('');
  log('✅ 发布流水线完成');
  log(`  DMG：${paths.dmgOutPath}`);
  log(`  updater tar.gz：${paths.tarGzPath}`);
  log(`  latest.json：${latestPath}`);
  log(`  SHA256SUMS.txt：${sumsPath}`);
  log('  下一步：把上述文件上传到 Draft Release，并在 Gatekeeper 干净机器上复验。');

  return {
    outDir,
    dmgPath: paths.dmgOutPath,
    tarGzPath: paths.tarGzPath,
    latestPath,
    sumsPath,
    latest,
  };
}

export function main(argv = process.argv.slice(2), deps = {}) {
  const {
    env = process.env,
    cwd = process.cwd(),
    repoRoot = REPO_ROOT,
    platform = process.platform,
    spawn = spawnSync,
    log = console.log,
    errorLog = console.error,
  } = deps;

  try {
    const options = parseArgs(argv);
    if (options.help) {
      log(USAGE);
      return EXIT_CODES.ok;
    }

    const metadata = loadTauriMetadata(path.join(repoRoot, 'src-tauri', 'tauri.conf.json'));
    const outDir = resolveOutDir(options, cwd);
    assertOutDirOutsideRepo(outDir, repoRoot);

    const envReport = validateEnvironment(env, { requireUpdaterSigning: !options.dryRun });
    const toolchainReport = detectToolchain({ platform, spawn });

    log('════════ Binder macOS 发布编排（W-05）════════');
    log(`模式：${options.dryRun ? 'dry-run（默认安全模式）' : 'execute（真实构建 / 签名 / 公证）'}`);
    log(formatEnvironmentReport(envReport));
    log(formatToolchainReport(toolchainReport));

    if (options.dryRun) {
      runDryRun({
        options,
        metadata,
        envReport,
        toolchainReport,
        env,
        outDir,
        repoRoot,
        log,
      });
      return EXIT_CODES.ok;
    }

    if (!envReport.ok) {
      throw new ReleaseError(
        '环境变量契约未满足，真实发布已中止。',
        EXIT_CODES.environment,
        [...envReport.missing.map((item) => `缺少 ${item}`), ...envReport.problems],
      );
    }
    if (!toolchainReport.ready) {
      throw new ReleaseError(
        'macOS 工具链不完整，真实发布已中止。',
        EXIT_CODES.toolchain,
        toolchainReport.tools
          .filter((tool) => !tool.available)
          .map((tool) => `不可用：${tool.name}（${tool.reason}）`),
      );
    }

    executeRelease({
      options,
      metadata,
      envReport,
      env,
      outDir,
      repoRoot,
      log,
      runner: (step) => runCommand(step, { log, spawn }),
    });
    return EXIT_CODES.ok;
  } catch (error) {
    if (error instanceof ReleaseError) {
      errorLog(`\n✖ ${error.message}`);
      for (const detail of error.details ?? []) {
        errorLog(`  - ${detail}`);
      }
      if (error instanceof UsageError) {
        errorLog(`\n${USAGE}`);
      }
      return error.exitCode;
    }
    errorLog(`\n✖ 未预期错误：${error?.stack || error?.message || String(error)}`);
    return EXIT_CODES.unexpected;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
