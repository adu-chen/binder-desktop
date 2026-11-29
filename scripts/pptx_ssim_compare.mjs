#!/usr/bin/env node
/**
 * Zero-dependency PNG Windowed SSIM & Pixel-Diff Comparator for Binder PPTX Pro (M1 / G5).
 * Usage:
 *   node scripts/pptx_ssim_compare.mjs <ref.png> <actual.png> [--threshold 0.985]
 *   node scripts/pptx_ssim_compare.mjs --dir <refDir> <actualDir> [--threshold 0.985]
 *   node scripts/pptx_ssim_compare.mjs --self-test
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodePng(buf) {
  if (buf.length < 24 || !buf.subarray(0, 8).equals(PNG_SIG)) {
    throw new Error("Not a valid PNG file");
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks = [];

  while (offset + 8 <= buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString("ascii");
    const data = buf.subarray(offset + 8, offset + 8 + len);
    offset += 12 + len;

    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      if (bitDepth !== 8) {
        throw new Error(`Unsupported PNG bitDepth=${bitDepth} (expected 8)`);
      }
    } else if (type === "IDAT") {
      idatChunks.push(data);
    } else if (type === "IEND") {
      break;
    }
  }

  const channels =
    colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 4 ? 2 : colorType === 6 ? 4 : 0;
  if (!channels) {
    throw new Error(`Unsupported PNG colorType=${colorType} (expected 0/2/4/6)`);
  }

  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const stride = width * channels;
  const pixels = new Uint8Array(height * stride);

  let inPos = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = raw[inPos++];
    const rowOff = y * stride;
    const prevOff = (y - 1) * stride;
    for (let x = 0; x < stride; x += 1) {
      const val = raw[inPos++];
      const a = x >= channels ? pixels[rowOff + x - channels] : 0;
      const b = y > 0 ? pixels[prevOff + x] : 0;
      const c = x >= channels && y > 0 ? pixels[prevOff + x - channels] : 0;
      let recon = val;
      if (filter === 1) recon = (val + a) & 0xff;
      else if (filter === 2) recon = (val + b) & 0xff;
      else if (filter === 3) recon = (val + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) recon = (val + paeth(a, b, c)) & 0xff;
      pixels[rowOff + x] = recon;
    }
  }

  // Convert to grayscale luminance [0..255] (composite alpha over white background)
  const luma = new Float64Array(width * height);
  for (let i = 0; i < width * height; i += 1) {
    const p = i * channels;
    let r = pixels[p];
    let g = channels >= 3 ? pixels[p + 1] : r;
    let b = channels >= 3 ? pixels[p + 2] : r;
    if (channels === 2 || channels === 4) {
      const a = pixels[p + channels - 1] / 255;
      r = r * a + 255 * (1 - a);
      g = g * a + 255 * (1 - a);
      b = b * a + 255 * (1 - a);
    }
    luma[i] = 0.299 * r + 0.587 * g + 0.114 * b;
  }

  return { width, height, luma };
}

function encodeGrayPng(width, height, fillFn) {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (b) => {
    let c = 0xffffffff;
    for (let i = 0; i < b.length; i += 1) c = crcTable[(c ^ b[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const t = Buffer.from(type, "ascii");
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crcBuf]);
  };

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 0; // grayscale
  const raw = Buffer.alloc(height * (1 + width));
  for (let y = 0; y < height; y += 1) {
    raw[y * (1 + width)] = 0;
    for (let x = 0; x < width; x += 1) {
      raw[y * (1 + width) + 1 + x] = Math.max(0, Math.min(255, Math.round(fillFn(x, y))));
    }
  }
  return Buffer.concat([
    PNG_SIG,
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

export function compareImages(imgA, imgB) {
  if (imgA.width !== imgB.width || imgA.height !== imgB.height) {
    throw new Error(
      `Dimension mismatch: ${imgA.width}x${imgA.height} vs ${imgB.width}x${imgB.height}`,
    );
  }
  const { width, height } = imgA;
  const total = width * height;
  let absDiffSum = 0;
  let diffOver5Pct = 0;
  for (let i = 0; i < total; i += 1) {
    const d = Math.abs(imgA.luma[i] - imgB.luma[i]);
    absDiffSum += d;
    if (d > 12.75) diffOver5Pct += 1;
  }

  // 8x8 windowed SSIM (Wang et al. 2004)
  const C1 = (0.01 * 255) ** 2;
  const C2 = (0.03 * 255) ** 2;
  const win = 8;
  let ssimSum = 0;
  let winCount = 0;

  for (let y = 0; y + win <= height; y += win) {
    for (let x = 0; x + win <= width; x += win) {
      let muA = 0;
      let muB = 0;
      const n = win * win;
      for (let dy = 0; dy < win; dy += 1) {
        const row = (y + dy) * width + x;
        for (let dx = 0; dx < win; dx += 1) {
          muA += imgA.luma[row + dx];
          muB += imgB.luma[row + dx];
        }
      }
      muA /= n;
      muB /= n;
      let varA = 0;
      let varB = 0;
      let cov = 0;
      for (let dy = 0; dy < win; dy += 1) {
        const row = (y + dy) * width + x;
        for (let dx = 0; dx < win; dx += 1) {
          const da = imgA.luma[row + dx] - muA;
          const db = imgB.luma[row + dx] - muB;
          varA += da * da;
          varB += db * db;
          cov += da * db;
        }
      }
      varA /= n - 1;
      varB /= n - 1;
      cov /= n - 1;
      const ssim =
        ((2 * muA * muB + C1) * (2 * cov + C2)) /
        ((muA * muA + muB * muB + C1) * (varA + varB + C2));
      ssimSum += ssim;
      winCount += 1;
    }
  }

  return {
    width,
    height,
    ssim: Number((winCount > 0 ? ssimSum / winCount : 1).toFixed(5)),
    mae: Number((absDiffSum / total).toFixed(3)),
    diffRatioPct: Number(((diffOver5Pct / total) * 100).toFixed(3)),
  };
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes("--self-test")) {
    const a = decodePng(encodeGrayPng(64, 64, (x, y) => (x * 3 + y * 2) % 256));
    const bSame = decodePng(encodeGrayPng(64, 64, (x, y) => (x * 3 + y * 2) % 256));
    const bDiff = decodePng(encodeGrayPng(64, 64, (x, y) => (x > 32 ? 240 : (x * 3 + y * 2) % 256)));
    const r1 = compareImages(a, bSame);
    const r2 = compareImages(a, bDiff);
    if (r1.ssim !== 1 || r2.ssim >= 0.985) {
      console.error("Self-test failed:", { r1, r2 });
      process.exit(1);
    }
    console.log(JSON.stringify({ selfTest: "passed", identical: r1, altered: r2 }, null, 2));
    return;
  }

  const thIdx = args.indexOf("--threshold");
  const threshold = thIdx >= 0 ? Number(args[thIdx + 1]) : 0.985;

  if (args[0] === "--dir") {
    const refDir = args[1];
    const actDir = args[2];
    const files = fs
      .readdirSync(refDir)
      .filter((f) => f.toLowerCase().endsWith(".png"))
      .sort();
    const results = [];
    for (const file of files) {
      const actPath = path.join(actDir, file);
      if (!fs.existsSync(actPath)) {
        results.push({ file, ok: false, error: "missing actual PNG" });
        continue;
      }
      const m = compareImages(
        decodePng(fs.readFileSync(path.join(refDir, file))),
        decodePng(fs.readFileSync(actPath)),
      );
      results.push({ file, ok: m.ssim >= threshold, ...m });
    }
    const allOk = results.length > 0 && results.every((r) => r.ok);
    console.log(JSON.stringify({ threshold, allOk, count: results.length, results }, null, 2));
    if (!allOk) process.exit(1);
    return;
  }

  if (args.length < 2) {
    console.error("Usage: node scripts/pptx_ssim_compare.mjs <ref.png> <actual.png> [--threshold 0.985]");
    process.exit(2);
  }
  const res = compareImages(
    decodePng(fs.readFileSync(args[0])),
    decodePng(fs.readFileSync(args[1])),
  );
  const ok = res.ssim >= threshold;
  console.log(JSON.stringify({ threshold, ok, ...res }, null, 2));
  if (!ok) process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
