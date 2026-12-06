// W-07 调用日志 / Trace 解析测试：坏行容错、半行截断、轮转合并、过滤与阶段瀑布白名单。

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildPhaseWaterfall,
  buildTraceIndex,
  filterSummaries,
  readLogRecords,
  sanitizePhaseDetail,
} from './admin_traces.mjs';

const DIR = mkdtempSync(join(tmpdir(), 'gw-admin-traces-'));

test.after(() => {
  rmSync(DIR, { recursive: true, force: true });
});

function writeFile(name, contents) {
  const path = join(DIR, name);
  writeFileSync(path, contents, 'utf8');
  return path;
}

test('坏行容错：非法 JSON / 非对象 / 缺 requestId 被跳过并计数，不影响有效行', async () => {
  const backup = writeFile(
    'gateway.log.1',
    [
      '{"ts":"2026-12-05T00:00:00.000Z","requestId":"r-old","phase":"request_received","elapsedMs":0}',
      '{not-json',
      '[1,2,3]',
      '{"phase":"no-request-id"}',
      '{"ts":"2026-12-05T00:00:00.001Z","requestId":"r-old","phase":"gate_passed","elapsedMs":1,"userId":"u_1"}',
      '',
    ].join('\n'),
  );
  const current = writeFile(
    'gateway.log',
    [
      '{"ts":"2026-12-05T01:00:00.000Z","requestId":"r-new","phase":"request_received","elapsedMs":0}',
      '{"ts":"2026-12-05T01:00:00.002Z","requestId":"r-new","phase":"gate_passed","elapsedMs":2,"userId":"u_2"}',
    ].join('\n') + '\n',
  );

  const { records, stats } = await readLogRecords([backup, current]);
  assert.equal(records.length, 4);
  assert.equal(stats.parsed, 4);
  assert.equal(stats.malformed_lines, 1);
  assert.equal(stats.ignored_lines, 2);
  assert.equal(stats.partial_tail, 0);
  assert.equal(stats.files.length, 2);
  assert.equal(stats.missing_files, 0);

  const { summaries } = buildTraceIndex(records);
  assert.equal(summaries.length, 2);
  assert.equal(summaries[0].request_id, 'r-new');
  assert.equal(summaries[1].user_id, 'u_1');
});

test('半行容错：结尾无换行视为未完成写入，不解析也不计为坏行', async () => {
  const file = writeFile(
    'partial.log',
    '{"ts":"2026-12-05T00:00:00.000Z","requestId":"r-ok","phase":"request_received","elapsedMs":0}\n'
      + '{"ts":"2026-12-05T00:00:00.001Z","requestId":"r-cut","phase":"request_rec',
  );
  const { records, stats } = await readLogRecords([file]);
  assert.equal(records.length, 1);
  assert.equal(stats.malformed_lines, 0);
  assert.equal(stats.partial_tail, 1);
  assert.equal(stats.files[0].partial_tail, 1);
});

test('单文件读取上限：截断时保留已解析记录并显式标记 truncated', async () => {
  const line = (id) => `{"ts":"2026-12-05T00:00:00.000Z","requestId":"${id}","phase":"p"}`;
  const file = writeFile('large.log', `${line('r1')}\n${line('r2')}\n${line('r3')}\n`);
  const { records, stats } = await readLogRecords([file], { maxBytesPerFile: 70 });
  assert.equal(stats.truncated, true);
  assert.equal(stats.files[0].truncated, true);
  assert.equal(records.length, 1);
  assert.equal(records[0].requestId, 'r1');
});

test('缺失文件不致命：missing_files 计数、记录为空', async () => {
  const { records, stats } = await readLogRecords([join(DIR, 'does-not-exist.log')]);
  assert.equal(records.length, 0);
  assert.equal(stats.missing_files, 1);
});

function record(requestId, phase, elapsedMs, ts, extra = {}) {
  return { ts, requestId, phase, elapsedMs, ...extra };
}

const HASH_A = 'a'.repeat(64);

const BASE = [
  record('r1', 'request_received', 0, '2026-12-05T00:00:00.000Z', { turnId: 't-1', modelCallRound: '1' }),
  record('r1', 'gate_passed', 2, '2026-12-05T00:00:00.002Z', { userId: 'u_alpha' }),
  record('r1', 'request_accepted', 3, '2026-12-05T00:00:00.003Z', {
    userId: 'u_alpha',
    keySource: 'env',
    messageCount: 2,
    toolCount: 1,
    requestedMaxTokens: 100,
  }),
  record('r1', 'upstream_request_started', 10, '2026-12-05T00:00:00.010Z', {
    provider: 'deepseek',
    model: 'deepseek-flash',
  }),
  record('r1', 'upstream_completion_observed', 90, '2026-12-05T00:00:00.090Z', {
    stopReason: 'stop',
    textUtf8Bytes: 5,
    textSha256: HASH_A,
    contentDeltaCount: 1,
    // 以下字段在真实日志里不应出现；测试纵深防御：即便出现也绝不回显。
    content: 'SECRET_BODY',
    preview: 'SECRET_BODY',
    messages: [{ role: 'user', content: 'SECRET_BODY' }],
  }),
  record('r1', 'upstream_capacity_summary', 95, '2026-12-05T00:00:00.095Z', {
    usage: {
      promptTokens: 10,
      completionTokens: 2,
      totalTokens: 12,
      cacheReadTokens: 8,
      reasoningTokens: 1,
    },
    pendingToolArguments: [
      { toolName: 'search', argumentsUtf8Bytes: 4, argumentsSha256: 'b'.repeat(64), jsonValid: true, preview: 'SECRET_BODY' },
    ],
    partialArgumentPreviews: [{ preview: 'SECRET_BODY' }],
  }),
  record('r1', 'invoke_completed', 100, '2026-12-05T00:00:00.100Z', {
    status: 'ok',
    stopReason: 'stop',
    usage: {
      promptTokens: 10,
      completionTokens: 2,
      totalTokens: 12,
      cacheReadTokens: 8,
      reasoningTokens: 1,
    },
    completionObserved: true,
    contentChunkCount: 1,
    textUtf8Bytes: 5,
    textSha256: HASH_A,
  }),
  record('r2', 'request_received', 0, '2026-12-05T00:10:00.000Z', { turnId: 't-2' }),
  record('r2', 'gate_passed', 1, '2026-12-05T00:10:00.001Z', { userId: 'u_beta' }),
  record('r2', 'upstream_request_started', 8, '2026-12-05T00:10:00.008Z', {
    provider: 'openai',
    model: 'gpt-4o-mini',
  }),
  record('r2', 'invoke_completed', 40, '2026-12-05T00:10:00.040Z', {
    status: 'upstream_http_error',
    upstreamStatus: 500,
    errorCode: 'GW_UPSTREAM',
  }),
  record('r3', 'request_received', 0, '2026-12-05T00:20:00.000Z', { turnId: 't-3' }),
];

test('请求聚合：provider/model/user/usage/status 归并，in_progress 与 error 分类正确', () => {
  const { summaries, entries } = buildTraceIndex(BASE);
  assert.equal(summaries.length, 3);
  const byId = new Map(summaries.map((item) => [item.request_id, item]));

  const r1 = byId.get('r1');
  assert.equal(r1.provider, 'deepseek');
  assert.equal(r1.model, 'deepseek-flash');
  assert.equal(r1.user_id, 'u_alpha');
  assert.equal(r1.turn_id, 't-1');
  assert.equal(r1.model_call_round, '1');
  assert.equal(r1.status, 'ok');
  assert.equal(r1.is_error, false);
  assert.equal(r1.elapsed_ms, 100);
  assert.equal(r1.key_source, 'env');
  assert.equal(r1.message_count, 2);
  assert.equal(r1.tool_count, 1);
  assert.equal(r1.phase_count, 7);
  assert.deepEqual(r1.usage, {
    prompt_tokens: 10,
    completion_tokens: 2,
    total_tokens: 12,
    cache_read_tokens: 8,
    reasoning_tokens: 1,
  });
  assert.equal(r1.completion_observed, true);
  assert.equal(r1.text_sha256, HASH_A);

  const r2 = byId.get('r2');
  assert.equal(r2.status, 'upstream_http_error');
  assert.equal(r2.is_error, true);
  assert.equal(r2.error_code, 'GW_UPSTREAM');
  assert.equal(r2.upstream_status, 500);

  const r3 = byId.get('r3');
  assert.equal(r3.status, 'in_progress');
  assert.equal(r3.is_error, false);
  assert.equal(r3.finished_at, null);

  assert.deepEqual(entries.get('r1').phases.length, 7);
});

test('过滤：userId / turnId / requestId / provider / status=error / since', () => {
  const { summaries } = buildTraceIndex(BASE);
  assert.equal(filterSummaries(summaries, { userId: 'u_alpha' }).length, 1);
  assert.equal(filterSummaries(summaries, { userId: 'u_beta' })[0].request_id, 'r2');
  assert.equal(filterSummaries(summaries, { turnId: 't-3' })[0].request_id, 'r3');
  assert.equal(filterSummaries(summaries, { requestId: 'r2' })[0].request_id, 'r2');
  assert.equal(filterSummaries(summaries, { provider: 'deepseek' }).length, 1);
  assert.equal(filterSummaries(summaries, { status: 'error' }).length, 1);
  assert.equal(filterSummaries(summaries, { status: 'error' })[0].request_id, 'r2');
  assert.equal(filterSummaries(summaries, { status: 'in_progress' })[0].request_id, 'r3');
  assert.equal(filterSummaries(summaries, { status: 'ok' })[0].request_id, 'r1');
  assert.equal(filterSummaries(summaries, { since: '2026-12-05T00:15:00.000Z' }).length, 1);
  assert.equal(filterSummaries(summaries, { until: '2026-12-05T00:15:00.000Z' }).length, 2);
  assert.equal(filterSummaries(summaries, {}).length, 3);
});

test('阶段瀑布：elapsed/delta 单调，且白名单剔除 content/messages/preview 等正文', () => {
  const { entries } = buildTraceIndex(BASE);
  const waterfall = buildPhaseWaterfall(entries.get('r1').phases);

  assert.equal(waterfall[0].phase, 'request_received');
  assert.equal(waterfall[0].elapsed_ms, 0);
  assert.equal(waterfall[0].delta_ms, 0);
  assert.equal(waterfall[1].delta_ms, 2);
  assert.equal(waterfall[2].delta_ms, 1);
  assert.equal(waterfall[3].delta_ms, 7);
  assert.equal(waterfall[4].delta_ms, 80);
  assert.equal(waterfall[6].delta_ms, 5);

  const serialized = JSON.stringify(waterfall);
  assert.ok(!serialized.includes('SECRET_BODY'));
  assert.ok(!serialized.includes('"content"'));
  assert.ok(!serialized.includes('"messages"'));
  assert.ok(!serialized.includes('"preview"'));
  assert.ok(!serialized.includes('partialArgumentPreviews'));

  const completion = waterfall.find((item) => item.phase === 'upstream_completion_observed');
  assert.equal(completion.detail.stopReason, 'stop');
  assert.equal(completion.detail.textSha256, HASH_A);
  assert.equal(completion.detail.content, undefined);

  const capacity = waterfall.find((item) => item.phase === 'upstream_capacity_summary');
  assert.deepEqual(capacity.detail.usage, {
    prompt_tokens: 10,
    completion_tokens: 2,
    total_tokens: 12,
    cache_read_tokens: 8,
    reasoning_tokens: 1,
  });
  assert.equal(capacity.detail.pending_tool_arguments[0].tool_name, 'search');
  assert.equal(capacity.detail.pending_tool_arguments[0].preview, undefined);
  assert.equal(capacity.detail.partialArgumentPreviews, undefined);
});

test('sanitizePhaseDetail：未知字段与敏感字段一律丢弃', () => {
  const detail = sanitizePhaseDetail({
    phase: 'upstream_http_error',
    status: 500,
    errorCode: 'GW_X',
    content: 'x',
    text: 'x',
    prompt: 'x',
    api_key: 'x',
    envelope: 'x',
    arbitrary_field: 'x',
    usage: { promptTokens: 1, weird: 2 },
    counts: { nested: 1 },
  });
  assert.deepEqual(detail, { status: 500, errorCode: 'GW_X', usage: { prompt_tokens: 1 } });
});

test('OBS-M0 关联字段：透传 attempt / purpose / evalCaseId 且继续剔除敏感字段', () => {
  const records = [
    {
      ts: '2026-12-06T06:00:00.000Z',
      requestId: 'req-obs-1',
      turnId: 'turn-obs-1',
      modelCallRound: '2',
      attempt: 2,
      purpose: 'compaction',
      evalCaseId: 'E23',
      phase: 'request_received',
      elapsedMs: 1,
      prompt: 'MUST_DROP',
    },
    {
      ts: '2026-12-06T06:00:01.000Z',
      requestId: 'req-obs-1',
      turnId: 'turn-obs-1',
      modelCallRound: '2',
      attempt: 2,
      purpose: 'compaction',
      evalCaseId: 'E23',
      phase: 'invoke_completed',
      elapsedMs: 1000,
      status: 'ok',
      stopReason: 'stop',
      completionObserved: true,
    },
  ];
  const { summaries, entries } = buildTraceIndex(records);
  assert.equal(summaries.length, 1);
  assert.equal(summaries[0].attempt, 2);
  assert.equal(summaries[0].purpose, 'compaction');
  assert.equal(summaries[0].eval_case_id, 'E23');

  const waterfall = buildPhaseWaterfall(entries.get('req-obs-1').phases);
  assert.equal(waterfall[0].detail.purpose, 'compaction');
  assert.equal(waterfall[0].detail.evalCaseId, 'E23');
  assert.equal(waterfall[0].detail.attempt, 2);
  assert.equal(waterfall[0].detail.prompt, undefined);
});
