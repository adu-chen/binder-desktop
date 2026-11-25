// 受控公开网页研究代理（REQ-AG-010 / BR-AG-DATA-015）：
// 仅执行匿名公开 GET 与查询搜索，客户端不持搜索密钥（X-FORBID-001）；
// 强制 DNS 解析后 SSRF 校验、跨源重定向阻断、响应体上限与 HTML 正文清洗。

import { lookup as dnsLookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { Readable } from 'node:stream';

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

function parseIpv6Groups(bare) {
  let normalized = bare;
  const lastColon = normalized.lastIndexOf(':');
  if (lastColon !== -1 && normalized.slice(lastColon + 1).includes('.')) {
    const v4 = normalized.slice(lastColon + 1).split('.').map(Number);
    if (v4.length !== 4 || v4.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    normalized = `${normalized.slice(0, lastColon + 1)}${hi}:${lo}`;
  }
  const halves = normalized.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0;
  if (missing < 0 || (halves.length === 1 && left.length !== 8)) return null;
  const parts = [...left, ...Array(missing).fill('0'), ...right];
  if (parts.length !== 8) return null;
  const groups = parts.map((p) => Number.parseInt(p, 16));
  if (groups.some((n) => !Number.isInteger(n) || n < 0 || n > 0xffff)) return null;
  return groups;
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
    const g = parseIpv6Groups(bare);
    if (!g) return true;
    const prefixZero = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0;
    // :: (unspecified) or ::1 (loopback)
    if (prefixZero && g[5] === 0 && g[6] === 0 && (g[7] === 0 || g[7] === 1)) return true;
    // ULA fc00::/7, link-local fe80::/10, multicast ff00::/8
    if ((g[0] & 0xfe00) === 0xfc00) return true;
    if ((g[0] & 0xffc0) === 0xfe80) return true;
    if ((g[0] & 0xff00) === 0xff00) return true;
    // NAT64 well-known 64:ff9b::/96 and local-use 64:ff9b:1::/48
    if (g[0] === 0x0064 && g[1] === 0xff9b) return true;
    // 6to4 (2002:aabb:ccdd::/48) carrying an embedded IPv4 address
    if (g[0] === 0x2002) {
      const v4 = `${g[1] >> 8}.${g[1] & 0xff}.${g[2] >> 8}.${g[2] & 0xff}`;
      if (isPrivateOrReservedIp(v4)) return true;
    }
    // IPv4-mapped (::ffff:a.b.c.d), IPv4-compatible (::a.b.c.d / ::7f00:1),
    // and RFC 2765 IPv4-translated (::ffff:0:a.b.c.d)
    const isMappedOrCompat = prefixZero && (g[5] === 0xffff || g[5] === 0);
    const isTranslated = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0xffff && g[5] === 0;
    if (isMappedOrCompat || isTranslated) {
      const v4 = `${g[6] >> 8}.${g[6] & 0xff}.${g[7] >> 8}.${g[7] & 0xff}`;
      return isPrivateOrReservedIp(v4);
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

async function resolvePublicWebTarget(rawUrl, resolver = dnsLookup) {
  const parsed = validatePublicUrlSyntax(rawUrl);
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (net.isIP(host)) {
    return { url: parsed, records: [{ address: host, family: net.isIP(host) }] };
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
  const validated = [];
  for (const rec of records) {
    if (isPrivateOrReservedIp(rec?.address)) {
      throw new WebResearchError(
        'AG_WEB_URL_BLOCKED',
        `域名 ${host} 解析到非公开地址，已拒绝访问`,
        403,
        false,
      );
    }
    const family = rec.family === 6 || net.isIP(rec.address) === 6 ? 6 : 4;
    validated.push({ address: rec.address, family });
  }
  return { url: parsed, records: validated };
}

export async function assertPublicWebUrl(rawUrl, resolver = dnsLookup) {
  const { url } = await resolvePublicWebTarget(rawUrl, resolver);
  return url;
}

// 零依赖 DNS 固定直连（node:http / node:https）：强制连接层仅使用已通过 SSRF 校验的 IP 记录，
// 彻底阻断 assertPublicWebUrl 与实际 TCP 连接之间的 DNS 重绑定 TOCTOU，且无外部依赖。
function pinnedHttpGet(urlObj, records, { signal, headers }) {
  return new Promise((resolve, reject) => {
    const primary = records[0];
    const mod = urlObj.protocol === 'https:' ? https : http;
    const req = mod.request(
      urlObj,
      {
        method: 'GET',
        headers,
        signal,
        lookup(_hostname, options, callback) {
          if (typeof options === 'function') {
            options(null, primary.address, primary.family);
            return;
          }
          if (options?.all) {
            callback(null, records);
            return;
          }
          callback(null, primary.address, primary.family);
        },
      },
      (res) => {
        const responseHeaders = new Headers();
        for (const [k, v] of Object.entries(res.headers)) {
          if (Array.isArray(v)) {
            for (const item of v) responseHeaders.append(k, item);
          } else if (v !== undefined) {
            responseHeaders.set(k, v);
          }
        }
        const status = res.statusCode ?? 0;
        resolve({
          status,
          ok: status >= 200 && status < 300,
          headers: responseHeaders,
          body: Readable.toWeb(res),
        });
      },
    );
    req.on('error', reject);
    req.end();
  });
}

function decodeHtmlEntities(text) {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#([0-9]+);/g, (_, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    // &amp; 放在最后解码，防止 &amp;lt; 被二次解码为 <。
    .replace(/&amp;/gi, '&');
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
  let target = await resolvePublicWebTarget(rawUrl, resolver);
  let currentUrl = target.url;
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
      const reqHeaders = {
        'User-Agent': 'BinderWebResearch/1.0 (+https://binder.local)',
        Accept: 'text/html,text/plain,application/json;q=0.9,*/*;q=0.1',
      };
      const resp = fetchImpl === fetch && target.records.length > 0
        ? await pinnedHttpGet(currentUrl, target.records, {
            signal: controller.signal,
            headers: reqHeaders,
          })
        : await fetchImpl(currentUrl.toString(), {
            method: 'GET',
            redirect: 'manual',
            signal: controller.signal,
            headers: reqHeaders,
          });

      if (resp.status >= 300 && resp.status < 400) {
        const location = resp.headers.get('location');
        await resp.body?.cancel?.().catch(() => {});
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
        target = await resolvePublicWebTarget(nextUrl.toString(), resolver);
        currentUrl = target.url;
        continue;
      }

      if (!resp.ok) {
        await resp.body?.cancel?.().catch(() => {});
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
        await resp.body?.cancel?.().catch(() => {});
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
