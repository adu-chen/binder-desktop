---
文档编号：SYS-M-P-01
文档状态：A
负责模块：SYS
文档职责：macOS 发布签名公证与更新手册
上游约束：A-CORE-X-R-06_项目技术分析报告.md（W-05）、A-CORE-C-P-01_APC.md
直接承接：src-tauri/tauri.conf.json（bundle.macOS）、src-tauri/entitlements.plist、
scripts/release_macos.mjs、.github/workflows/release-macos.yml
使用边界：不覆盖 Apple Developer 账号采购与合同细节；不包含客户端 updater 插件接线
（需改依赖与 src-tauri/src，另立任务）；不替代 Apple 官方文档
变更要求：修改 Secrets 契约、脚本参数、workflow 步骤或 bundle.macOS 配置时，
同步更新本文与 scripts/release_macos.test.mjs
---

# macOS 发布签名、公证与自动更新操作手册（SYS）

## §0 当前状态与边界

- **当前没有 Apple Developer 证书**：`node scripts/release_macos.mjs --dry-run` 可完整运行，
  退出码 0；真实发布 `--execute` 会在环境校验阶段以退出码 3 中止并打印缺失清单。
- **已落地**：
  - `src-tauri/entitlements.plist`：Hardened Runtime 最小权限清单；
  - `src-tauri/tauri.conf.json` 的 `bundle.macOS`：entitlements、hardenedRuntime、
    minimumSystemVersion 12.0、空 frameworks、DMG 窗口布局；
  - `scripts/release_macos.mjs`：默认 dry-run 的发布编排脚本；
  - `.github/workflows/release-macos.yml`：仅在 `v*` 标签和手动触发时运行；
  - `latest.json` / `SHA256SUMS.txt` 生成器与 `node:test` 测试。
- **尚未接线**：客户端自动更新插件（`tauri-plugin-updater`、`@tauri-apps/plugin-updater`、
  `plugins.updater`、capability）。W-05 只交付发布侧的更新清单与上传通道；客户端消费
  `latest.json` 需要另立任务修改依赖与 `src-tauri/src`，不在本次边界内。
- **签名身份不落盘**：`tauri.conf.json` 与脚本都不写证书指纹，只从环境变量
  `APPLE_SIGNING_IDENTITY` 读取。

## §1 一次性准备（购买 Apple Developer Program 后）

1. 加入 Apple Developer Program（个人或公司，$99/年），等待账号生效。
2. 安装 Xcode Command Line Tools：

   ```bash
   xcode-select --install
   xcrun --find codesign
   ```

3. 在发起构建的 Mac 上生成 CSR：
   Keychain Access → 菜单「证书助理」→「从证书颁发机构请求证书」→ 保存到磁盘。
4. 打开 [Certificates, Identifiers & Profiles](https://developer.apple.com/account/resources/certificates/list)
   → Certificates → `+` → **Developer ID Application** → 上传 CSR → 下载 `.cer`。
   注意：只有 Apple Developer 的 Account Holder 能创建 Developer ID Application 证书。
5. 双击 `.cer` 安装到「登录」钥匙串，确认身份可见：

   ```bash
   security find-identity -v -p codesigning
   # 例：1) ABCDEF... "Developer ID Application: Binder Studio (ABCDE12345)"
   ```

参考：[Tauri macOS Code Signing](https://v2.tauri.app/distribute/sign/macos/)。

## §2 导出 `.p12` 与生成 Secret 内容

1. Keychain Access →「我的证书」→ 展开 Developer ID Application 条目，右键私钥 →
   「导出"…"」→ 选择 `.p12`，设置强密码（这就是 `APPLE_CERTIFICATE_PASSWORD`）。
2. 转成单行 base64（写入 GitHub Secret `APPLE_CERTIFICATE`）：

   ```bash
   openssl base64 -A -in DeveloperID.p12 -out apple-certificate.b64
   ```

3. 生成临时 keychain 密码（写入 `KEYCHAIN_PASSWORD`）：

   ```bash
   openssl rand -base64 32
   ```

4. 复制 `security find-identity -v -p codesigning` 中的完整身份字符串，写入
   `APPLE_SIGNING_IDENTITY`，例如：
   `Developer ID Application: Binder Studio (ABCDE12345)`。

## §3 生成 App Store Connect API Key（公证凭据方案 A）

1. 打开 [App Store Connect → Users and Access → Integrations → App Store Connect API](https://appstoreconnect.apple.com/access/integrations/api)。
2. 切到 **Team Keys** → `+` 生成密钥（Individual Key 不能用于 notarization）：
   - 名称：`binder-notarytool`
   - 权限：**Developer**（或更高；若提交返回 401/403，先检查角色与 Team Key）
3. 记录 **Key ID**（`APPLE_API_KEY`）与 **Issuer ID**（`APPLE_API_ISSUER`），
   并立即下载 `.p8`（只能下载一次）。
4. 转成单行 base64（写入 Secret `APPLE_API_KEY_P8`）：

   ```bash
   openssl base64 -A -in AuthKey_XXXXXXXXXX.p8 -out api-key.b64
   ```

5. **路径契约说明**：
   - 本地发布脚本读取 `APPLE_API_KEY_PATH`（指向 `.p8` 文件）；
   - GitHub Actions 无法直接使用「路径」Secret，所以 workflow 用 `APPLE_API_KEY_P8`
     在 runner 上落盘为 `$RUNNER_TEMP/private_keys/AuthKey_<KeyID>.p8`，
     再写入 `APPLE_API_KEY_PATH` 供脚本使用。

**方案 B（Apple ID）**：不创建 API Key，改用：

- `APPLE_ID`：Apple ID 邮箱；
- `APPLE_PASSWORD`：在 [appleid.apple.com](https://appleid.apple.com) 生成的
  **App 专用密码**（不是账号登录密码）；
- `APPLE_TEAM_ID`：10 位 Team ID。

## §4 生成 Tauri 自动更新签名密钥

`latest.json` 的 `signature` 是 Tauri updater 的强制校验字段，不能为空。生成一对密钥：

```bash
npm run tauri signer generate -- -w ~/.tauri/binder.key
# 私钥：~/.tauri/binder.key（绝不入库、绝不上传）
# 公钥：~/.tauri/binder.key.pub（后续写入 plugins.updater.pubkey）
```

把私钥转为单行 base64 写入 GitHub Secret `TAURI_SIGNING_PRIVATE_KEY`：

```bash
openssl base64 -A -in ~/.tauri/binder.key -out updater-key.b64
```

workflow 会在 runner 上解码为临时文件并设置 `TAURI_SIGNING_PRIVATE_KEY_PATH`。
若生成密钥时设置了密码，另存 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`。私钥丢失后，
已安装用户将无法再收到自动更新。

## §5 GitHub Secrets 清单

在仓库 Settings → Secrets and variables → Actions 配置：

| Secret | 必填 | 用途 |
|---|---|---|
| `APPLE_CERTIFICATE` | 是 | Developer ID Application `.p12` 的 base64 |
| `APPLE_CERTIFICATE_PASSWORD` | 是 | 导出 `.p12` 时设置的密码 |
| `APPLE_SIGNING_IDENTITY` | 是 | 完整签名身份字符串 |
| `KEYCHAIN_PASSWORD` | 是 | runner 临时 keychain 密码 |
| `TAURI_SIGNING_PRIVATE_KEY` | 是 | updater 私钥的 base64 |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | 否 | updater 私钥密码 |
| `APPLE_API_KEY` | 方案 A | App Store Connect Key ID |
| `APPLE_API_ISSUER` | 方案 A | App Store Connect Issuer ID |
| `APPLE_API_KEY_P8` | 方案 A | `.p8` 的 base64（Team Key） |
| `APPLE_ID` | 方案 B | Apple ID 邮箱 |
| `APPLE_PASSWORD` | 方案 B | App 专用密码 |
| `APPLE_TEAM_ID` | 方案 B | 10 位 Team ID |

公证凭据 A / B 二选一即可；workflow 的前置检查会在缺少证书或两组凭据都不完整时
立即失败，并提示缺失项，不进入 `npm ci` 与编译阶段。

## §6 本地验证（当前无证书也能跑）

```bash
# 1. dry-run：不构建、不签名、不公证，只生成模板
node scripts/release_macos.mjs --dry-run --out-dir /tmp/binder-release-dryrun

# 2. 查看更新清单与校验单
cat /tmp/binder-release-dryrun/latest.json
cat /tmp/binder-release-dryrun/SHA256SUMS.txt
(cd /tmp/binder-release-dryrun && shasum -a 256 -c SHA256SUMS.txt)

# 3. 跑脚本自测
node --test scripts/release_macos.test.mjs

# 4. 校验 entitlements 与 tauri.conf.json
plutil -lint src-tauri/entitlements.plist
python3 -m json.tool src-tauri/tauri.conf.json > /dev/null
```

dry-run 的产物是**占位文件**，不是可安装包；`SHA256SUMS.txt` 对占位文件计算真实
SHA-256，因此可直接用 `shasum -a 256 -c` 验证校验单格式。`--out-dir` 位于仓库内时
脚本会以退出码 2 拒绝执行。

## §7 本地真实发布

证书安装在本机「登录」钥匙串后：

```bash
export APPLE_SIGNING_IDENTITY="Developer ID Application: Binder Studio (ABCDE12345)"

# 方案 A：API Key
export APPLE_API_KEY="XXXXXXXXXX"
export APPLE_API_ISSUER="11111111-2222-3333-4444-555555555555"
export APPLE_API_KEY_PATH="$HOME/.appstoreconnect/private_keys/AuthKey_XXXXXXXXXX.p8"

# 方案 B（二选一）：Apple ID
# export APPLE_ID="release@example.com"
# export APPLE_PASSWORD="xxxx-xxxx-xxxx-xxxx"
# export APPLE_TEAM_ID="ABCDE12345"

export TAURI_SIGNING_PRIVATE_KEY_PATH="$HOME/.tauri/binder.key"
# export TAURI_SIGNING_PRIVATE_KEY_PASSWORD="..."
export RELEASE_BASE_URL="https://github.com/<org>/<repo>/releases/download/v0.1.0"

node scripts/release_macos.mjs --execute \
  --target aarch64-apple-darwin \
  --out-dir /tmp/binder-release \
  --notes "v0.1.0 内测版"
```

- `--target universal-apple-darwin` 需要先安装双架构：
  `rustup target add aarch64-apple-darwin x86_64-apple-darwin`。
- 不设置 `RELEASE_BASE_URL` 时，脚本会用 `GITHUB_REPOSITORY` 与 `RELEASE_TAG`
  拼接 GitHub Release 下载地址；两者都没有时拒绝执行。
- 脚本执行顺序：`npm run tauri build` → `hdiutil verify`（DMG 完整性）→
  `codesign`（app）→ `notarytool submit --wait` → `stapler staple` →
  生成 `.app.tar.gz` 并 `tauri signer sign` → DMG 签名 / 公证 / 装订 →
  `spctl` 验收 → 写 `latest.json` 与 `SHA256SUMS.txt`。
- **已知边界**：DMG 由 Tauri 在 app 公证装订之前生成，脚本对 DMG 单独签名、公证、
  装订；首次从 DMG 启动时，内嵌 app 的公证记录可能走在线校验。当前无证书环境
  无法验证离线首启；取得证书后应补一次干净机器离线验收，或改用
  `tauri bundle --bundles dmg` 在 app staple 后重新打 DMG（需另行验证该顺序）。
- 发布标签必须与 `src-tauri/tauri.conf.json` 的 `version` 一致（`v0.1.1` 对应
  `0.1.1`）；workflow 会在标签解析阶段直接失败，避免 `latest.json` 写错版本。

## §8 GitHub Actions 发布

正常发布：

```bash
git tag -a v0.1.1 -m "Binder v0.1.1：修复表格导出"
git push origin v0.1.1
```

手动补发：Actions → **Release macOS** → Run workflow → 填写 `tag_name`（`v*`）。
流水线只在 `push.tags: ["v*"]` 与 `workflow_dispatch` 触发，普通 PR 不会运行。

成功后会在 Draft Releases 中生成一条草稿，包含：

- `Binder_<version>_<arch>.dmg`
- `Binder_<version>_<arch>.app.tar.gz`
- `latest.json`
- `SHA256SUMS.txt`

人工复核通过后再点击 Publish release。`latest.json` 的下载 URL 指向同一标签下的
`.app.tar.gz` 资产，因此草稿资产在发布前不可被客户端下载。

## §9 本机验收命令

针对安装后的应用或下载的 DMG：

```bash
# 签名链与 Hardened Runtime
codesign --verify --deep --strict --verbose=2 /Applications/Binder.app
codesign -dv --verbose=4 /Applications/Binder.app 2>&1 | \
  grep -E "Authority|TeamIdentifier|flags"

# 确认 entitlements 实际生效
codesign -d --entitlements :- /Applications/Binder.app

# Gatekeeper 验收
spctl -a -vv --type execute /Applications/Binder.app
xcrun stapler validate /Applications/Binder.app

# DMG
spctl -a -vv --type open --context context:primary-signature Binder_0.1.0_aarch64.dmg
xcrun stapler validate Binder_0.1.0_aarch64.dmg

# 校验单
shasum -a 256 -c SHA256SUMS.txt
```

合格输出要点：

- `codesign --verify` 无输出且退出码 0；
- `codesign -dv` 出现 `Authority=Developer ID Application: ...`、
  `TeamIdentifier=...`、`flags=0x10000(runtime)`；
- `spctl` 输出 `accepted` 且 `source=Notarized Developer ID`；
- `stapler validate` 输出 `The validate action worked!`；
- entitlements 输出中包含 `network.client`、`files.user-selected.read-write`、
  `cs.allow-jit`、`cs.allow-unsigned-executable-memory` 四项。

**不要在验收时用 `xattr -d com.apple.quarantine` 绕过拦截**：那会掩盖签名或公证
失败，必须回到 `notarytool` 日志定位根因。

## §10 自动更新通道说明

`latest.json`（Tauri v2 静态 JSON 格式）示例：

```json
{
  "version": "0.1.0",
  "notes": "Binder 0.1.0 macOS 发布",
  "pub_date": "2026-12-05T00:00:00.000Z",
  "platforms": {
    "darwin-aarch64": {
      "signature": "<.app.tar.gz.sig 的内容>",
      "url": "https://github.com/<org>/<repo>/releases/download/v0.1.0/Binder_0.1.0_aarch64.app.tar.gz"
    }
  }
}
```

- 单架构 `aarch64-apple-darwin` 只生成 `darwin-aarch64`；
- `universal-apple-darwin` 同时生成 `darwin-aarch64` 与 `darwin-x86_64`，
  两者指向同一个 universal `.app.tar.gz`，因为 updater 按运行时架构取键；
- 客户端后续可把 `endpoints` 指向
  `https://github.com/<org>/<repo>/releases/latest/download/latest.json`；
- `signature` 必须是 `.sig` 文件内容本身，不能填路径或 URL。

客户端接线（新增 updater crate / npm 包、`plugins.updater.pubkey`、capability、
检查与安装 UI）不在 W-05 允许修改的范围内，列为后续任务。

## §11 常见故障

| 症状 | 常见原因 | 处理 |
|---|---|---|
| `--execute` 退出码 3 | 缺 `APPLE_SIGNING_IDENTITY`、公证凭据或 updater 私钥 | 按输出的「缺失清单」补齐；dry-run 不受影响 |
| 退出码 4 | 缺 `xcrun` / `codesign` / `hdiutil` / `spctl` | 安装 Xcode Command Line Tools，重开终端 |
| `notarytool` 401 / 403 | API Key 角色不足、用了 Individual Key、Issuer 不匹配 | 重建 Team Key，核对 Key ID / Issuer ID / Team ID |
| `spctl` 显示 `Unnotarized Developer ID` | 公证未完成或票据未装订 | 查看 `notarytool` 输出；重新 `stapler staple` |
| `code object is not signed at all` | 嵌套二进制未签名或签名被破坏 | 清理后重新构建；用 `codesign --verify --deep --strict` 定位 |
| Gatekeeper 在干净机器仍拦截 | 下载的是未替换的旧包，或 DMG 未公证 | 核对 `SHA256SUMS.txt`、`stapler validate` 与 `spctl` 输出 |
| universal 构建失败 | 缺 `x86_64-apple-darwin` target | `rustup target add x86_64-apple-darwin` |
| keychain 导入失败 | `.p12` 密码错误或证书不是 Developer ID Application | `security find-identity -v -p codesigning` 复核 |
| `latest.json` 的 `signature` 为空 | 未配置 `TAURI_SIGNING_PRIVATE_KEY` | 生成并配置 updater 私钥后重跑 |

## 变更记录

| 日期 | 版本 | 变更内容 |
|---|---|---|
| 2026-12-05 | v1.0 | 初版：Apple Developer Program 准备、`.p12` / API Key / updater 密钥导出、GitHub Secrets 契约、dry-run 与真实发布命令、`codesign` / `spctl` / `stapler` 验收、latest.json 通道与常见故障 |
