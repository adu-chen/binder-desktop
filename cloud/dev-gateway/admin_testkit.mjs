// 管理端测试工具：最小 http 请求/响应替身（不 mock 被测业务逻辑，只替代 socket）。
// 注意：本文件不 import 任何业务模块，测试文件须先设置 GW_DATA_DIR 再动态 import 业务模块。

export function makeRequest({ method = 'GET', url = '/', headers = {}, body = null } = {}) {
  const payload = body === null || body === undefined
    ? []
    : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))];
  return {
    method,
    url,
    headers,
    async *[Symbol.asyncIterator]() {
      for (const chunk of payload) yield chunk;
    },
  };
}

export function makeResponse() {
  return {
    status: null,
    headers: {},
    rawBody: null,
    writableEnded: false,
    destroyed: false,
    setHeader(name, value) {
      this.headers[String(name).toLowerCase()] = value;
    },
    writeHead(status, headers = {}) {
      this.status = status;
      for (const [name, value] of Object.entries(headers)) {
        this.headers[String(name).toLowerCase()] = value;
      }
    },
    end(payload) {
      this.rawBody = typeof payload === 'string' ? payload : String(payload ?? '');
      this.writableEnded = true;
    },
  };
}

/** 调用 handleAdminRoute 并返回解析后的响应（body 可能是非 JSON 文本）。 */
export async function invokeAdmin(handleAdminRoute, options, request) {
  const res = makeResponse();
  const handled = await handleAdminRoute(makeRequest(request), res, options);
  let json = null;
  if (res.rawBody) {
    try {
      json = JSON.parse(res.rawBody);
    } catch {
      json = null;
    }
  }
  return { handled, status: res.status, json, raw: res.rawBody, headers: res.headers };
}
