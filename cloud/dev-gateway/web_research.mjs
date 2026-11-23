// 受控公开网页研究代理（REQ-AG-010 / BR-AG-DATA-015）：
// 仅执行匿名公开 GET 与查询搜索，客户端不持搜索密钥（X-FORBID-001）；
// 强制 DNS 解析后 SSRF 校验、跨源重定向阻断、响应体上限与 HTML 正文清洗。

import { lookup as dnsLookup } from 'node:dns/promises';
import net from 'node:net';

export const MAX_FETCH_BYTES = 2 * 1024 * 1024; // 2 MiB
export const MAX_REDIRECTS = 5;
export const DEFAULT_FETCH_TIMEOUT_MS = 18_000;
export const DEFAULT_SEARCH_TIMEOUT_MS = 14_000;

export class WebResearchError extends Error {
  constructor(code, message, statusCode = 400, retriable = false) {
    super(message);
    this.name = 'WebResearchError';
    this.code = code;
    this.statusCode = statusCode;
    this.retriable = retriable;
  }
}

export function isPrivateOrReservedIp(rawIp) {
  if (!rawIp || typeof rawIp !== 'string') return true;
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '');
  const version = net.isIP(ip);
  if (version === 4) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a >= 224) return true; // multicast + reserved
    return false;
  }
  if (version === 6) {
    const bare = ip.split('%')[0];
    if (bare === '::' || bare === '::1') return true;
    if (bare.startsWith('fc') || bare.startsWith('fd')) return true; // ULA fc00::/7
    if (bare.startsWith('fe8') || bare.startsWith('fe9') || bare.startsWith('fea') || bare.startsWith('feb')) {
      return true; // link-local fe80::/10
    }
    if (bare.startsWith('ff')) return true; // multicast
    if (bare.startsWith('::ffff:')) {
      return isPrivateOrReservedIp(bare.slice('::ffff:'.length));
    }
    return false;
  }
  return true;
}

export function validatePublicUrlSyntax(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new WebResearchError('AG_WEB_URL_BLOCKED', 'URL 不能为空', 400, false);
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new WebResearchError('AG_WEB_URL_BLOCKED', 'URL 格式无效', 400, false);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new WebResearchError('AG_WEB_URL_BLOCKED', '仅允许 http/https 公开网页协议', 400, false);
  }
  if (parsed.username || parsed.password) {
    throw new WebResearchError('AG_WEB_URL_BLOCKED', '禁止在 URL 中嵌入认证凭据', 400, false);
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.home.arpa')
  ) {
    throw new WebResearchError('AG_WEB_URL_BLOCKED', '禁止访问 localhost 或内网域名', 403, false);
  }
  if (net.isIP(host) && isPrivateOrReservedIp(host)) {
    throw new WebResearchError('AG_WEB_URL_BLOCKED', '禁止访问私有/回环/保留网段 IP', 403, false);
  }
  return parsed;
}

export async function assertPublicWebUrl(rawUrl, resolver = dnsLookup) {
  const parsed = validatePublicUrlSyntax(rawUrl);
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (net.isIP(host)) {
    return parsed;
  }
  let records;
  try {
    records = await resolver(host, { all: true });
  } catch {
    throw new WebResearchError('AG_WEB_FETCH_FAILED', `域名解析失败：${host}`, 502, true);
  }
  if (!Array.isArray(records) || records.length === 0) {
    throw new WebResearchError('AG_WEB_FETCH_FAILED', `域名无有效解析记录：${host}`, 502, true);
  }
  for (const rec of records) {
    if (isPrivateOrReservedIp(rec?.address)) {
      throw new WebResearchError(
        'AG_WEB_URL_BLOCKED',
        `域名 ${host} 解析到非公开地址，已拒绝访问`,
        403,
        false,
      );
    }
  }
  return parsed;
}

function decodeHtmlEntities(text) {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#([0-9]+);/g, (_, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

export function extractHtmlReadable(html) {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeHtmlEntities(titleMatch[1]).replace(/\s+/g, ' ').trim() : '';
  const cleaned = html
    .replace(/<title\b[^>]*>[\s\S]*?<\/title>/gi, ' ')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  const text = decodeHtmlEntities(cleaned)
    .split('\n')
    .map((line) => line.replace(/[ \t\r]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { title, text };
}

async function readBoundedText(resp, maxBytes) {
  if (!resp.body) return '';
  const reader = resp.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      if (total + value.byteLength > maxBytes) {
        const remain = maxBytes - total;
        if (remain > 0) chunks.push(Buffer.from(value.subarray(0, remain)));
        await reader.cancel().catch(() => {});
        break;
      }
      chunks.push(Buffer.from(value));
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function fetchPublicWebPage(
  rawUrl,
  {
    maxChars = 6000,
    timeoutMs = DEFAULT_FETCH_TIMEOUT_MS,
    fetchImpl = fetch,
    resolver = dnsLookup,
    signal,
  } = {},
) {
  const boundedMaxChars = Math.min(Math.max(Number(maxChars) || 6000, 500), 10_000);
  let currentUrl = await assertPublicWebUrl(rawUrl, resolver);
  const initialOrigin = currentUrl.origin;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);
  const onParentAbort = () => controller.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) controller.abort(signal.reason);
    else signal.addEventListener('abort', onParentAbort, { once: true });
  }

  try {
    let redirects = 0;
    while (true) {
      const resp = await fetchImpl(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'BinderWebResearch/1.0 (+https://binder.local)',
          Accept: 'text/html,text/plain,application/json;q=0.9,*/*;q=0.1',
        },
      });

      if (resp.status >= 300 && resp.status < 400) {
        const location = resp.headers.get('location');
        if (!location) {
          throw new WebResearchError('AG_WEB_FETCH_FAILED', '网页重定向缺少 Location 头', 502, true);
        }
        redirects += 1;
        if (redirects > MAX_REDIRECTS) {
          throw new WebResearchError('AG_WEB_REDIRECT_BLOCKED', '网页重定向次数超过上限', 400, false);
        }
        const nextUrl = new URL(location, currentUrl);
        if (nextUrl.origin !== initialOrigin) {
          throw new WebResearchError(
            'AG_WEB_REDIRECT_BLOCKED',
            `已阻断跨源重定向（${initialOrigin} -> ${nextUrl.origin}）`,
            403,
            false,
          );
        }
        currentUrl = await assertPublicWebUrl(nextUrl.toString(), resolver);
        continue;
      }

      if (!resp.ok) {
        throw new WebResearchError(
          'AG_WEB_FETCH_FAILED',
          `目标网页返回 HTTP ${resp.status}`,
          502,
          resp.status >= 500 || resp.status === 429,
        );
      }

      const contentType = (resp.headers.get('content-type') || '').toLowerCase();
      if (
        contentType &&
        !contentType.includes('text/') &&
        !contentType.includes('json') &&
        !contentType.includes('xml')
      ) {
        throw new WebResearchError(
          'AG_WEB_UNSUPPORTED_CONTENT',
          `不支持抓取非文本响应类型：${contentType}`,
          415,
          false,
        );
      }

      const rawText = await readBoundedText(resp, MAX_FETCH_BYTES);
      const isHtml = contentType.includes('html') || /^\s*<!doctype\s+html/i.test(rawText);
      const { title, text } = isHtml
        ? extractHtmlReadable(rawText)
        : { title: '', text: rawText.trim() };

      const truncated = text.length > boundedMaxChars;
      const content = truncated ? text.slice(0, boundedMaxChars) : text;
      return {
        source: 'web_research',
        data_only: true,
        url: rawUrl.trim(),
        final_url: currentUrl.toString(),
        domain: currentUrl.hostname.toLowerCase(),
        title,
        fetched_at: new Date().toISOString(),
        status_code: resp.status,
        content_type: contentType || 'text/plain',
        content,
        truncated,
      };
    }
  } catch (err) {
    if (err instanceof WebResearchError) throw err;
    if (controller.signal.aborted) {
      throw new WebResearchError('AG_WEB_FETCH_TIMEOUT', '抓取公开网页超时或已取消', 504, true);
    }
    throw new WebResearchError('AG_WEB_FETCH_FAILED', `抓取网页失败：${err?.message || 'network error'}`, 502, true);
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onParentAbort);
  }
}

function parseDuckDuckGoHtml(html, maxResults) {
  const results = [];
  const blockRe = /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  const snippetRe = /<a[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>|<div[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/div>/gi;
  const snippets = [];
  let sm;
  while ((sm = snippetRe.exec(html)) !== null) {
    snippets.push(decodeHtmlEntities((sm[1] || sm[2] || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim());
  }
  let match;
  let idx = 0;
  while ((match = blockRe.exec(html)) !== null && results.length < maxResults) {
    let href = decodeHtmlEntities(match[1]);
    try {
      const u = new URL(href, 'https://html.duckduckgo.com');
      const uddg = u.searchParams.get('uddg');
      if (uddg) href = uddg;
      const parsed = validatePublicUrlSyntax(href);
      const title = decodeHtmlEntities(match[2].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
      results.push({
        title: title || parsed.hostname,
        domain: parsed.hostname.toLowerCase(),
        url: parsed.toString(),
        snippet: snippets[idx] || '',
      });
    } catch {
      // 跳过非公开或无效链接
    }
    idx += 1;
  }
  return results;
}

export async function searchPublicWeb(
  rawQuery,
  {
    maxResults = 5,
    recencyDays,
    timeoutMs = DEFAULT_SEARCH_TIMEOUT_MS,
    fetchImpl = fetch,
    env = process.env,
    signal,
  } = {},
) {
  const query = typeof rawQuery === 'string' ? rawQuery.trim() : '';
  if (!query || query.length > 400) {
    throw new WebResearchError('AG_WEB_SEARCH_INVALID', 'query 必须为 1..400 字符的非空字符串', 400, false);
  }
  const limit = Math.min(Math.max(Number(maxResults) || 5, 1), 8);
  const fetchedAt = new Date().toISOString();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);
  const onParentAbort = () => controller.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) controller.abort(signal.reason);
    else signal.addEventListener('abort', onParentAbort, { once: true });
  }

  try {
    // 1. 优先 Tavily（服务端持密钥，X-FORBID-001）
    if (env.GW_TAVILY_API_KEY) {
      const resp = await fetchImpl('https://api.tavily.com/search', {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          api_key: env.GW_TAVILY_API_KEY,
          query,
          max_results: limit,
          ...(Number.isInteger(recencyDays) && recencyDays > 0 ? { days: recencyDays } : {}),
        }),
      });
      if (!resp.ok) {
        throw new WebResearchError('AG_WEB_SEARCH_FAILED', `Tavily 搜索返回 HTTP ${resp.status}`, 502, true);
      }
      const data = await resp.json();
      const results = (Array.isArray(data?.results) ? data.results : [])
        .slice(0, limit)
        .map((item) => {
          try {
            const parsed = validatePublicUrlSyntax(item.url);
            return {
              title: String(item.title || parsed.hostname).trim(),
              domain: parsed.hostname.toLowerCase(),
              url: parsed.toString(),
              snippet: String(item.content || '').trim().slice(0, 400),
            };
          } catch {
            return null;
          }
        })
        .filter(Boolean);
      return { source: 'web_research', data_only: true, query, provider: 'tavily', fetched_at: fetchedAt, results };
    }

    // 2. 其次 Serper（服务端持密钥）
    if (env.GW_SERPER_API_KEY) {
      const resp = await fetchImpl('https://google.serper.dev/search', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          'X-API-KEY': env.GW_SERPER_API_KEY,
        },
        body: JSON.stringify({ q: query, num: limit }),
      });
      if (!resp.ok) {
        throw new WebResearchError('AG_WEB_SEARCH_FAILED', `Serper 搜索返回 HTTP ${resp.status}`, 502, true);
      }
      const data = await resp.json();
      const results = (Array.isArray(data?.organic) ? data.organic : [])
        .slice(0, limit)
        .map((item) => {
          try {
            const parsed = validatePublicUrlSyntax(item.link);
            return {
              title: String(item.title || parsed.hostname).trim(),
              domain: parsed.hostname.toLowerCase(),
              url: parsed.toString(),
              snippet: String(item.snippet || '').trim().slice(0, 400),
            };
          } catch {
            return null;
          }
        })
        .filter(Boolean);
      return { source: 'web_research', data_only: true, query, provider: 'serper', fetched_at: fetchedAt, results };
    }

    // 3. 零密钥公开兜底：DuckDuckGo HTML 搜索
    const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
    const resp = await fetchImpl(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent': 'BinderWebResearch/1.0 (+https://binder.local)',
        Accept: 'text/html',
      },
    });
    if (!resp.ok) {
      throw new WebResearchError('AG_WEB_SEARCH_FAILED', `公开搜索返回 HTTP ${resp.status}`, 502, true);
    }
    const html = await readBoundedText(resp, MAX_FETCH_BYTES);
    const results = parseDuckDuckGoHtml(html, limit);
    return {
      source: 'web_research',
      data_only: true,
      query,
      provider: 'duckduckgo_html',
      fetched_at: fetchedAt,
      results,
    };
  } catch (err) {
    if (err instanceof WebResearchError) throw err;
    if (controller.signal.aborted) {
      throw new WebResearchError('AG_WEB_SEARCH_TIMEOUT', '公开网页搜索超时或已取消', 504, true);
    }
    throw new WebResearchError('AG_WEB_SEARCH_FAILED', `公开网页搜索失败：${err?.message || 'network error'}`, 502, true);
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onParentAbort);
  }
}
