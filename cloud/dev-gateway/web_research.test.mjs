import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertPublicWebUrl,
  extractHtmlReadable,
  fetchPublicWebPage,
  isPrivateOrReservedIp,
  searchPublicWeb,
  validatePublicUrlSyntax,
} from './web_research.mjs';

test('SSRF: 阻断 localhost、私有 IPv4/IPv6、云元数据与嵌入凭据', async () => {
  assert.equal(isPrivateOrReservedIp('127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('10.0.0.8'), true);
  assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
  assert.equal(isPrivateOrReservedIp('192.168.1.10'), true);
  assert.equal(isPrivateOrReservedIp('::1'), true);
  assert.equal(isPrivateOrReservedIp('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('64:ff9b::7f00:1'), true);
  assert.equal(isPrivateOrReservedIp('::127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('::7f00:1'), true);
  assert.equal(isPrivateOrReservedIp('93.184.216.34'), false);

  for (const bad of [
    'http://localhost:8787/v1/gate',
    'http://127.0.0.1/admin',
    'http://169.254.169.254/latest/meta-data/',
    'http://user:pass@example.com/secret',
    'file:///etc/passwd',
    'http://intranet.local/doc',
  ]) {
    assert.throws(() => validatePublicUrlSyntax(bad), (err) => err.code === 'AG_WEB_URL_BLOCKED');
  }

  await assert.rejects(
    () =>
      assertPublicWebUrl('https://rebind.example.com/page', async () => [
        { address: '10.1.2.3', family: 4 },
      ]),
    (err) => err.code === 'AG_WEB_URL_BLOCKED',
  );
});

test('web_fetch: 阻断跨源重定向并正确提取公开网页标题与正文', async () => {
  const publicResolver = async () => [{ address: '93.184.216.34', family: 4 }];

  await assert.rejects(
    () =>
      fetchPublicWebPage('https://example.com/start', {
        resolver: publicResolver,
        fetchImpl: async () =>
          new Response(null, {
            status: 302,
            headers: { location: 'https://evil.other.com/steal' },
          }),
      }),
    (err) => err.code === 'AG_WEB_REDIRECT_BLOCKED',
  );

  const page = await fetchPublicWebPage('https://example.com/article', {
    resolver: publicResolver,
    maxChars: 500,
    fetchImpl: async () =>
      new Response(
        '<!doctype html><html><head><title>Binder 测试文章</title><style>body{color:red}</style></head><body><h1>主标题</h1><script>alert(1)</script><p>这是公开网页正文内容。</p></body></html>',
        { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } },
      ),
  });
  assert.equal(page.source, 'web_research');
  assert.equal(page.data_only, true);
  assert.equal(page.domain, 'example.com');
  assert.equal(page.title, 'Binder 测试文章');
  assert.ok(page.content.includes('主标题'));
  assert.ok(page.content.includes('这是公开网页正文内容'));
  assert.ok(!page.content.includes('alert(1)'));
});

test('extractHtmlReadable 清洗脚本样式并解码 HTML 实体', () => {
  const out = extractHtmlReadable('<title>A &amp; B</title><p>Hello &lt;world&gt; &#99999999; &#x110000;</p>');
  assert.equal(out.title, 'A & B');
  assert.equal(out.text, 'Hello <world>');
});

test('web_search: Tavily 响应归一化并过滤非公开 URL', async () => {
  const res = await searchPublicWeb('rust tauri', {
    maxResults: 3,
    env: { GW_TAVILY_API_KEY: 'test-key' },
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          results: [
            { title: 'Tauri Docs', url: 'https://v2.tauri.app/start/', content: 'Build desktop apps' },
            { title: 'Internal', url: 'http://127.0.0.1/secret', content: 'blocked' },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
  });
  assert.equal(res.provider, 'tavily');
  assert.equal(res.results.length, 1);
  assert.equal(res.results[0].domain, 'v2.tauri.app');
});
