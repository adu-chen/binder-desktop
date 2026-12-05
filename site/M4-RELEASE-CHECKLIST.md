# M4 上线替换清单（0.1.0 · 5 分钟）

> 当前状态：**待命挂起**。0.1.0 DMG、真实构建截图和正式域名就位后再执行。
> 本文只写操作位置；当前仓库里的 `release.json`、截图槽位和 `noindex` 保持空/关闭，不预填假值。

## 0. 先备好 6 个值

```bash
stat -f%z Binder_0.1.0_aarch64.dmg          # SIZE，字节整数
shasum -a 256 Binder_0.1.0_aarch64.dmg      # SHA256，64 位 hex
```

| 值 | 示例 | 来源 |
|---|---|---|
| `SITE_ORIGIN` | `https://binder.app` | 正式域名（根域，推荐） |
| `DMG_URL` | `https://downloads.binder.app/Binder_0.1.0_aarch64.dmg` | DMG 直链，必须是 https |
| `SIZE` | `123456789` | 上面 `stat` 的字节数 |
| `SHA256` | 64 位 hex | 上面 `shasum` |
| `BUILD` | `2026.12.05` | 构建日期/构建号字符串 |
| `NOTARIZED` | `true` / `false` | 是否已公证 |

## 1. 域名与 base（先定这个，后面路径才不歧义）

**位置**：[site/vite.config.ts](site/vite.config.ts) 的 `base: "./",`

根域部署改成：

```ts
base: "/",
```

- 推荐根域；`_headers` 里的 `/assets/*`、`/release.json`、`/noscript.css` 都是根路径。
- 若必须部署到子路径，改成 `base: "/binder/",`，并同步 `_headers` 的路径前缀与 canonical/OG URL。
- `noscript.css` 的最终 URL 由 `config.base` 自动推导，不需要改第二处。
- 域名本身（DNS/TLS/Cloudflare Pages 项目）在托管平台设置；`site/public/_headers` 会随 `dist` 部署并被平台读取。

## 2. 真实构建截图

**文件放到**：`site/public/build/0.1.0-macos.png`（新建目录；建议 2x，同源，避免 CSP 额外放行）。

**位置**：[site/index.html](site/index.html) 第四幕末尾的：

```html
<figure class="build-shot" data-build-shot hidden>
  <img data-build-shot-image alt="" loading="lazy" decoding="async" hidden />
  <figcaption data-build-shot-caption></figcaption>
</figure>
```

改成（root base 时）：

```html
<figure class="build-shot" data-build-shot>
  <img data-build-shot-image src="/build/0.1.0-macos.png"
       alt="Binder 0.1.0 在 macOS 上的构建截图"
       loading="lazy" decoding="async" />
  <figcaption data-build-shot-caption>Binder 0.1.0 · macOS arm64 · 真实构建</figcaption>
</figure>
```

- 两处 `hidden` 都要去掉；`src` 用 `/build/...`（root base）或 `./build/...`（保留 `./` base）。
- 不要把空 `img` 或假图放出来；没有截图就继续保留 `hidden`。

**同步唯一一条测试契约**：[site/tests/site-contract.test.ts](site/tests/site-contract.test.ts) 搜：

```ts
expect(html).toMatch(/data-build-shot[^>]*hidden/);
```

改成：

```ts
expect(html).toContain("data-build-shot");
expect(html).toContain('src="/build/0.1.0-macos.png"');
```

（若保留 `./` base，把 `src=` 断言改成 `./build/...`。）这是 M4 允许的唯一测试断言更新，测试文件预算仍为 5。

## 3. `release.json` 真实字段

**位置**：[site/public/release.json](site/public/release.json)

```json
{
  "version": "0.1.0",
  "channel": "preview",
  "platform": "macOS 12+ · Apple Silicon",
  "build": "2026.12.05",
  "url": "https://downloads.binder.app/Binder_0.1.0_aarch64.dmg",
  "size": 123456789,
  "sha256": "<64-hex>",
  "notarized": true,
  "publishedAt": "2026-12-05T00:00:00Z"
}
```

- `size` 是整数字节，不是 `"123 MB"`；`sha256` 必须是 64 位 hex；`url` 必须是 `https://`（也接受 `/`、`./`）。
- `notarized:false` 仍算已发布，页面会写“未公证；首次打开需右键 → 打开”；`null` 则继续保持禁用。
- 只改这一个文件；构建期注入与运行时 `release.ts` 共用 [release-model.ts](site/src/release-model.ts)，不要手改清单 HTML。

## 4. 去除 noindex、切 stage、补 canonical/OG

**位置**：[site/index.html](site/index.html) head。

1. head 内（当前第 8 行），删除：

```html
<meta name="robots" content="noindex" />
```

2. 第 2 行，把：

```html
<html lang="zh-CN" data-stage="m3" data-enhanced="true">
```

改成：

```html
<html lang="zh-CN" data-stage="m4" data-enhanced="true">
```

3. 在 `description` meta 之后补：

```html
<link rel="canonical" href="https://binder.app/" />
<meta property="og:url" content="https://binder.app/" />
```

把 `https://binder.app/` 换成 `SITE_ORIGIN`；根域保留尾部 `/`，子路径写完整路径。

- `site/public/_headers` 没有 `X-Robots-Tag`，删掉 meta 即可。
- `site/README.md` 的 M4 行改成“完成”，是文档状态，不是上线必需。

## 5. 构建、检查、上线

```bash
npm run site:check
npm run site:build
npm run site:test
```

必须看到：

```bash
grep -n "noindex" site/dist/index.html                    # 无输出
grep -n 'data-release-field="size">' site/dist/index.html # 真实 SIZE
grep -n 'data-build-shot.*hidden' site/dist/index.html    # 无输出
grep -n "https://downloads" site/dist/index.html          # 真实 DMG 链接
ls site/dist/_headers site/dist/noscript.css site/dist/release.json
```

然后：

```bash
npm run site:preview   # http://127.0.0.1:4173
```

- 1440/390 全页滚动：第五幕顶栏转墨、刻度当前幕；第四幕截图出现；下载按钮可点。
- 无 JS 再开一次：release 清单/直链可读，hero 全文完整。
- 部署 `site/dist` 后：

```bash
curl -I https://binder.app/ | grep -i content-security-policy
curl -I https://binder.app/noscript.css
curl -s https://binder.app/release.json
```

- `_headers` 必须由宿主实际应用；`vite preview` 不会应用它。
- 回滚：保留上一版 `dist`；若 release 字段有误，把 `release.json` 恢复为空值并重建，CTA 会回到“预览版尚未发布”。

## 触发器

0.1.0 正式出包 + 截图 + 域名就位 → 按本清单执行 → 另立 `WEB-PORTAL-M4` Issue Trace 做总检（跨浏览器、CSP、无 JS、DMG 实际下载与校验）。
