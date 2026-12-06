// W-05：scripts/release_macos.mjs 的 node:test 验证。
//
// 覆盖：
//   1. 参数解析（默认 dry-run、target 白名单、互斥模式）。
//   2. 环境变量契约（签名身份、两组公证凭据二选一、自动更新私钥）。
//   3. 两种公证凭据分支生成的 notarytool 参数。
//   4. latest.json 结构（aarch64 / universal）与 SHA256SUMS.txt 格式。
//   5. dry-run 端到端：生成模板、占位产物哈希可校验、不污染仓库目录。
//   6. --execute 在缺少环境变量时快速失败，且不创建输出目录。
//   7. 输出目录守卫：拒绝写入仓库内部。

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  APPLE_ID_ENV,
  API_KEY_ENV,
  EXIT_CODES,
  REPO_ROOT,
  artifactFileNames,
  assertOutDirOutsideRepo,
  assertReleaseBuildForbidsEvalTrace,
  buildLatestJson,
  buildReleasePlan,
  buildSha256Sums,
  detectToolchain,
  executeRelease,
  notarizationArgs,
  parseArgs,
  resolveOutDir,
  updaterPlatformKeys,
  validateEnvironment,
} from './release_macos.mjs';

const SCRIPT_PATH = path.join(REPO_ROOT, 'scripts', 'release_macos.mjs');

function cleanEnv(overrides = {}) {
  const env = { ...process.env };
  const managedKeys = [
    ...API_KEY_ENV,
    ...APPLE_ID_ENV,
    'APPLE_SIGNING_IDENTITY',
    'TAURI_SIGNING_PRIVATE_KEY',
    'TAURI_SIGNING_PRIVATE_KEY_PATH',
    'RELEASE_BASE_URL',
    'GITHUB_REPOSITORY',
    'RELEASE_TAG',
  ];
  for (const key of managedKeys) {
    delete env[key];
  }
  return { ...env, ...overrides };
}

function makeTempDir(t, prefix) {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const VALID_IDENTITY = 'Developer ID Application: Binder Studio (ABCDE12345)';
const VALID_API_ENV = {
  APPLE_SIGNING_IDENTITY: VALID_IDENTITY,
  APPLE_API_KEY: 'APIKEY12345',
  APPLE_API_ISSUER: '11111111-2222-3333-4444-555555555555',
  APPLE_API_KEY_PATH: '/tmp/private_keys/AuthKey_APIKEY12345.p8',
};
const VALID_APPLE_ID_ENV = {
  APPLE_SIGNING_IDENTITY: VALID_IDENTITY,
  APPLE_ID: 'release@binder.example',
  APPLE_PASSWORD: 'app-specific-password',
  APPLE_TEAM_ID: 'ABCDE12345',
};

test('parseArgs：默认进入无需证书的 dry-run，target 为 aarch64', () => {
  const options = parseArgs([]);
  assert.equal(options.dryRun, true);
  assert.equal(options.target, 'aarch64-apple-darwin');
  assert.equal(options.outDir, null);
  assert.equal(options.notes, '');
});

test('parseArgs：支持 --execute / --target / --out-dir / --notes', () => {
  const options = parseArgs([
    '--execute',
    '--target',
    'universal-apple-darwin',
    '--out-dir',
    '/tmp/binder-release-test',
    '--notes',
    'v0.1.1 修复表格导出',
  ]);
  assert.equal(options.dryRun, false);
  assert.equal(options.target, 'universal-apple-darwin');
  assert.equal(options.outDir, '/tmp/binder-release-test');
  assert.equal(options.notes, 'v0.1.1 修复表格导出');
});

test('parseArgs：拒绝非白名单 target、未知参数与互斥模式', () => {
  assert.throws(() => parseArgs(['--target', 'x86_64-apple-darwin']), /不支持的 --target/);
  assert.throws(() => parseArgs(['--unknown']), /未知参数/);
  assert.throws(() => parseArgs(['--dry-run', '--execute']), /不能同时使用/);
  assert.throws(() => parseArgs(['--out-dir']), /缺少值/);
});

test('resolveOutDir：默认目录在仓库外；显式目录按 cwd 解析', () => {
  const defaultDryRun = resolveOutDir(parseArgs([]));
  assert.ok(defaultDryRun.startsWith(os.tmpdir()));
  assert.equal(defaultDryRun, path.join(os.tmpdir(), 'binder-release-dryrun'));

  const explicit = resolveOutDir(
    { dryRun: true, outDir: 'release-out' },
    path.join(os.tmpdir(), 'binder-cwd'),
  );
  assert.equal(explicit, path.join(os.tmpdir(), 'binder-cwd', 'release-out'));
});

test('assertOutDirOutsideRepo：仓库内目录一律拒绝', () => {
  assert.throws(
    () => assertOutDirOutsideRepo(path.join(REPO_ROOT, '.release-temp')),
    /不能位于仓库内部/,
  );
  const outside = path.join(os.tmpdir(), 'binder-release-outside');
  assert.equal(assertOutDirOutsideRepo(outside), outside);
});

test('validateEnvironment：缺失清单同时给出身份与两套公证凭据', () => {
  const report = validateEnvironment({});
  assert.equal(report.ok, false);
  assert.equal(report.mode, null);
  assert.ok(report.missing.includes('APPLE_SIGNING_IDENTITY'));
  for (const key of API_KEY_ENV) {
    assert.ok(report.missing.includes(key), `缺失清单应包含 ${key}`);
  }
  for (const key of APPLE_ID_ENV) {
    assert.ok(report.missing.includes(key), `缺失清单应包含 ${key}`);
  }
  assert.ok(report.problems.some((item) => item.includes('二选一') || item.includes('必须完整提供')));
});

test('validateEnvironment：APPLE_API_* 分支完整即通过', () => {
  const report = validateEnvironment(VALID_API_ENV);
  assert.equal(report.ok, true);
  assert.equal(report.mode, 'api-key');
  assert.equal(report.identity, VALID_IDENTITY);
  assert.equal(report.updaterSigning, false);
  assert.equal(report.warnings.length, 1);
});

test('validateEnvironment：Apple ID 分支完整即通过', () => {
  const report = validateEnvironment(VALID_APPLE_ID_ENV);
  assert.equal(report.ok, true);
  assert.equal(report.mode, 'apple-id');
  assert.equal(report.missing.length, 0);
});

test('validateEnvironment：一组不完整时可用另一组兜底', () => {
  const report = validateEnvironment({
    ...VALID_APPLE_ID_ENV,
    APPLE_API_KEY: 'only-key-id',
  });
  assert.equal(report.ok, true);
  assert.equal(report.mode, 'apple-id');
});

test('validateEnvironment：两组都不完整时给出逐项缺失', () => {
  const report = validateEnvironment({
    APPLE_SIGNING_IDENTITY: VALID_IDENTITY,
    APPLE_API_KEY: 'only-key-id',
    APPLE_ID: 'release@binder.example',
  });
  assert.equal(report.ok, false);
  assert.equal(report.mode, null);
  assert.ok(report.missing.includes('APPLE_API_ISSUER'));
  assert.ok(report.missing.includes('APPLE_API_KEY_PATH'));
  assert.ok(report.missing.includes('APPLE_PASSWORD'));
  assert.ok(report.missing.includes('APPLE_TEAM_ID'));
  assert.ok(report.problems.some((item) => item.includes('两组均不完整')));
});

test('validateEnvironment：--execute 需要自动更新签名私钥', () => {
  const strictReport = validateEnvironment(VALID_API_ENV, { requireUpdaterSigning: true });
  assert.equal(strictReport.ok, false);
  assert.ok(
    strictReport.missing.some((item) => item.includes('TAURI_SIGNING_PRIVATE_KEY')),
  );

  const withKey = validateEnvironment(
    { ...VALID_API_ENV, TAURI_SIGNING_PRIVATE_KEY_PATH: '/tmp/binder.key' },
    { requireUpdaterSigning: true },
  );
  assert.equal(withKey.ok, true);
  assert.equal(withKey.updaterSigning, true);
});

test('notarizationArgs：API Key 分支使用 --key / --key-id / --issuer --wait', () => {
  const args = notarizationArgs('api-key', VALID_API_ENV, '/tmp/Binder.zip');
  assert.deepEqual(args, [
    'notarytool',
    'submit',
    '/tmp/Binder.zip',
    '--key',
    VALID_API_ENV.APPLE_API_KEY_PATH,
    '--key-id',
    VALID_API_ENV.APPLE_API_KEY,
    '--issuer',
    VALID_API_ENV.APPLE_API_ISSUER,
    '--wait',
  ]);
  assert.ok(args.includes('--wait'));
});

test('notarizationArgs：Apple ID 分支使用 --apple-id / --password / --team-id --wait', () => {
  const args = notarizationArgs('apple-id', VALID_APPLE_ID_ENV, '/tmp/Binder.dmg');
  assert.deepEqual(args, [
    'notarytool',
    'submit',
    '/tmp/Binder.dmg',
    '--apple-id',
    VALID_APPLE_ID_ENV.APPLE_ID,
    '--password',
    VALID_APPLE_ID_ENV.APPLE_PASSWORD,
    '--team-id',
    VALID_APPLE_ID_ENV.APPLE_TEAM_ID,
    '--wait',
  ]);
});

test('notarizationArgs：未知/缺失凭据模式直接拒绝', () => {
  assert.throws(
    () => notarizationArgs(null, {}, '/tmp/Binder.zip'),
    /未知公证凭据模式/,
  );
});

test('buildLatestJson：aarch64 只生成 darwin-aarch64 且字段结构完整', () => {
  const manifest = buildLatestJson({
    version: '0.1.0',
    notes: '首个内测版',
    pubDate: '2026-12-05T00:00:00.000Z',
    target: 'aarch64-apple-darwin',
    baseUrl: 'https://github.com/binder-app/binder/releases/download/v0.1.0',
    tarGzName: 'Binder_0.1.0_aarch64.app.tar.gz',
    signature: 'MINISIGN_SIGNATURE',
  });

  assert.deepEqual(Object.keys(manifest), ['version', 'notes', 'pub_date', 'platforms']);
  assert.equal(manifest.version, '0.1.0');
  assert.equal(manifest.notes, '首个内测版');
  assert.equal(manifest.pub_date, '2026-12-05T00:00:00.000Z');
  assert.deepEqual(Object.keys(manifest.platforms), ['darwin-aarch64']);
  assert.deepEqual(manifest.platforms['darwin-aarch64'], {
    signature: 'MINISIGN_SIGNATURE',
    url: 'https://github.com/binder-app/binder/releases/download/v0.1.0/Binder_0.1.0_aarch64.app.tar.gz',
  });
});

test('buildLatestJson：universal 同时生成 aarch64 与 x86_64 键，指向同一 tar.gz', () => {
  const manifest = buildLatestJson({
    version: '0.1.1',
    target: 'universal-apple-darwin',
    baseUrl: 'https://example.com/releases/v0.1.1/',
    tarGzName: 'Binder_0.1.1_universal.app.tar.gz',
    signature: 'SIG',
  });
  assert.deepEqual(Object.keys(manifest.platforms).sort(), [
    'darwin-aarch64',
    'darwin-x86_64',
  ]);
  const urls = Object.values(manifest.platforms).map((entry) => entry.url);
  assert.equal(urls[0], urls[1]);
  assert.equal(
    urls[0],
    'https://example.com/releases/v0.1.1/Binder_0.1.1_universal.app.tar.gz',
  );
});

test('artifactFileNames / updaterPlatformKeys：target 映射稳定', () => {
  assert.deepEqual(
    artifactFileNames({ productName: 'Binder', version: '0.1.0', target: 'aarch64-apple-darwin' }),
    {
      dmg: 'Binder_0.1.0_aarch64.dmg',
      tarGz: 'Binder_0.1.0_aarch64.app.tar.gz',
    },
  );
  assert.deepEqual(updaterPlatformKeys('universal-apple-darwin'), [
    'darwin-aarch64',
    'darwin-x86_64',
  ]);
});

test('buildSha256Sums：按文件名排序、64 位小写十六进制、双空格分隔', () => {
  const sums = buildSha256Sums([
    { name: 'Binder.dmg', sha256: 'a'.repeat(64) },
    { name: 'Binder.app.tar.gz', sha256: 'b'.repeat(64) },
  ]);
  assert.equal(
    sums,
    `${'b'.repeat(64)}  Binder.app.tar.gz\n${'a'.repeat(64)}  Binder.dmg\n`,
  );
  assert.throws(() => buildSha256Sums([{ name: 'bad', sha256: 'not-a-hash' }]), /非法 SHA-256/);
});

test('detectToolchain：四项工具就绪判定与平台降级', () => {
  const ready = detectToolchain({
    platform: 'darwin',
    spawn: () => ({ status: 0, stdout: '/usr/bin/fake-tool\n' }),
  });
  assert.equal(ready.ready, true);
  assert.deepEqual(
    ready.tools.map((tool) => tool.name),
    ['xcrun', 'codesign', 'hdiutil', 'spctl'],
  );

  const missing = detectToolchain({
    platform: 'darwin',
    spawn: () => ({ status: 1, stdout: '' }),
  });
  assert.equal(missing.ready, false);
  assert.ok(missing.tools.every((tool) => tool.available === false));

  const linux = detectToolchain({ platform: 'linux' });
  assert.equal(linux.ready, false);
  assert.ok(linux.tools.every((tool) => tool.reason === '仅 macOS 可用'));
});

test('buildReleasePlan：完整串联构建、签名、公证、staple、Gatekeeper 验收', () => {
  const plan = buildReleasePlan({
    target: 'universal-apple-darwin',
    productName: 'Binder',
    mode: 'api-key',
    identity: VALID_IDENTITY,
    appPath: '/tmp/Binder.app',
    dmgPath: '/tmp/Binder.dmg',
    tarGzPath: '/tmp/Binder.app.tar.gz',
    zipPath: '/tmp/Binder.zip',
  });

  const commands = plan.map((step) => step.command).filter(Boolean);
  for (const required of ['npm', 'codesign', 'ditto', 'xcrun', 'hdiutil', 'tar', 'npx', 'spctl']) {
    assert.ok(commands.includes(required), `执行清单应包含 ${required}`);
  }
  assert.ok(plan.some((step) => step.args.includes('--options') && step.args.includes('runtime')));
  assert.ok(plan.some((step) => step.args.includes('notarytool')));
  assert.ok(plan.some((step) => step.args.includes('stapler')));
  assert.ok(plan.some((step) => step.args.includes('--timestamp')));
  assert.ok(plan.some((step) => step.args.includes('--entitlements')));
});

test('dry-run CLI：生成 latest.json / SHA256SUMS.txt，占位产物哈希可校验', (t) => {
  const outDir = makeTempDir(t, 'binder-release-dryrun-');
  const repoEntriesBefore = readdirSync(REPO_ROOT).sort();

  const result = spawnSync(
    process.execPath,
    [SCRIPT_PATH, '--dry-run', '--out-dir', outDir, '--notes', '内测版发布说明'],
    {
      cwd: os.tmpdir(),
      env: cleanEnv(),
      encoding: 'utf8',
    },
  );

  assert.equal(result.status, EXIT_CODES.ok, result.stderr);
  assert.match(result.stdout, /DRY-RUN/);
  assert.match(result.stdout, /npm run tauri build/);
  assert.match(result.stdout, /codesign/);
  assert.match(result.stdout, /notarytool/);
  assert.match(result.stdout, /stapler/);
  assert.match(result.stdout, /spctl/);
  assert.match(result.stdout, /未向仓库目录写入任何文件/);

  const latestPath = path.join(outDir, 'latest.json');
  const sumsPath = path.join(outDir, 'SHA256SUMS.txt');
  assert.ok(existsSync(latestPath));
  assert.ok(existsSync(sumsPath));

  const latest = JSON.parse(readFileSync(latestPath, 'utf8'));
  assert.equal(latest.version, '0.1.0');
  assert.equal(latest.notes, '内测版发布说明');
  assert.match(latest.pub_date, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.deepEqual(Object.keys(latest.platforms), ['darwin-aarch64']);
  assert.equal(
    latest.platforms['darwin-aarch64'].signature,
    'DRY_RUN_UNSIGNED_PLACEHOLDER',
  );
  assert.match(
    latest.platforms['darwin-aarch64'].url,
    /Binder_0\.1\.0_aarch64\.app\.tar\.gz$/,
  );

  const sumLines = readFileSync(sumsPath, 'utf8').trim().split('\n');
  assert.equal(sumLines.length, 2);
  for (const line of sumLines) {
    const [hash, name] = line.split(/\s+/);
    assert.match(hash, /^[0-9a-f]{64}$/);
    const actual = createHash('sha256')
      .update(readFileSync(path.join(outDir, name)))
      .digest('hex');
    assert.equal(hash, actual, `${name} 的 SHA-256 应与校验单一致`);
  }

  assert.deepEqual(readdirSync(REPO_ROOT).sort(), repoEntriesBefore);
  assert.equal(existsSync(path.join(REPO_ROOT, 'latest.json')), false);
});

test('dry-run CLI：拒绝把输出写进仓库目录', () => {
  const insideRepo = path.join(REPO_ROOT, '.release-dryrun-should-not-exist');
  const result = spawnSync(
    process.execPath,
    [SCRIPT_PATH, '--dry-run', '--out-dir', insideRepo],
    {
      cwd: os.tmpdir(),
      env: cleanEnv(),
      encoding: 'utf8',
    },
  );
  assert.equal(result.status, EXIT_CODES.usage);
  assert.match(result.stderr, /不能位于仓库内部/);
  assert.equal(existsSync(insideRepo), false);
});

test('executeRelease：用假 runner 验证无证书下的命令串联与清单落盘', (t) => {
  if (process.platform !== 'darwin') {
    t.skip('executeRelease 只在 macOS 上运行');
    return;
  }

  const repoRoot = makeTempDir(t, 'binder-release-fake-repo-');
  const outDir = makeTempDir(t, 'binder-release-fake-out-');
  const bundleRoot = path.join(
    repoRoot,
    'src-tauri',
    'target',
    'aarch64-apple-darwin',
    'release',
    'bundle',
  );
  const appPath = path.join(bundleRoot, 'macos', 'Binder.app');
  const dmgDir = path.join(bundleRoot, 'dmg');
  mkdirSync(appPath, { recursive: true });
  mkdirSync(dmgDir, { recursive: true });
  mkdirSync(path.join(repoRoot, 'src-tauri'), { recursive: true });
  writeFileSync(path.join(repoRoot, 'src-tauri', 'entitlements.plist'), '<plist/>');
  writeFileSync(path.join(dmgDir, 'Binder_0.1.0_aarch64.dmg'), 'fake-dmg');

  const executed = [];
  const tarGzPath = path.join(outDir, 'Binder_0.1.0_aarch64.app.tar.gz');
  const runner = (step) => {
    executed.push({ command: step.command, args: step.args });
    if (step.command === 'tar') {
      writeFileSync(tarGzPath, 'fake-updater-tar-gz');
    }
    if (step.command === 'npx') {
      writeFileSync(`${tarGzPath}.sig`, 'FAKE_MINISIGN_SIGNATURE\n');
    }
    return { status: 0 };
  };

  const result = executeRelease({
    options: { target: 'aarch64-apple-darwin', notes: '假 runner 发布' },
    metadata: { productName: 'Binder', version: '0.1.0' },
    envReport: {
      ok: true,
      identity: VALID_IDENTITY,
      mode: 'api-key',
      modeLabel: 'App Store Connect API Key',
      updaterSigning: true,
      missing: [],
      problems: [],
      warnings: [],
    },
    env: {
      ...VALID_API_ENV,
      RELEASE_BASE_URL: 'https://example.com/releases/download/v0.1.0',
    },
    outDir,
    repoRoot,
    log: () => {},
    runner,
  });

  const commandNames = executed.map((step) => step.command);
  assert.ok(commandNames.includes('npm'));
  assert.ok(commandNames.includes('hdiutil'));
  assert.ok(commandNames.includes('codesign'));
  assert.ok(commandNames.includes('ditto'));
  assert.ok(commandNames.includes('xcrun'));
  assert.ok(commandNames.includes('tar'));
  assert.ok(commandNames.includes('npx'));
  assert.ok(commandNames.includes('spctl'));
  assert.equal(
    executed.filter((step) => step.args.includes('notarytool')).length,
    2,
    '应对 app zip 与 DMG 各提交一次公证',
  );
  assert.equal(
    executed.filter((step) => step.args.includes('staple')).length,
    2,
    '应对 app 与 DMG 各装订一次票据',
  );

  const latest = JSON.parse(readFileSync(result.latestPath, 'utf8'));
  assert.equal(latest.notes, '假 runner 发布');
  assert.equal(
    latest.platforms['darwin-aarch64'].signature,
    'FAKE_MINISIGN_SIGNATURE',
  );
  assert.equal(
    latest.platforms['darwin-aarch64'].url,
    'https://example.com/releases/download/v0.1.0/Binder_0.1.0_aarch64.app.tar.gz',
  );

  const sums = readFileSync(result.sumsPath, 'utf8').trim().split('\n');
  assert.equal(sums.length, 2);
  for (const line of sums) {
    const [hash, name] = line.split(/\s+/);
    const actual = createHash('sha256')
      .update(readFileSync(path.join(outDir, name)))
      .digest('hex');
    assert.equal(hash, actual, `${name} 的 SHA-256 应与校验单一致`);
  }
  assert.equal(existsSync(path.join(outDir, '.work')), false);
});

test('--execute CLI：缺少证书与凭据时以退出码 3 快速失败且不创建输出目录', (t) => {
  const outDir = makeTempDir(t, 'binder-release-exec-');
  rmSync(outDir, { recursive: true, force: true });

  const result = spawnSync(
    process.execPath,
    [SCRIPT_PATH, '--execute', '--target', 'aarch64-apple-darwin', '--out-dir', outDir],
    {
      cwd: os.tmpdir(),
      env: cleanEnv(),
      encoding: 'utf8',
    },
  );

  assert.equal(result.status, EXIT_CODES.environment, result.stderr);
  assert.match(result.stderr, /APPLE_SIGNING_IDENTITY/);
  assert.match(result.stderr, /APPLE_API_KEY/);
  assert.match(result.stdout, /缺失清单/);
  assert.equal(existsSync(outDir), false);
});

// covers: BR-AG-OBS-002
test('assertReleaseBuildForbidsEvalTrace：正式发布配置放行，任意 eval-trace 注入硬拒绝', (t) => {
  // 真实仓库 Cargo.toml 默认特征不含 eval-trace
  assert.doesNotThrow(() =>
    assertReleaseBuildForbidsEvalTrace({
      repoRoot: REPO_ROOT,
      env: cleanEnv(),
      plan: [{ command: 'npm', args: ['run', 'tauri', 'build', '--', '--bundles', 'app,dmg'] }],
    }),
  );

  // 环境变量注入 eval-trace 拒绝
  assert.throws(
    () =>
      assertReleaseBuildForbidsEvalTrace({
        repoRoot: REPO_ROOT,
        env: cleanEnv({ CARGO_FEATURES: 'eval-trace' }),
        plan: [],
      }),
    /eval-trace/,
  );

  // 构建参数携带 eval-trace 拒绝
  assert.throws(
    () =>
      assertReleaseBuildForbidsEvalTrace({
        repoRoot: REPO_ROOT,
        env: cleanEnv(),
        plan: [{ command: 'npm', args: ['run', 'tauri', 'build', '--', '--features', 'eval-trace'] }],
      }),
    /eval-trace/,
  );

  // Cargo.toml default features 误包含 eval-trace 拒绝
  const badRepo = makeTempDir(t, 'binder-release-bad-cargo-');
  mkdirSync(path.join(badRepo, 'src-tauri'), { recursive: true });
  writeFileSync(
    path.join(badRepo, 'src-tauri', 'Cargo.toml'),
    '[package]\nname="binder"\n[features]\ndefault = ["eval-trace"]\neval-trace = []\n',
  );
  assert.throws(
    () =>
      assertReleaseBuildForbidsEvalTrace({
        repoRoot: badRepo,
        env: cleanEnv(),
        plan: [],
      }),
    (err) =>
      /eval-trace/.test(err.message) &&
      Array.isArray(err.details) &&
      err.details.some((d) => /default features/.test(d)),
  );
});
