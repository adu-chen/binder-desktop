import { test, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { DRIVER_REGISTRY, MAX_TOKENS_TIERS, PROVIDERS, VISION_DOWNGRADE_TEXT, classifyUpstreamStreamFailure, deepSeekImageTokens, isUnsupportedModalityError, probeByokConnection, probeModelCapabilities, registerProviderDriver, resolveUpstreamMaxTokens, streamProvider } from './providers.mjs';
import { MODEL_CATALOG } from './model_catalog.mjs';

function providerResponse(events, chunkSize = Number.MAX_SAFE_INTEGER) {
  const bytes = events instanceof Uint8Array ? events : new TextEncoder().encode(
    typeof events === 'string' ? events : events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''));
  return new Response(new ReadableStream({
    start(controller) {
      for (let start = 0; start < bytes.length; start += chunkSize) controller.enqueue(bytes.slice(start, start + chunkSize));
      controller.close();
    },
  }), { status: 200 });
}

async function runProvider(events, provider = { kind: 'openai', url: 'https://example.invalid/stream' }, options = {}) {
  const originalFetch = globalThis.fetch;
  const writes = [];
  const stages = [];
  const requests = [];
  let error;
  globalThis.fetch = async (_url, request) => {
    requests.push(JSON.parse(request.body));
    return options.response ?? providerResponse(events, options.chunkSize);
  };
  try {
    await streamProvider(
      provider,
      {
        model: options.model ?? 'fixed',
        messages: options.messages ?? [{ role: 'user', content: 'fixed' }],
        apiKey: 'test-only',
        maxTokens: options.maxTokens,
        maxTokensTier: options.maxTokensTier,
        tools: options.tools,
        sessionId: options.sessionId,
        promptCacheKey: options.promptCacheKey,
        purpose: options.purpose,
        disableThinking: options.disableThinking,
      },
      { write: (value) => { writes.push(value); options.onWrite?.(value); } },
      {
        signal: options.signal,
        onStage: (phase, detail) => stages.push({ phase, detail }),
        ttfbTimeoutMs: options.ttfbTimeoutMs,
        idleTimeoutMs: options.idleTimeoutMs,
        partialArgumentAudit: options.partialArgumentAudit === true,
      },
    );
  } catch (caught) {
    if (!options.captureError) throw caught;
    error = caught;
  } finally {
    globalThis.fetch = originalFetch;
  }
  return { output: writes.join(''), stages, error, requests };
}

test('reasoning produces content-free progress, never reasoning text or completion', async () => {
  const { output, stages } = await runProvider([
    { choices: [{ delta: { reasoning_content: 'private reasoning marker' } }] },
    { choices: [{ delta: { reasoning_content: 'another private marker' } }] },
    { choices: [{ delta: { content: 'visible' } }] },
    { choices: [{ delta: {}, finish_reason: 'stop' }] },
  ]);
  expect(output).toMatch(/event: progress\ndata: {"phase":"reasoning"}/);
  expect(output).toMatch(/event: chunk\ndata: {"text":"visible"}/);
  const doneFrame = output.split('\n\n').find((part) => part.startsWith('event: done'));
  expect(JSON.parse(doneFrame.slice(doneFrame.indexOf('data: ') + 6))).toEqual({
    stop_reason: 'stop', text_proof: { textUtf8Bytes: 7, contentDeltaCount: 1,
      textSha256: createHash('sha256').update('visible').digest('hex') },
    completion_observation: { requestedMaxTokens: null, usage: null, pendingToolArguments: [] },
  });
  expect(output).not.toMatch(/private reasoning marker|another private marker/);
  const summary = stages.find((stage) => stage.phase === 'upstream_delta_summary');
  expect(summary.detail.reasoningDeltaCount).toBe(2);
  expect(summary.detail.contentDeltaCount).toBe(1);
  expect(stages.filter((stage) => stage.phase === 'upstream_reasoning_progress')).toHaveLength(1);
});

test('DeepSeek Flash keeps thinking enabled and only tightens temperature', async () => {
  const flash = await runProvider([], PROVIDERS.deepseek, { model: 'deepseek-flash', maxTokens: 16384 });
  expect(flash.requests[0].thinking).toEqual({ type: 'enabled' });
  expect(flash.requests[0].temperature).toBe(0.4);
  expect(flash.requests[0].max_tokens).toBe(16384);
  expect(flash.requests[0].stream).toBe(true);
  // 目录外模型名不下发 thinking，避免改变上游默认行为。
  const legacy = await runProvider([], PROVIDERS.deepseek, { model: 'deepseek-chat', maxTokens: 8192 });
  expect(legacy.requests[0]).not.toHaveProperty('thinking');
  expect(legacy.requests[0].model).toBe('deepseek-chat');
});

test('DeepSeek compaction / disableThinking disables thinking so reasoning cannot exhaust output budget', async () => {
  const compactionFlash = await runProvider([], PROVIDERS.deepseek, {
    model: 'deepseek-flash',
    maxTokens: 4096,
    purpose: 'compaction',
  });
  expect(compactionFlash.requests[0].thinking).not.toEqual({ type: 'enabled' });
  expect(compactionFlash.requests[0].thinking).toEqual({ type: 'disabled' });
  expect(compactionFlash.requests[0].max_tokens).toBe(4096);

  const explicitDisablePro = await runProvider([], PROVIDERS.deepseek, {
    model: 'deepseek-v4-pro',
    maxTokens: 4096,
    disableThinking: true,
  });
  expect(explicitDisablePro.requests[0].thinking).not.toEqual({ type: 'enabled' });
  expect(explicitDisablePro.requests[0].thinking).toEqual({ type: 'disabled' });

  const legacyCompaction = await runProvider([], PROVIDERS.deepseek, {
    model: 'deepseek-chat',
    maxTokens: 4096,
    purpose: 'compaction',
  });
  // 目录外模型只有在显式抑制思考时才下发 disabled，绝不留下「思考吃光输出预算」的路径。
  expect(legacyCompaction.requests[0].thinking).toEqual({ type: 'disabled' });
});

test('DeepSeek thinking blocks are captured for tool-call replay without exposing private text', async () => {
  const events = [
    { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'plan step' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig-plan' } },
    { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'call-1', name: 'read_doc' } },
    { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{}' } },
    { type: 'message_delta', delta: { stop_reason: 'tool_use' } },
  ];
  const captured = await runProvider(events, PROVIDERS.deepseek, { model: 'deepseek-flash' });
  const frame = JSON.parse(captured.output.split('\n\n').find((part) => part.startsWith('event: tool_calls')).split('\ndata: ')[1]);
  expect(frame.tool_calls).toEqual([{ id: 'call-1', name: 'read_doc', arguments: '{}' }]);
  expect(frame.reasoning_state).toEqual({
    driver: 'anthropic',
    thinking_blocks: [{ type: 'thinking', thinking: 'plan step', signature: 'sig-plan' }],
  });
  // 思考正文不进入可见正文，也不进入任何 chunk 事件。
  expect(captured.output).not.toMatch(/event: chunk\ndata: [^\n]*plan step/);

  // 回放：thinking 必须在 tool_use 之前原样回传（缺 signature 时上游 400）。
  const replay = await runProvider(
    [{ type: 'message_delta', delta: { stop_reason: 'end_turn' } }],
    PROVIDERS.deepseek,
    {
      model: 'deepseek-flash',
      messages: [
        { role: 'user', content: 'hi' },
        {
          role: 'assistant',
          content: '',
          tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'read_doc', arguments: '{}' } }],
          _reasoning_state: frame.reasoning_state,
        },
        { role: 'tool', tool_call_id: 'call-1', content: 'done' },
      ],
    },
  );
  const assistant = replay.requests[0].messages.find((m) => m.role === 'assistant');
  expect(assistant.content[0]).toEqual({ type: 'thinking', thinking: 'plan step', signature: 'sig-plan' });
  expect(assistant.content[1]).toMatchObject({ type: 'tool_use', id: 'call-1', name: 'read_doc' });
  expect(assistant).not.toHaveProperty('_reasoning_state');
  expect(assistant.reasoning_content).toBeUndefined();
});

test('streamed tool arguments refresh idle progress without revealing argument content', async () => {
  const privateArgument = '{"body":"private payload"}';
  const { output, stages } = await runProvider([
    { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call-1', function: { name: 'binder_tool_batch', arguments: privateArgument } }] } }] },
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
  ]);
  expect(output).toMatch(/event: progress\ndata: {"phase":"tool_arguments"}/);
  const progress = output.split('\n\n').find((part) => part.startsWith('event: progress'));
  expect(progress).not.toContain(privateArgument);
  expect(stages.find((stage) => stage.phase === 'upstream_delta_summary').detail.toolArgumentDeltaCount).toBe(1);
  expect(output).toMatch(/event: tool_calls/);
});

test('upstream stop and length remain distinct and carry identical content-basis proof', async () => {
  for (const stopReason of ['stop', 'length', 'content_filter']) {
    const body = '<binder-turn-control>{}</binder-turn-control>\n\n| A | 未写完';
    const { output, stages } = await runProvider([
      { choices: [{ delta: { content: body.slice(0, 11) } }] },
      { choices: [{ delta: { content: body.slice(11) } }] },
      { choices: [{ delta: {}, finish_reason: stopReason }] },
    ], undefined, { chunkSize: 1 });
    const done = JSON.parse(output.split('\n\n').find(p => p.startsWith('event: done')).split('\ndata: ')[1]);
    expect(done.stop_reason).toBe(stopReason);
    expect(done.text_proof).toEqual({ textUtf8Bytes: Buffer.byteLength(body),
      textSha256: createHash('sha256').update(body).digest('hex'), contentDeltaCount: 2 });
    expect(stages.find(s => s.phase === 'upstream_completion_observed').detail.stopReason).toBe(stopReason);
  }
});

test('explicit output limits reach the real provider request and invalid limits never fetch', async () => {
  for (const provider of [{ kind: 'openai', url: 'https://example.invalid/stream' },
    { kind: 'anthropic', url: 'https://example.invalid/stream' }]) {
    const { requests, stages } = await runProvider([], provider, { maxTokens: 8192 });
    expect(requests).toHaveLength(1);
    expect(requests[0].max_tokens).toBe(8192);
    expect(stages.find(s => s.phase === 'upstream_request_configured').detail.requestedMaxTokens).toBe(8192);
    for (const maxTokens of [0, -1, 1.5, '8192', Number.MAX_SAFE_INTEGER + 1]) {
      const rejected = await runProvider([], provider, { maxTokens, captureError: true });
      expect(rejected.error.code).toBe('GW_REQUEST_INVALID');
      expect(rejected.requests).toEqual([]);
    }
  }
});

test('length retains trailing usage and incomplete arguments as metadata, never executable calls', async () => {
  const argumentsText = '{"initialContent":"' + 'PRIVATE_DOCUMENT'.repeat(5000);
  const { output, stages, requests } = await runProvider([
    { choices: [{ delta: { tool_calls: [{ index: 0, id: 'partial', function: { name: 'binder_tool_batch', arguments: argumentsText } }] } }] },
    { choices: [{ delta: {}, finish_reason: 'length' }] },
    { choices: [], usage: { prompt_tokens: 11000, completion_tokens: 8192, total_tokens: 19192,
      completion_tokens_details: { reasoning_tokens: 0 }, secret: 'PRIVATE_USAGE' } },
  ], undefined, { maxTokens: 8192, chunkSize: 1024 });
  expect(requests[0].max_tokens).toBe(8192);
  const done = JSON.parse(output.split('\n\n').find(p => p.startsWith('event: done')).split('\ndata: ')[1]);
  expect(done.stop_reason).toBe('length');
  expect(done.completion_observation).toEqual({ requestedMaxTokens: 8192,
    usage: { promptTokens: 11000, completionTokens: 8192, totalTokens: 19192, reasoningTokens: 0, cacheReadTokens: null, cacheWriteTokens: null },
    pendingToolArguments: [{ toolIndex: 0, toolName: 'binder_tool_batch',
      argumentsUtf8Bytes: Buffer.byteLength(argumentsText),
      argumentsSha256: createHash('sha256').update(argumentsText).digest('hex'), jsonValid: false }] });
  expect(output).not.toContain('event: tool_calls');
  expect(output + JSON.stringify(stages)).not.toMatch(/PRIVATE_DOCUMENT|PRIVATE_USAGE/);
});

test('partial argument audit is opt-in and bounded to 400 characters per tool', async () => {
  const argumentsText = '{"initialContent":"' + 'PRIVATE_DOCUMENT'.repeat(5000);
  const events = [
    { choices: [{ delta: { tool_calls: [{ index: 0, id: 'partial', function: { name: 'docx_edit', arguments: argumentsText } }] } }] },
    { choices: [{ delta: {}, finish_reason: 'length' }] },
  ];
  const off = await runProvider(events, undefined, { maxTokens: 8192 });
  expect(off.output).not.toContain('pendingToolArgumentPreviews');
  expect(off.output + JSON.stringify(off.stages)).not.toMatch(/PRIVATE_DOCUMENT/);

  const on = await runProvider(events, undefined, { maxTokens: 8192, partialArgumentAudit: true });
  const done = JSON.parse(on.output.split('\n\n').find((p) => p.startsWith('event: done')).split('\ndata: ')[1]);
  const previews = done.completion_observation.pendingToolArgumentPreviews;
  expect(previews).toHaveLength(1);
  expect(previews[0].toolName).toBe('docx_edit');
  expect(previews[0].preview.length).toBeLessThanOrEqual(400);
  expect(previews[0].preview.startsWith('{"initialContent":"PRIVATE_DOCUMENT')).toBe(true);
  // 参数预览只出现在显式审计的 done 帧；stage 日志仍不含正文。
  expect(JSON.stringify(on.stages)).not.toMatch(/PRIVATE_DOCUMENT/);
});

test('DeepSeek Messages usage maps thinking tokens and cache reads into normalized accounting', async () => {
  const { output } = await runProvider([
    { type: 'message_start', message: { usage: { input_tokens: 10, cache_read_input_tokens: 128, cache_creation_input_tokens: 2 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'call-9', name: 'ui_capture_visual' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{}' } },
    { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 20, output_tokens_details: { thinking_tokens: 7 } } },
  ], PROVIDERS.deepseek, { model: 'deepseek-flash' });
  const frame = JSON.parse(output.split('\n\n').find((part) => part.startsWith('event: tool_calls')).split('\ndata: ')[1]);
  expect(frame.usage).toEqual({
    promptTokens: 140,
    completionTokens: 20,
    totalTokens: null,
    reasoningTokens: 7,
    cacheReadTokens: 128,
    cacheWriteTokens: 2,
  });
});

test('Anthropic max_tokens retains input/output usage and rejects partial tool use', async () => {
  const { output } = await runProvider([
    { type: 'message_start', message: { usage: { input_tokens: 321, output_tokens: 0 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'partial', name: 'binder_tool_batch' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"calls":[' } },
    { type: 'message_delta', delta: { stop_reason: 'max_tokens' }, usage: { output_tokens: 8192 } },
  ], { kind: 'anthropic', url: 'https://example.invalid/stream' }, { maxTokens: 8192 });
  const done = JSON.parse(output.split('\n\n').find(p => p.startsWith('event: done')).split('\ndata: ')[1]);
  expect(done.stop_reason).toBe('max_tokens');
  expect(done.completion_observation.usage).toEqual({ promptTokens: 321, completionTokens: 8192, totalTokens: null, reasoningTokens: null, cacheReadTokens: null, cacheWriteTokens: null });
  expect(done.completion_observation.pendingToolArguments[0].jsonValid).toBe(false);
  expect(output).not.toContain('event: tool_calls');
});

test('a damaged tail after tool completion cannot release an executable batch', async () => {
  const raw = 'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call","function":{"name":"binder_tool_batch","arguments":"{}"}}]},"finish_reason":"tool_calls"}]}\n\ndata: {BAD_TAIL}\n\n';
  const { output, error } = await runProvider(raw, undefined, { captureError: true, chunkSize: 1 });
  expect(error.code).toBe('GW_PROVIDER_PROTOCOL');
  expect(output).not.toContain('event: tool_calls');
});

test('reasoning-only stream remains incomplete despite a progress event', async () => {
  const { output, stages } = await runProvider([
    { choices: [{ delta: { reasoning_content: 'private reasoning marker' } }] },
  ]);
  expect(output).toMatch(/event: progress/);
  expect(output).not.toMatch(/event: done|event: chunk|private reasoning marker/);
  expect(stages.find((stage) => stage.phase === 'upstream_delta_summary').detail.contentDeltaCount).toBe(0);
});

test('reasoning progress leaves fragmented native tool-call completion intact', async () => {
  const { output } = await runProvider([
    { choices: [{ delta: { reasoning_content: 'private reasoning marker' } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call-1', function: { name: 'workspace_glob', arguments: '{"pattern":' } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"*.txt"}' } }] } }] },
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
  ]);
  expect(output).toMatch(/event: progress/);
  expect(output).toMatch(/event: tool_calls/);
  expect(output).not.toMatch(/event: done|private reasoning marker/);
  const frame = output.split('\n\n').find((part) => part.startsWith('event: tool_calls'));
  const calls = JSON.parse(frame.slice(frame.indexOf('data: ') + 6)).tool_calls;
  expect(calls).toEqual([{ id: 'call-1', name: 'workspace_glob', arguments: '{"pattern":"*.txt"}' }]);
});

test('Anthropic keepalive and hidden thinking preserve tool-use without exposing private deltas', async () => {
  const { output, stages } = await runProvider([
    { type: 'ping' },
    { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'private thought' } },
    { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'call-2', name: 'workspace_glob' } },
    { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"pattern":"*.txt"}' } },
    { type: 'message_delta', delta: { stop_reason: 'tool_use' } },
  ], { kind: 'anthropic', url: 'https://example.invalid/stream' });
  expect(output).toMatch(/event: progress\ndata: {"phase":"upstream"}/);
  expect(output).toMatch(/event: tool_calls/);
  expect(output).not.toMatch(/private thought|event: chunk|event: done/);
  const frame = output.split('\n\n').find((part) => part.startsWith('event: tool_calls'));
  const calls = JSON.parse(frame.slice(frame.indexOf('data: ') + 6)).tool_calls;
  expect(calls).toEqual([{ id: 'call-2', name: 'workspace_glob', arguments: '{"pattern":"*.txt"}' }]);
  expect(stages.some((stage) => stage.phase === 'upstream_keepalive_progress')).toBe(true);
});

test('native HTML arguments survive every byte boundary and carry the original UTF8 fingerprint', async () => {
  const args = JSON.stringify({ control: { nextAction: 'tool' }, calls: [{ toolName: 'plan_workspace_operation', params: {
    operations: [{ kind: 'create_document', targetPath: 'empty.html', resourceKind: 'file' }],
    initialContent: '<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>中文🙂\n"\\</body></html>',
  } }] });
  const pieces = [args.slice(0, 31), args.slice(31, 80), args.slice(80)];
  const events = pieces.map((argumentsPart, i) => ({ choices: [{ delta: { tool_calls: [{ index: 0,
    ...(i === 0 ? { id: 'create-1' } : {}), function: { ...(i === 0 ? { name: 'binder_tool_batch' } : {}), arguments: argumentsPart },
  }] } }] }));
  events.push({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] });
  for (const chunkSize of [1, 2, 7, 64, 1024]) {
    const { output, stages } = await runProvider(events, undefined, { chunkSize });
    const frame = output.split('\n\n').find((part) => part.startsWith('event: tool_calls'));
    const actual = JSON.parse(frame.slice(frame.indexOf('data: ') + 6)).tool_calls;
    expect(actual).toEqual([{ id: 'create-1', name: 'binder_tool_batch', arguments: args }]);
    const observed = stages.find((stage) => stage.phase === 'upstream_tool_arguments_complete').detail;
    const toolEnvelope = JSON.parse(frame.slice(frame.indexOf('data: ') + 6));
    expect(toolEnvelope.argument_proofs).toEqual([observed]);
    expect(observed.argumentsUtf8Bytes).toBe(Buffer.byteLength(args));
    expect(observed.argumentsSha256).toBe(createHash('sha256').update(args).digest('hex'));
    expect(JSON.stringify(observed)).not.toContain('initialContent');
    expect(stages.find((stage) => stage.phase === 'upstream_text_fingerprint').detail.streamComplete).toBe(true);
  }
});

test('a malformed middle frame cannot be swallowed and forwarded as truncated tool arguments', async () => {
  const before = { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call', function: { name: 'binder_tool_batch', arguments: '{"control":' } }] } }] };
  const after = { choices: [{ delta: {}, finish_reason: 'tool_calls' }] };
  const raw = `data: ${JSON.stringify(before)}\n\ndata: {BROKEN_PRIVATE_FRAGMENT}\n\ndata: ${JSON.stringify(after)}\n\n`;
  for (const chunkSize of [1, 11, 4096]) {
    const { output, stages, error } = await runProvider(raw, undefined, { chunkSize, captureError: true });
    expect(error.code).toBe('GW_PROVIDER_PROTOCOL');
    expect(error.message).toBe('Provider SSE protocol rejected: invalid_json_frame');
    expect(output).not.toContain('event: tool_calls');
    expect(stages.find((stage) => stage.phase === 'upstream_frame_rejected').detail).toEqual({ frameOrdinal: 2, reasonCode: 'invalid_json_frame' });
    expect(stages.find((stage) => stage.phase === 'upstream_text_fingerprint').detail.streamComplete).toBe(false);
    expect(JSON.stringify(stages)).not.toContain('PRIVATE');
  }
});

test('UTF8 corruption and incomplete tails fail closed, including after a finish frame', async () => {
  const valid = 'data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\n';
  for (const [raw, reasonCode] of [
    ['data: {"choices":[]}', 'incomplete_event'],
    ['data: {"choices":[]}\n', 'incomplete_event'],
    [new Uint8Array([100, 97, 116, 97, 58, 32, 255, 10, 10]), 'invalid_utf8'],
    [valid + 'data: {BROKEN}\n\n', 'invalid_json_frame'],
  ]) {
    const { error, stages } = await runProvider(raw, undefined, { chunkSize: 1, captureError: true });
    expect(error.code).toBe('GW_PROVIDER_PROTOCOL');
    expect(stages.find((stage) => stage.phase === 'upstream_frame_rejected').detail.reasonCode).toBe(reasonCode);
    expect(stages.find((stage) => stage.phase === 'upstream_text_fingerprint').detail.streamComplete).toBe(false);
  }
});

test('SSE comments, empty heartbeats, CRLF multiline data and DONE preserve visible text exactly', async () => {
  const raw = ': ping\r\n\r\ndata: \r\n\r\nevent: message\r\ndata: {"choices":[\r\ndata: {"delta":{"content":"中文🙂"},"finish_reason":"stop"}]}\r\n\r\ndata: [DONE]\r\n\r\n';
  const { output, stages } = await runProvider(raw, undefined, { chunkSize: 1 });
  expect(output).toContain('data: {"text":"中文🙂"}');
  expect(output).toContain('event: done');
  expect(stages.some((stage) => stage.phase === 'upstream_frame_rejected')).toBe(false);
  expect(stages.find((stage) => stage.phase === 'upstream_text_fingerprint').detail).toEqual({
    textUtf8Bytes: Buffer.byteLength('中文🙂'), textSha256: createHash('sha256').update('中文🙂').digest('hex'), streamComplete: true,
  });
});

test('processing callback failures propagate instead of masquerading as heartbeat frames', async () => {
  const failure = new Error('synthetic downstream write failed');
  const { error, stages } = await runProvider([{ choices: [{ delta: { content: 'visible' } }] }], undefined,
    { captureError: true, onWrite: () => { throw failure; } });
  expect(error).toBe(failure);
  expect(stages.find((stage) => stage.phase === 'upstream_frame_processing_failed').detail).toEqual({
    frameOrdinal: 1, errorName: 'Error', errorCode: null, reasonCode: null, causeName: null, causeCode: null,
  });
  expect(stages.some((stage) => stage.phase === 'upstream_frame_rejected')).toBe(false);
  expect(stages.find((stage) => stage.phase === 'upstream_text_fingerprint').detail.streamComplete).toBe(false);
});

test('upstream body read failure is distinguished from a malformed frame and never releases partial tools', async () => {
  const privateArgument = '{"pattern":';
  const firstFrame = new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [
    { index: 0, id: 'call-1', function: { name: 'workspace_glob', arguments: privateArgument } },
  ] } }] })}\n\n`);
  const failure = new TypeError('private network detail');
  failure.cause = Object.assign(new Error('private socket detail'), { code: 'UND_ERR_SOCKET' });
  let reads = 0;
  const response = new Response(new ReadableStream({
    pull(controller) {
      if (reads++ === 0) controller.enqueue(firstFrame);
      else controller.error(failure);
    },
  }), { status: 200 });
  const { output, stages, error } = await runProvider([], undefined, { response, captureError: true });
  expect(error).toBe(failure);
  expect(output).not.toContain('event: tool_calls');
  expect(stages.find((stage) => stage.phase === 'upstream_body_read_failed').detail).toEqual({
    frameOrdinal: 1, errorName: 'TypeError', errorCode: null, reasonCode: null, causeName: 'Error', causeCode: 'UND_ERR_SOCKET',
  });
  expect(stages.find((stage) => stage.phase === 'upstream_capacity_summary').detail.pendingToolArguments[0].jsonValid).toBe(false);
  expect(stages.find((stage) => stage.phase === 'upstream_text_fingerprint').detail.streamComplete).toBe(false);
  expect(JSON.stringify(stages)).not.toMatch(/private network detail|private socket detail|\{"pattern":/);
});

test('invalid provider content type is a protocol failure, not misclassified as socket failure', async () => {
  const { output, stages, error } = await runProvider([
    { choices: [{ delta: { content: { unexpected: 'private value' } } }] },
  ], undefined, { captureError: true });
  expect(error.code).toBe('GW_PROVIDER_PROTOCOL');
  expect(output).not.toContain('event: done');
  expect(stages.find((stage) => stage.phase === 'upstream_frame_processing_failed').detail).toEqual({
    frameOrdinal: 1, errorName: 'Error', errorCode: 'GW_PROVIDER_PROTOCOL', reasonCode: 'invalid_content_delta', causeName: null, causeCode: null,
  });
  expect(stages.some((stage) => stage.phase === 'upstream_body_read_failed')).toBe(false);
  expect(JSON.stringify(stages)).not.toContain('private value');
});

test('invalid tool delta is rejected before any tool call is released', async () => {
  const { output, stages, error } = await runProvider([
    { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call-1', function: {
      name: 'workspace_glob', arguments: { pattern: 'private pattern' },
    } }] } }] },
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
  ], undefined, { captureError: true });
  expect(error.code).toBe('GW_PROVIDER_PROTOCOL');
  expect(output).not.toContain('event: tool_calls');
  expect(stages.find((stage) => stage.phase === 'upstream_frame_processing_failed').detail.reasonCode).toBe('invalid_tool_delta');
  expect(stages.find((stage) => stage.phase === 'upstream_text_fingerprint').detail.streamComplete).toBe(false);
  expect(JSON.stringify(stages)).not.toContain('private pattern');
});

test('Anthropic shares strict damaged-frame handling and safe argument fingerprints', async () => {
  const provider = { kind: 'anthropic', url: 'https://example.invalid/stream' };
  const events = [
    { type: 'ping' },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '中文' } },
    { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'call', name: 'workspace_glob' } },
    { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"pattern":"*.txt"}' } },
    { type: 'message_delta', delta: { stop_reason: 'tool_use' } },
  ];
  const { output, stages } = await runProvider(events, provider, { chunkSize: 1 });
  expect(output).toContain('event: tool_calls');
  expect(stages.find((stage) => stage.phase === 'upstream_tool_arguments_complete').detail.argumentsSha256)
    .toBe(createHash('sha256').update('{"pattern":"*.txt"}').digest('hex'));
  expect(stages.find((stage) => stage.phase === 'upstream_text_fingerprint').detail.textUtf8Bytes).toBe(6);
  const broken = await runProvider('data: {"type":"ping"}\n\ndata: {BROKEN}\n\n', provider, { captureError: true, chunkSize: 2 });
  expect(broken.error.code).toBe('GW_PROVIDER_PROTOCOL');
  expect(broken.output).not.toContain('event: tool_calls');
});

test('Anthropic translates multimodal image_url data URI into native image content block', async () => {
  const provider = { kind: 'anthropic', url: 'https://example.invalid/stream' };
  const { requests } = await runProvider(
    [{ type: 'message_delta', delta: { stop_reason: 'end_turn' } }],
    provider,
    {
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: '[IMAGE ATTACHMENT — DATA ONLY] chart.png' },
            { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } },
          ],
        },
      ],
    },
  );
  expect(requests).toHaveLength(1);
  expect(requests[0].messages[0]).toEqual({
    role: 'user',
    content: [
      { type: 'text', text: '[IMAGE ATTACHMENT — DATA ONLY] chart.png' },
      {
        type: 'image',
        source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' },
      },
    ],
  });
});

test('Anthropic emits ephemeral cache_control breakpoints on static system, tools, and history prefix; OpenAI forwards prompt_cache_key', async () => {
  const anthropic = { kind: 'anthropic', url: 'https://example.invalid/anthropic' };
  const messages = [
    { role: 'system', content: 'STATIC_SYSTEM_PROMPT' },
    { role: 'system', content: 'VOLATILE_RUNTIME_CONTROL' },
    { role: 'user', content: '第一轮问题' },
    { role: 'assistant', content: '第一轮回复' },
    { role: 'user', content: '第二轮追问' },
  ];
  const tools = [
    { type: 'function', function: { name: 'read_doc', description: 'read', parameters: { type: 'object' } } },
    { type: 'function', function: { name: 'propose_edit', description: 'edit', parameters: { type: 'object' } } },
  ];
  const { requests: aReqs } = await runProvider(
    [{ type: 'message_delta', delta: { stop_reason: 'end_turn' } }],
    anthropic,
    { messages, tools },
  );
  expect(aReqs).toHaveLength(1);
  // 首条静态 system 独立成块并带 ephemeral 断点，第二条易变 system 不污染第一块
  expect(aReqs[0].system).toEqual([
    { type: 'text', text: 'STATIC_SYSTEM_PROMPT', cache_control: { type: 'ephemeral' } },
    { type: 'text', text: 'VOLATILE_RUNTIME_CONTROL' },
  ]);
  // 工具表最后一项带 ephemeral 断点
  expect(aReqs[0].tools[0].cache_control).toBeUndefined();
  expect(aReqs[0].tools[1].cache_control).toEqual({ type: 'ephemeral' });
  // 历史倒数第二条消息带 ephemeral 断点
  expect(aReqs[0].messages[1]).toEqual({
    role: 'assistant',
    content: [{ type: 'text', text: '第一轮回复', cache_control: { type: 'ephemeral' } }],
  });

  // OpenAI 转发 prompt_cache_key；DeepSeek 不注入额外字段
  const openai = { kind: 'openai', url: 'https://example.invalid/openai' };
  const { requests: oReqs } = await runProvider(
    [{ choices: [{ delta: {}, finish_reason: 'stop' }] }],
    openai,
    { messages: [{ role: 'user', content: 'hi' }], sessionId: 'session-abc-123' },
  );
  expect(oReqs[0].prompt_cache_key).toBe('session-abc-123');

  const deepseek = { id: 'deepseek', kind: 'openai', url: 'https://example.invalid/deepseek' };
  const { requests: dReqs } = await runProvider(
    [{ choices: [{ delta: {}, finish_reason: 'stop' }] }],
    deepseek,
    { messages: [{ role: 'user', content: 'hi' }], sessionId: 'session-abc-123' },
  );
  expect(dReqs[0].prompt_cache_key).toBeUndefined();
});

test('Anthropic keeps post-history volatile system layers in messages and guards leading assistant turns', async () => {
  const anthropic = { kind: 'anthropic', url: 'https://example.invalid/anthropic' };
  // 1) W2-2 拓扑：System -> History(user/assistant) -> RuntimeControl(system) -> CurrentDoc(system) -> CurrentUser(user)
  const w2Messages = [
    { role: 'system', content: 'STATIC_SYSTEM_PROMPT' },
    { role: 'user', content: '[DATA-ONLY session_history]\n上一轮问题' },
    { role: 'assistant', content: '上一轮完整回答' },
    { role: 'system', content: '[BINDER TURN OUTPUT PROTOCOL]' },
    { role: 'system', content: '[DATA-ONLY current_document]\n正文内容' },
    { role: 'user', content: '本轮新指令' },
  ];
  const { requests: w2Reqs } = await runProvider(
    [{ type: 'message_delta', delta: { stop_reason: 'end_turn' } }],
    anthropic,
    { messages: w2Messages },
  );
  expect(w2Reqs).toHaveLength(1);
  // 顶层 system 只包含首段静态 System，不被后置易变层污染
  expect(w2Reqs[0].system).toEqual([
    { type: 'text', text: 'STATIC_SYSTEM_PROMPT', cache_control: { type: 'ephemeral' } },
  ]);
  // messages 严格交替 user -> assistant(ephemeral) -> user(合并后置 system + 本轮 user)
  expect(w2Reqs[0].messages).toHaveLength(3);
  expect(w2Reqs[0].messages[0].role).toBe('user');
  expect(w2Reqs[0].messages[1]).toEqual({
    role: 'assistant',
    content: [{ type: 'text', text: '上一轮完整回答', cache_control: { type: 'ephemeral' } }],
  });
  expect(w2Reqs[0].messages[2].role).toBe('user');
  expect(w2Reqs[0].messages[2].content).toEqual([
    { type: 'text', text: '[BINDER TURN OUTPUT PROTOCOL]' },
    { type: 'text', text: '[DATA-ONLY current_document]\n正文内容' },
    { type: 'text', text: '本轮新指令' },
  ]);

  // 2) 奇数历史裁剪后若首条非 system 消息为 assistant，必须补齐前置 user 避免 Anthropic HTTP 400
  const orphanAssistantMessages = [
    { role: 'system', content: 'STATIC_SYSTEM_PROMPT' },
    { role: 'assistant', content: '孤立历史回复' },
    { role: 'user', content: '继续' },
  ];
  const { requests: orphanReqs } = await runProvider(
    [{ type: 'message_delta', delta: { stop_reason: 'end_turn' } }],
    anthropic,
    { messages: orphanAssistantMessages },
  );
  expect(orphanReqs[0].messages[0].role).toBe('user');
  expect(orphanReqs[0].messages[1].role).toBe('assistant');
  expect(orphanReqs[0].messages[2].role).toBe('user');
});

test('Anthropic sums cache tokens into promptTokens, normalizes zero-arg tool_use to {}, and DeepSeek Reasoner pads reasoning_content', async () => {
  const anthropic = { kind: 'anthropic', url: 'https://example.invalid/anthropic' };
  const { output } = await runProvider([
    {
      type: 'message_start',
      message: {
        usage: {
          input_tokens: 50,
          cache_read_input_tokens: 40000,
          cache_creation_input_tokens: 1000,
          output_tokens: 0,
        },
      },
    },
    { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'tc-empty', name: 'list_images' } },
    { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 20 } },
  ], anthropic);
  const frame = output.split('\n\n').find((part) => part.startsWith('event: tool_calls'));
  const payload = JSON.parse(frame.slice(frame.indexOf('data: ') + 6));
  expect(payload.tool_calls).toEqual([{ id: 'tc-empty', name: 'list_images', arguments: '{}' }]);
  expect(payload.usage.promptTokens).toBe(41050);
  expect(payload.usage.cacheReadTokens).toBe(40000);
  expect(payload.usage.cacheWriteTokens).toBe(1000);

  const deepseek = { id: 'deepseek', kind: 'openai', url: 'https://example.invalid/deepseek' };
  const { requests: dsReqs } = await runProvider(
    [{ choices: [{ delta: {}, finish_reason: 'stop' }] }],
    deepseek,
    {
      model: 'deepseek-reasoner',
      messages: [
        { role: 'user', content: '查一下文件' },
        { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'list_docs', arguments: '{}' } }] },
        { role: 'tool', tool_call_id: 'c1', content: '[]' },
      ],
    },
  );
  expect(dsReqs[0].messages[1].reasoning_content).toBe('');
});

test('Gemini translates systemInstruction, multimodal inlineData, functionDeclarations, hides thought parts, and emits unique cross-round tool_call IDs', async () => {
  const gemini = { id: 'gemini', kind: 'gemini', url: 'https://example.invalid/gemini' };
  const sseEvents = [
    {
      candidates: [{
        content: {
          role: 'model',
          parts: [
            { thought: true, text: 'PRIVATE_GEMINI_THOUGHT' },
            { functionCall: { name: 'read_doc', args: { path: 'notes/a.md' } } },
          ],
        },
        finishReason: 'STOP',
      }],
      usageMetadata: {
        promptTokenCount: 1200,
        candidatesTokenCount: 45,
        totalTokenCount: 1245,
        cachedContentTokenCount: 900,
      },
    },
  ];
  const opts = {
    model: 'gemini-2.5-pro',
    maxTokens: 4096,
    messages: [
      { role: 'system', content: 'STATIC_SYS' },
      {
        role: 'user',
        content: [
          { type: 'text', text: '看图' },
          { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } },
        ],
      },
    ],
    tools: [
      { type: 'function', function: { name: 'read_doc', description: 'read', parameters: { type: 'object' } } },
    ],
  };
  const { output, requests } = await runProvider(sseEvents, gemini, opts);
  const { output: outputRound2 } = await runProvider(sseEvents, gemini, opts);
  expect(requests).toHaveLength(1);
  expect(requests[0].systemInstruction).toEqual({ parts: [{ text: 'STATIC_SYS' }] });
  expect(requests[0].contents[0].parts).toEqual([
    { text: '看图' },
    { inlineData: { mimeType: 'image/png', data: 'iVBORw0KGgo=' } },
  ]);
  expect(requests[0].tools[0].functionDeclarations[0].name).toBe('read_doc');
  expect(requests[0].generationConfig).toEqual({ maxOutputTokens: 4096 });
  // 内部 thought 绝不泄漏到正文 chunk，且触发 reasoning 进度心跳
  expect(output).not.toContain('PRIVATE_GEMINI_THOUGHT');
  expect(output).toMatch(/event: progress\ndata: {"phase":"reasoning"}/);
  const frame1 = output.split('\n\n').find((part) => part.startsWith('event: tool_calls'));
  const payload1 = JSON.parse(frame1.slice(frame1.indexOf('data: ') + 6));
  const frame2 = outputRound2.split('\n\n').find((part) => part.startsWith('event: tool_calls'));
  const payload2 = JSON.parse(frame2.slice(frame2.indexOf('data: ') + 6));
  expect(payload1.tool_calls[0].id).toMatch(/^gemini-call-[0-9a-f]{12}$/);
  expect(payload2.tool_calls[0].id).toMatch(/^gemini-call-[0-9a-f]{12}$/);
  expect(payload1.tool_calls[0].id).not.toBe(payload2.tool_calls[0].id);
  expect(payload1.tool_calls[0].name).toBe('read_doc');
  expect(payload1.tool_calls[0].arguments).toBe('{"path":"notes/a.md"}');
  expect(payload1.usage).toEqual({
    promptTokens: 1200,
    completionTokens: 45,
    totalTokens: 1245,
    reasoningTokens: null,
    cacheReadTokens: 900,
    cacheWriteTokens: null,
  });

  // 奇数历史裁剪后首条为 assistant 时，补齐前置 user 消息
  const { requests: orphanReqs } = await runProvider(
    [{ candidates: [{ content: { role: 'model', parts: [{ text: 'ok' }] }, finishReason: 'STOP' }] }],
    gemini,
    {
      model: 'gemini-2.5-pro',
      messages: [
        { role: 'system', content: 'SYS' },
        { role: 'assistant', content: '孤立回复' },
        { role: 'user', content: '继续' },
      ],
    },
  );
  expect(orphanReqs[0].contents[0].role).toBe('user');
  expect(orphanReqs[0].contents[1].role).toBe('model');
  expect(orphanReqs[0].contents[2].role).toBe('user');
});

test('Gemini sanitizes additionalProperties/oneOf in tool schemas and maps SAFETY finishReason to content_filter', async () => {
  const gemini = { kind: 'gemini', url: 'https://example.invalid/gemini' };
  const { output, requests } = await runProvider(
    [{ candidates: [{ content: { role: 'model', parts: [{ text: '已拦截' }] }, finishReason: 'SAFETY' }] }],
    gemini,
    {
      model: 'gemini-2.5-pro',
      messages: [{ role: 'user', content: '测试' }],
      tools: [
        {
          type: 'function',
          function: {
            name: 'propose_edit',
            description: '编辑文档',
            parameters: {
              $schema: 'http://json-schema.org/draft-07/schema#',
              type: 'object',
              additionalProperties: false,
              properties: {
                target: {
                  oneOf: [
                    { type: 'object', additionalProperties: false, properties: { block_id: { type: 'string' } } },
                    { type: 'object', additionalProperties: false, properties: { block_index: { type: 'integer' } } },
                  ],
                },
              },
              required: ['target', 'non_existent'],
            },
          },
        },
      ],
    },
  );
  const params = requests[0].tools[0].functionDeclarations[0].parameters;
  expect(params.additionalProperties).toBeUndefined();
  expect(params.$schema).toBeUndefined();
  expect(params.properties.target.oneOf).toBeUndefined();
  expect(params.properties.target.type).toBe('object');
  expect(params.properties.target.properties).toHaveProperty('block_id');
  expect(params.properties.target.properties).toHaveProperty('block_index');
  expect(params.required).toEqual(['target']);
  const doneFrame = output.split('\n\n').find((part) => part.startsWith('event: done'));
  const donePayload = JSON.parse(doneFrame.slice(doneFrame.indexOf('data: ') + 6));
  expect(donePayload.stop_reason).toBe('content_filter');
});

test('Anthropic mid-stream overloaded_error emits retriable HTTP_529 SSE error', async () => {
  const { output, stages } = await runProvider(
    [
      { type: 'message_start', message: { usage: { input_tokens: 10 } } },
      { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } },
    ],
    PROVIDERS.anthropic,
    { model: 'claude-sonnet-4-6' },
  );
  const errFrame = output.split('\n\n').find((part) => part.startsWith('event: error'));
  expect(errFrame).toBeTruthy();
  const payload = JSON.parse(errFrame.slice(errFrame.indexOf('data: ') + 6));
  expect(payload).toMatchObject({
    code: 'HTTP_529',
    error_kind: 'overloaded',
    retriable: true,
    message: 'Overloaded',
  });
  expect(stages.some((s) => s.phase === 'upstream_stream_error' && s.detail.errorKind === 'overloaded')).toBe(true);
});

test('semantic HTTP error classifier detects context_overflow and caps error body length', async () => {
  const hugeBody = `{"error":{"message":"context_length_exceeded: ${'x'.repeat(12_000)}"}}`;
  const { output } = await runProvider([], PROVIDERS.openai, {
    response: new Response(hugeBody, { status: 400 }),
  });
  const errFrame = output.split('\n\n').find((part) => part.startsWith('event: error'));
  const payload = JSON.parse(errFrame.slice(errFrame.indexOf('data: ') + 6));
  expect(payload.code).toBe('HTTP_400');
  expect(payload.error_kind).toBe('context_overflow');
  expect(payload.retriable).toBe(false);
  expect(payload.message.endsWith('...[truncated]')).toBe(true);
  expect(payload.message.length).toBeLessThan(8_300);
});

test('upstream idle stream timeout throws GW_UPSTREAM_TIMEOUT without hanging', async () => {
  const stalledResponse = new Response(new ReadableStream({
    start() {
      // Intentionally never enqueues or closes.
    },
  }), { status: 200 });
  const { error } = await runProvider([], PROVIDERS.openai, {
    response: stalledResponse,
    idleTimeoutMs: 40,
    captureError: true,
  });
  expect(error).toBeTruthy();
  expect(error.code).toBe('GW_UPSTREAM_TIMEOUT');
  expect(error.phase).toBe('stream_idle');
});

test('Anthropic captures thinking+signature into reasoning_state on tool_calls and replays before tool_use', async () => {
  const round1 = await runProvider(
    [
      { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'step 1' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig-abc-123' } },
      { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'tu-1', name: 'read_doc' } },
      { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"path":"a.md"}' } },
      { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 12 } },
    ],
    PROVIDERS.anthropic,
    { model: 'claude-sonnet-4-6' },
  );
  const tcFrame = round1.output.split('\n\n').find((part) => part.startsWith('event: tool_calls'));
  const tcPayload = JSON.parse(tcFrame.slice(tcFrame.indexOf('data: ') + 6));
  expect(tcPayload.reasoning_state).toEqual({
    driver: 'anthropic',
    thinking_blocks: [{ type: 'thinking', thinking: 'step 1', signature: 'sig-abc-123' }],
  });
  expect(round1.output).not.toContain('event: chunk');

  // Round 2 replays _reasoning_state before tool_use in Anthropic content[]
  const round2 = await runProvider(
    [{ type: 'message_delta', delta: { stop_reason: 'end_turn' } }],
    PROVIDERS.anthropic,
    {
      model: 'claude-sonnet-4-6',
      messages: [
        { role: 'user', content: 'read a.md' },
        {
          role: 'assistant',
          content: null,
          tool_calls: [{ id: 'tu-1', type: 'function', function: { name: 'read_doc', arguments: '{"path":"a.md"}' } }],
          _reasoning_state: tcPayload.reasoning_state,
        },
        { role: 'tool', tool_call_id: 'tu-1', content: 'ok' },
      ],
    },
  );
  const assistantMsg = round2.requests[0].messages.find((m) => m.role === 'assistant');
  expect(assistantMsg.content[0]).toEqual({ type: 'thinking', thinking: 'step 1', signature: 'sig-abc-123' });
  expect(assistantMsg.content[1].type).toBe('tool_use');
});

test('Gemini captures thoughtSignature into reasoning_state, replays it on functionCall, and blocks MAX_TOKENS tool release', async () => {
  const round1 = await runProvider(
    [
      {
        candidates: [{
          content: {
            role: 'model',
            parts: [{ functionCall: { name: 'read_doc', args: { path: 'a.md' } }, thoughtSignature: 'gem-sig-999' }],
          },
          finishReason: 'STOP',
        }],
      },
    ],
    PROVIDERS.gemini,
    { model: 'gemini-2.5-pro' },
  );
  const tcFrame = round1.output.split('\n\n').find((part) => part.startsWith('event: tool_calls'));
  const tcPayload = JSON.parse(tcFrame.slice(tcFrame.indexOf('data: ') + 6));
  const callId = tcPayload.tool_calls[0].id;
  expect(tcPayload.reasoning_state).toEqual({
    driver: 'gemini',
    thought_signatures: { [callId]: 'gem-sig-999' },
  });

  // Round 2 replays thoughtSignature on functionCall part and strips unsupported uri format
  const round2 = await runProvider(
    [{ candidates: [{ content: { role: 'model', parts: [{ text: 'done' }] }, finishReason: 'STOP' }] }],
    PROVIDERS.gemini,
    {
      model: 'gemini-2.5-pro',
      messages: [
        { role: 'user', content: 'read a.md' },
        {
          role: 'assistant',
          content: null,
          tool_calls: [{ id: callId, type: 'function', function: { name: 'read_doc', arguments: '{"path":"a.md"}' } }],
          _reasoning_state: tcPayload.reasoning_state,
        },
        { role: 'tool', tool_call_id: callId, content: 'ok' },
      ],
      tools: [{
        type: 'function',
        function: {
          name: 'web_fetch',
          parameters: {
            type: 'object',
            properties: {
              url: { type: 'string', format: 'uri' },
              when: { type: 'string', format: 'date-time' },
            },
          },
        },
      }],
    },
  );
  const modelTurn = round2.requests[0].contents.find((c) => c.role === 'model');
  expect(modelTurn.parts[0].thoughtSignature).toBe('gem-sig-999');
  const props = round2.requests[0].tools[0].functionDeclarations[0].parameters.properties;
  expect(props.url.format).toBeUndefined();
  expect(props.when.format).toBe('date-time');

  // Truncated Gemini response (MAX_TOKENS) must not release partial tool_calls
  const truncated = await runProvider(
    [
      {
        candidates: [{
          content: { role: 'model', parts: [{ functionCall: { name: 'read_doc', args: {} } }] },
          finishReason: 'MAX_TOKENS',
        }],
      },
    ],
    PROVIDERS.gemini,
    { model: 'gemini-2.5-pro' },
  );
  expect(truncated.output).not.toContain('event: tool_calls');
  expect(truncated.output).toContain('"stop_reason":"length"');
});

test('DeepSeek Messages embeds tool_result images natively and drops the OpenAI pseudo-user turn', async () => {
  const image = { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } };
  const { requests } = await runProvider(
    [{ type: 'message_delta', delta: { stop_reason: 'end_turn' } }],
    PROVIDERS.deepseek,
    {
      model: 'deepseek-flash',
      messages: [
        { role: 'system', content: 'STATIC_SYSTEM' },
        { role: 'user', content: 'capture the page' },
        {
          role: 'assistant',
          content: '',
          tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'ui_capture_visual', arguments: '{}' } }],
          _reasoning_state: { driver: 'anthropic', thinking_blocks: [{ type: 'thinking', thinking: 'need a screenshot', signature: 'sig-1' }] },
        },
        { role: 'tool', tool_call_id: 'call-1', content: [{ type: 'text', text: '[CAPTURE — DATA ONLY]' }, image] },
      ],
    },
  );
  const body = requests[0];
  expect(body.thinking).toEqual({ type: 'enabled' });
  expect(body.system).toEqual([{ type: 'text', text: 'STATIC_SYSTEM', cache_control: { type: 'ephemeral' } }]);
  const toolResult = body.messages
    .flatMap((m) => (Array.isArray(m.content) ? m.content : []))
    .find((block) => block.type === 'tool_result');
  expect(toolResult.tool_use_id).toBe('call-1');
  expect(toolResult.content).toEqual([
    { type: 'text', text: '[CAPTURE — DATA ONLY]' },
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } },
  ]);
  // 不再出现 OpenAI 形状的 image_url 块，也不额外伪造一条携带图片的 user 消息。
  expect(JSON.stringify(body)).not.toContain('image_url');
  expect(body.messages.filter((m) => m.role === 'user')).toHaveLength(2);
  const assistant = body.messages.find((m) => m.role === 'assistant');
  expect(assistant.content[0]).toMatchObject({ type: 'thinking', signature: 'sig-1' });
  expect(assistant.content[1]).toMatchObject({ type: 'tool_use', id: 'call-1' });
});

test('DeepSeek text-only models downgrade images to deterministic text before the request', async () => {
  const image = { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } };
  const { requests, output } = await runProvider(
    [{ type: 'message_delta', delta: { stop_reason: 'end_turn' } }],
    PROVIDERS.deepseek,
    {
      model: 'deepseek-v4-pro',
      messages: [
        { role: 'user', content: [{ type: 'text', text: '[IMAGE ATTACHMENT — DATA ONLY]' }, image] },
      ],
    },
  );
  expect(JSON.stringify(requests[0])).not.toContain('"type":"image"');
  const blocks = requests[0].messages[0].content;
  expect(blocks[1]).toEqual({ type: 'text', text: VISION_DOWNGRADE_TEXT });
  expect(output).toContain('event: done');
});

test('DeepSeek vision budget degrades oversized images to explicit text instead of silent drop', async () => {
  // 构造仅含 IHDR 的 5000×5000 PNG 头：超过 4096px 单边上限，但数据量很小。
  const header = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(header, 0);
  header.writeUInt32BE(13, 8);
  header.write('IHDR', 12, 'ascii');
  header.writeUInt32BE(5000, 16);
  header.writeUInt32BE(5000, 20);
  const oversized = { type: 'image_url', image_url: { url: `data:image/png;base64,${header.toString('base64')}` } };
  const { requests, stages } = await runProvider(
    [{ type: 'message_delta', delta: { stop_reason: 'end_turn' } }],
    PROVIDERS.deepseek,
    {
      model: 'deepseek-flash',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'page' }, oversized] }],
    },
  );
  const blocks = requests[0].messages[0].content;
  expect(blocks[1].type).toBe('text');
  expect(blocks[1].text).toContain('5000x5000 exceeds the 4096px edge limit');
  const budget = stages.find((stage) => stage.phase === 'upstream_vision_budget');
  expect(budget.detail).toMatchObject({ imageCount: 1, downgradedCount: 1, estimatedVisionTokens: 0 });
});

test('DeepSeek v41 vision-token estimator matches the provider grid', () => {
  // 实测锚点：同一张 128×128 PNG 让 deepseek-flash 的 prompt tokens 从 41 增至 225（+184）。
  expect(deepSeekImageTokens(128, 128)).toBe(184);
  // 大图被封顶在 1024 tokens 以内，且纵横比不改变上限。
  expect(deepSeekImageTokens(4096, 4096)).toBeLessThanOrEqual(1024);
  expect(deepSeekImageTokens(4000, 1000)).toBeLessThanOrEqual(1024);
  expect(() => deepSeekImageTokens(0, 10)).toThrow();
});

test('Adapter V2 uses max_completion_tokens for o3/gpt-5 and skips prompt_cache_key on custom openai-compat', async () => {
  const o3 = await runProvider(
    [{ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] }],
    PROVIDERS.openai,
    { model: 'o3-mini', maxTokens: 4096, sessionId: 'sess-1' },
  );
  expect(o3.requests[0].max_completion_tokens).toBe(4096);
  expect(o3.requests[0].max_tokens).toBeUndefined();
  expect(o3.requests[0].prompt_cache_key).toBe('sess-1');

  const customCompat = await runProvider(
    [{ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] }],
    { id: 'qwen-byok', kind: 'openai', driver: 'openai-compat', url: 'https://example.invalid/v1/chat/completions' },
    { model: 'qwen-plus', maxTokens: 2048, sessionId: 'sess-1' },
  );
  expect(customCompat.requests[0].max_tokens).toBe(2048);
  expect(customCompat.requests[0].prompt_cache_key).toBeUndefined();
});

test('DRIVER_REGISTRY supports pluggable provider driver registration', async () => {
  let invoked = false;
  registerProviderDriver('custom-test-driver', {
    async stream(_provider, _args, res) {
      invoked = true;
      res.write('event: chunk\ndata: {"text":"from-plugin"}\n\n');
    },
  });
  try {
    const writes = [];
    await streamProvider(
      { id: 'custom', driver: 'custom-test-driver', url: 'https://example.invalid' },
      { model: 'custom-1', messages: [], apiKey: 'k' },
      { write: (v) => writes.push(v) },
    );
    expect(invoked).toBe(true);
    expect(writes.join('')).toContain('from-plugin');
  } finally {
    DRIVER_REGISTRY.delete('custom-test-driver');
  }
});

test('mid-stream client abort immediately cancels upstream reader after TTFB', async () => {
  let cancelled = false;
  const controller = new AbortController();
  const encoder = new TextEncoder();
  const response = new Response(new ReadableStream({
    start(ctrl) {
      ctrl.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"hi"}}]}\n\n'));
      // Stream stays open until client aborts mid-stream.
      setTimeout(() => controller.abort(new DOMException('Client disconnected', 'AbortError')), 25);
    },
    cancel() {
      cancelled = true;
    },
  }), { status: 200 });
  const { error } = await runProvider([], PROVIDERS.openai, {
    response,
    signal: controller.signal,
    idleTimeoutMs: 5_000,
    captureError: true,
  });
  expect(error).toBeTruthy();
  expect(error.name).toBe('AbortError');
  expect(cancelled).toBe(true);
});

test('probeByokConnection verifies real HTTP status and never leaks plaintext apiKey', async () => {
  const secretKey = 'sk-super-secret-probe-9999';
  const okRes = await probeByokConnection('deepseek', secretKey, 'deepseek-chat', async () =>
    new Response(JSON.stringify({ id: 'ok' }), { status: 200 }));
  expect(okRes.reachable).toBe(true);
  expect(okRes.provider).toBe('deepseek');
  expect(JSON.stringify(okRes)).not.toContain(secretKey);

  const authFail = await probeByokConnection('openai', secretKey, 'gpt-4o-mini', async () =>
    new Response(JSON.stringify({ error: { message: 'invalid key' } }), { status: 401 }));
  expect(authFail.reachable).toBe(false);
  expect(authFail.errorCode).toBe('INVALID_API_KEY');
  expect(JSON.stringify(authFail)).not.toContain(secretKey);

  const quotaFail = await probeByokConnection('anthropic', secretKey, undefined, async () =>
    new Response('rate limited', { status: 429 }));
  expect(quotaFail.reachable).toBe(false);
  expect(quotaFail.errorCode).toBe('QUOTA_EXCEEDED');
});

// covers: BR-AG-DATA-019
test('probeModelCapabilities trusts upstream input_modalities before any paid probe', async () => {
  const secretKey = 'sk-probe-vision-secret-never-echo';
  const calls = [];
  const catalog = async (url, init) => {
    calls.push(String(url));
    expect(init.method).toBe('GET');
    return new Response(JSON.stringify({
      data: [
        { id: 'deepseek-flash', input_modalities: ['text', 'image'] },
        { id: 'deepseek-v4-pro', input_modalities: ['text'] },
      ],
    }), { status: 200 });
  };
  const flash = await probeModelCapabilities('deepseek', secretKey, 'deepseek-flash', catalog);
  expect(flash).toMatchObject({ vision: 'supported', source: 'catalog' });
  expect(JSON.stringify(flash)).not.toContain(secretKey);
  const pro = await probeModelCapabilities('deepseek', secretKey, 'deepseek-v4-pro', catalog);
  expect(pro).toMatchObject({ vision: 'unsupported', source: 'catalog' });
  expect(pro.message).toContain('不含 image');
  // 目录真值可用时不再发带图请求，不产生额外计费。
  expect(calls).toEqual(['https://api.deepseek.com/models', 'https://api.deepseek.com/models']);
});

test('probeModelCapabilities detects silent image drop by prompt-token delta, not by HTTP 200', async () => {
  const secretKey = 'sk-probe-vision-secret-never-echo';
  const scripted = (usages) => {
    let index = 0;
    return async (_url, init) => {
      const body = JSON.parse(init.body);
      const withImage = body.messages[0].content.some((part) => part.type === 'image_url');
      const callNumber = index += 1;
      expect(withImage).toBe(callNumber === 2);
      const usage = usages[callNumber - 1];
      return new Response(JSON.stringify({ id: 'ok', choices: [], usage: { prompt_tokens: usage } }), { status: 200 });
    };
  };
  const supported = await probeModelCapabilities('openai', secretKey, 'gpt-4o-mini', scripted([100, 420]));
  expect(supported).toMatchObject({ vision: 'supported', source: 'active_probe' });
  expect(supported.message).toContain('+320');

  // deepseek-v4-pro 实测：纯文本 94 → 带图 99，HTTP 200 但图片被静默丢弃。
  const silentDrop = await probeModelCapabilities('openai', secretKey, 'text-only-model', scripted([94, 99]));
  expect(silentDrop).toMatchObject({ vision: 'unsupported', source: 'active_probe' });
  expect(silentDrop.message).toContain('+5');

  // 增量处于灰区时保持 unknown，宁可不知也不误判。
  const grey = await probeModelCapabilities('openai', secretKey, 'ambiguous-model', scripted([100, 130]));
  expect(grey.vision).toBe('unknown');
  expect(grey.ttlSecs).toBe(300);
});

test('probeModelCapabilities classifies explicit modality rejection and transient errors', async () => {
  const secretKey = 'sk-probe-vision-secret-never-echo';
  const rejected = await probeModelCapabilities('openai', secretKey, 'text-only-model', async (_url, init) => {
    const body = JSON.parse(init.body);
    const withImage = body.messages[0].content.some((part) => part.type === 'image_url');
    if (!withImage) return new Response(JSON.stringify({ choices: [], usage: { prompt_tokens: 10 } }), { status: 200 });
    return new Response(JSON.stringify({ error: { message: 'This model does not support image_url inputs' } }), { status: 400 });
  });
  expect(rejected.vision).toBe('unsupported');
  expect(rejected.source).toBe('active_probe');
  expect(isUnsupportedModalityError(400, 'unknown variant `image_url`, expected `text`')).toBe(true);

  const transient = await probeModelCapabilities('anthropic', secretKey, 'claude-sonnet-4-6', async () =>
    new Response('rate limited', { status: 429 }));
  expect(transient.vision).toBe('unknown');
  expect(isUnsupportedModalityError(429, 'rate limited')).toBe(false);
});

test('probe keeps unknown when usage is missing instead of guessing from HTTP 200', async () => {
  const noUsage = async () => new Response(JSON.stringify({ id: 'ok' }), { status: 200 });
  const result = await probeModelCapabilities('openai', 'sk-test', 'opaque-model', noUsage);
  expect(result.vision).toBe('unknown');
  expect(result.message).toContain('无法区分');
});

test('DeepSeek preset catalog only exposes provider-accepted model names', () => {
  const deepseek = MODEL_CATALOG.filter((entry) => entry.provider === 'deepseek');
  expect(deepseek.map((entry) => entry.model)).toEqual(['deepseek-flash', 'deepseek-v4-pro']);
  const pro = deepseek.find((entry) => entry.model === 'deepseek-v4-pro');
  expect(pro.limits.maxOutputTokens).toBe(65_536);
  expect(pro.limits.thinkingMaxOutputTokens).toBe(16_384);
  expect(pro.limits.thinkingMaxOutputTiers).toEqual({
    compact: 8_192,
    tool: 8_192,
    standard: 16_384,
    extended: 32_768,
  });
  expect(pro.limits.maxTokensParam).toBe('max_tokens');
  // 实测 deepseek-v4-pro 收图返回 200 但静默丢弃（prompt tokens 仅 +5），目录如实声明不支持视觉。
  expect(pro.capabilities.vision).toBe(false);
  expect(pro.capabilities.visionSupport).toBe('unsupported');
  // 实测 deepseek-flash 上游 input_modalities 含 image，双协议均可读图，恢复原生视觉。
  const flash = deepseek.find((entry) => entry.model === 'deepseek-flash');
  expect(flash.capabilities.vision).toBe(true);
  expect(flash.capabilities.visionSupport).toBe('supported');
  // 观察桥能力位：Pro 不伪装原生视觉，声明同 Key 的 Flash 观察器（硬预算与 thinking:disabled 由 AG 侧执行）。
  expect(pro.capabilities.observerBridge).toEqual({
    provider: 'deepseek',
    model: 'deepseek-flash',
    maxImages: 3,
    maxImageBytes: 4 * 1024 * 1024,
    maxTotalBytes: 8 * 1024 * 1024,
    maxOutputTokens: 1200,
    timeoutMs: 30000,
  });
  // 观察桥不得污染 visionSupport，也不得给原生视觉模型重复挂桥。
  expect(flash.capabilities.observerBridge).toBeUndefined();
  // 两个预设都走官方 Anthropic Messages 驱动（tool_result 嵌图 + thinking 回放）。
  expect(flash.driver).toBe('deepseek-messages');
  expect(pro.driver).toBe('deepseek-messages');
  expect(PROVIDERS.deepseek.driver).toBe('deepseek-messages');
  expect(PROVIDERS.deepseek.url).toBe('https://api.deepseek.com/anthropic/v1/messages');
  // 上游以 invalid_request_error 拒绝 deepseek-pro，目录不得再回写。
  expect(JSON.stringify(MODEL_CATALOG)).not.toContain('"deepseek-pro"');
});

test('DeepSeek thinking mode caps 65536 to safe ceiling and supports tiered max_tokens', async () => {
  const proDefault = await runProvider([], PROVIDERS.deepseek, {
    model: 'deepseek-v4-pro',
    maxTokens: 65_536,
  });
  expect(proDefault.requests[0].thinking).toEqual({ type: 'enabled' });
  expect(proDefault.requests[0].max_tokens).toBe(16_384);
  const configured = proDefault.stages.find((s) => s.phase === 'upstream_request_configured');
  expect(configured.detail).toMatchObject({
    requestedMaxTokens: 16_384,
    clientRequestedMaxTokens: 65_536,
    thinkingMaxTokensCap: 16_384,
    maxTokensCapped: true,
    maxTokensTier: 'standard',
  });

  // 分级上限：tool/compact -> 8192，extended -> 32768；客户端传更小值时不放大。
  const proTool = await runProvider([], PROVIDERS.deepseek, {
    model: 'deepseek-v4-pro',
    maxTokens: 65_536,
    maxTokensTier: 'tool',
  });
  expect(proTool.requests[0].max_tokens).toBe(8_192);

  const proExtended = await runProvider([], PROVIDERS.deepseek, {
    model: 'deepseek-v4-pro',
    maxTokens: 65_536,
    maxTokensTier: 'extended',
  });
  expect(proExtended.requests[0].max_tokens).toBe(32_768);

  const proSmaller = await runProvider([], PROVIDERS.deepseek, {
    model: 'deepseek-v4-pro',
    maxTokens: 4_096,
    maxTokensTier: 'tool',
  });
  expect(proSmaller.requests[0].max_tokens).toBe(4_096);
  expect(proSmaller.stages.find((s) => s.phase === 'upstream_request_configured').detail.maxTokensCapped).toBeUndefined();

  // 关闭思考（disableThinking=true）时不受思考封顶限制，完整透传 65536。
  const proNoThinking = await runProvider([], PROVIDERS.deepseek, {
    model: 'deepseek-v4-pro',
    maxTokens: 65_536,
    disableThinking: true,
  });
  expect(proNoThinking.requests[0].thinking).toEqual({ type: 'disabled' });
  expect(proNoThinking.requests[0].max_tokens).toBe(65_536);

  // 非法 maxTokensTier 快速失败，不发上游请求。
  const badTier = await runProvider([], PROVIDERS.deepseek, {
    model: 'deepseek-v4-pro',
    maxTokens: 8_192,
    maxTokensTier: 'unlimited',
    captureError: true,
  });
  expect(badTier.error?.code).toBe('GW_REQUEST_INVALID');
  expect(badTier.requests).toHaveLength(0);

  // 环境变量覆盖默认思考封顶。
  const envPolicy = resolveUpstreamMaxTokens({
    provider: PROVIDERS.deepseek,
    descriptor: MODEL_CATALOG.find((e) => e.model === 'deepseek-v4-pro'),
    requestedMaxTokens: 65_536,
    thinkingEnabled: true,
    envCap: 12_288,
  });
  expect(envPolicy.effectiveMaxTokens).toBe(12_288);
  expect(envPolicy.capped).toBe(true);
  expect(MAX_TOKENS_TIERS).toEqual(['compact', 'tool', 'standard', 'extended']);
});

test('classifyUpstreamStreamFailure classifies DNS/socket network causes cleanly instead of generic stream error', () => {
  const dnsErr = new TypeError('fetch failed');
  dnsErr.cause = { code: 'ENOTFOUND' };
  expect(classifyUpstreamStreamFailure(dnsErr)).toEqual({
    code: 'GW_UPSTREAM_NETWORK_ERR',
    message: '上游模型网络连接异常（ENOTFOUND），请检查网络或 DNS 后重试。',
    retriable: true,
    causeCode: 'ENOTFOUND',
    category: 'network',
  });

  const sockErr = new TypeError('terminated');
  sockErr.cause = { code: 'UND_ERR_SOCKET' };
  expect(classifyUpstreamStreamFailure(sockErr).code).toBe('GW_UPSTREAM_NETWORK_ERR');
  expect(classifyUpstreamStreamFailure(sockErr).causeCode).toBe('UND_ERR_SOCKET');

  const protoErr = Object.assign(new Error('bad frame'), { code: 'GW_PROVIDER_PROTOCOL' });
  expect(classifyUpstreamStreamFailure(protoErr).code).toBe('GW_PROVIDER_PROTOCOL');

  const timeoutErr = Object.assign(new Error('timeout'), { code: 'GW_UPSTREAM_TIMEOUT' });
  expect(classifyUpstreamStreamFailure(timeoutErr).code).toBe('AG_GW_STREAM_TIMEOUT');

  expect(classifyUpstreamStreamFailure(new Error('misc')).code).toBe('GW_STREAM_ERR');
});
