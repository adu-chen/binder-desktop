/**
 * @GOV
 * codes:    BR-ED-DATA-012-DATA-ED-ED-EDIT-314
 * type:     DATA
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-012
 * term_ref: TERM-ED-013, TERM-ED-014
 * boundary: in=LocalAccessLockPasswordOrPageViewportGeometry | out=Sha256LockHashOrAdaptivePageZoom | does_not=encrypt_ooxml_package_on_disk
 */
/**
 * 本地文档访问锁密码哈希工具（Web Crypto SHA-256 哈希校验，带同步降级用于测试环境；非标准 OOXML 文档加密）。
 */
export async function hashDocPassword(password: string, salt = "binder-doc-v1"): Promise<string> {
  const input = `${salt}:${password}`;
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const bytes = new TextEncoder().encode(input);
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  // 极简确定性降级（无 SubtleCrypto 环境，如部分测试）
  let h1 = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h1 ^= input.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193);
  }
  return `fb-${(h1 >>> 0).toString(16).padStart(8, "0")}`;
}

export async function verifyDocPassword(password: string, expectedHash: string): Promise<boolean> {
  if (!expectedHash) return true;
  const computed = await hashDocPassword(password);
  return computed === expectedHash;
}

/**
 * 计算单页 / 多页（双页并排）模式下的自适应缩放比例：
 * - 单页模式：按 1 页宽度适配容器（上限 1.25）；
 * - 多页模式：按 2 页宽度 + 28px 间距适配容器，确保双页完整并排显示不裁切。
 */
export function computeAdaptivePageZoom(
  containerWidthPx: number,
  singlePageWidthPx: number,
  mode: "single" | "multi",
): number {
  const safeContainer = Math.max(320, containerWidthPx - 72);
  const safePage = Math.max(320, singlePageWidthPx);
  if (mode === "multi") {
    const twoPageSpan = safePage * 2 + 28;
    const raw = safeContainer / twoPageSpan;
    return Math.max(0.35, Math.min(1.0, Math.floor(raw * 20) / 20));
  }
  const raw = safeContainer / safePage;
  return Math.max(0.5, Math.min(1.15, Math.floor(raw * 20) / 20));
}
