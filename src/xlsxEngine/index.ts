import JSZip from "jszip";
import { XMLParser } from "fast-xml-parser";
import {
  type XlsxCell,
  type XlsxSheet,
  type XlsxWorkbook,
} from "./v2SessionStore";

export const XLSX_ENGINE_VERSION = "1.0.0";

export * from "./v2SessionStore";

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  trimValues: false,
  parseTagValue: false,
  isArray: (name) =>
    name === "sheet" ||
    name === "Relationship" ||
    name === "si" ||
    name === "r" ||
    name === "row" ||
    name === "c",
});

export function colIndexToLetters(col: number): string {
  let n = col;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out || "A";
}

export function lettersToColIndex(letters: string): number {
  const upper = letters.toUpperCase();
  let col = 0;
  for (let i = 0; i < upper.length; i += 1) {
    const code = upper.charCodeAt(i);
    if (code < 65 || code > 90) return 0;
    col = col * 26 + (code - 64);
  }
  return col;
}

export function parseCellRef(ref: string): { row: number; col: number } | null {
  const match = /^([A-Za-z]+)(\d+)$/.exec(ref.trim());
  if (!match) return null;
  const col = lettersToColIndex(match[1]!);
  const row = Number.parseInt(match[2]!, 10);
  if (!col || !Number.isFinite(row) || row <= 0) return null;
  return { row, col };
}

function asArray<T>(val: T | T[] | undefined | null): T[] {
  if (val === undefined || val === null) return [];
  return Array.isArray(val) ? val : [val];
}

function textOfXmlNode(node: unknown): string {
  if (node === null || node === undefined) return "";
  if (typeof node === "string" || typeof node === "number" || typeof node === "boolean") {
    return String(node);
  }
  if (typeof node === "object") {
    const rec = node as Record<string, unknown>;
    if ("#text" in rec) return String(rec["#text"] ?? "");
  }
  return "";
}

function resolveWorkbookTarget(target: string): string {
  const clean = target.replace(/^\/+/, "");
  if (clean.startsWith("xl/")) return clean;
  return `xl/${clean.replace(/^\.\//, "")}`;
}

function parseSharedStrings(xml: string | null): string[] {
  if (!xml) return [];
  const parsed = xmlParser.parse(xml) as { sst?: { si?: unknown[] } };
  const items = asArray(parsed?.sst?.si);
  return items.map((si) => {
    if (!si || typeof si !== "object") return textOfXmlNode(si);
    const rec = si as Record<string, unknown>;
    if ("t" in rec) return textOfXmlNode(rec.t);
    if ("r" in rec) {
      return asArray(rec.r)
        .map((run) => {
          if (run && typeof run === "object" && "t" in (run as Record<string, unknown>)) {
            return textOfXmlNode((run as Record<string, unknown>).t);
          }
          return "";
        })
        .join("");
    }
    return "";
  });
}

function parseSheetCells(
  xml: string,
  sharedStrings: string[],
): { cells: Record<string, XlsxCell>; maxRow: number; maxCol: number } {
  const cells: Record<string, XlsxCell> = {};
  let maxRow = 1;
  let maxCol = 1;
  const parsed = xmlParser.parse(xml) as {
    worksheet?: { sheetData?: { row?: Array<Record<string, unknown>> } };
  };
  const rows = asArray(parsed?.worksheet?.sheetData?.row);
  for (const rowNode of rows) {
    const rowIdxFromAttr = Number.parseInt(String(rowNode["@_r"] ?? "0"), 10);
    const cellNodes = asArray(rowNode.c) as Array<Record<string, unknown>>;
    let runningCol = 0;
    for (const cNode of cellNodes) {
      runningCol += 1;
      const rawRef = typeof cNode["@_r"] === "string" ? cNode["@_r"].toUpperCase() : "";
      const coord = rawRef ? parseCellRef(rawRef) : null;
      const row = coord?.row ?? (rowIdxFromAttr > 0 ? rowIdxFromAttr : 1);
      const col = coord?.col ?? runningCol;
      const ref = rawRef || `${colIndexToLetters(col)}${row}`;
      const type = typeof cNode["@_t"] === "string" ? cNode["@_t"] : undefined;
      const styleRaw = cNode["@_s"];
      const styleIndex =
        styleRaw !== undefined && styleRaw !== "" && Number.isFinite(Number(styleRaw))
          ? Number(styleRaw)
          : undefined;
      const formula = cNode.f !== undefined ? textOfXmlNode(cNode.f) : undefined;

      let value = "";
      if (type === "s") {
        const idx = Number.parseInt(textOfXmlNode(cNode.v), 10);
        value = Number.isFinite(idx) && idx >= 0 && idx < sharedStrings.length ? sharedStrings[idx]! : "";
      } else if (type === "inlineStr") {
        const isNode = cNode.is as Record<string, unknown> | undefined;
        if (isNode && "t" in isNode) {
          value = textOfXmlNode(isNode.t);
        } else if (isNode && "r" in isNode) {
          value = asArray(isNode.r)
            .map((run) => textOfXmlNode((run as Record<string, unknown>)?.t))
            .join("");
        }
      } else if (type === "b") {
        value = textOfXmlNode(cNode.v) === "1" ? "TRUE" : "FALSE";
      } else if (cNode.v !== undefined) {
        value = textOfXmlNode(cNode.v);
      }

      cells[ref] = {
        ref,
        row,
        col,
        value,
        ...(formula !== undefined ? { formula } : {}),
        ...(type !== undefined ? { type } : {}),
        ...(styleIndex !== undefined ? { styleIndex } : {}),
      };
      if (row > maxRow) maxRow = row;
      if (col > maxCol) maxCol = col;
    }
  }
  return { cells, maxRow: Math.max(maxRow, 10), maxCol: Math.max(maxCol, 6) };
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-DATA-ED-ED-EDIT-131
 * type: DATA
 * chain: ED-EDIT
 * rules: BR-DOC-DATA-002
 * term_ref: TERM-DOC-007
 * boundary: in=rawXlsxArchiveBytes | out=parsedXlsxWorkbookModel | does_not=mutate_source_xlsx_file
 */
export async function parseXlsxWorkbook(bytes: Uint8Array): Promise<XlsxWorkbook> {
  const zip = await JSZip.loadAsync(bytes);
  const workbookFile = zip.file("xl/workbook.xml");
  if (!workbookFile) {
    throw new Error("XLSX 包缺少核心部件 xl/workbook.xml");
  }
  const workbookXml = await workbookFile.async("string");
  const relsFile = zip.file("xl/_rels/workbook.xml.rels");
  const relsXml = relsFile ? await relsFile.async("string") : null;
  const sharedStringsFile = zip.file("xl/sharedStrings.xml");
  const sharedStrings = parseSharedStrings(
    sharedStringsFile ? await sharedStringsFile.async("string") : null,
  );

  const relMap = new Map<string, string>();
  if (relsXml) {
    const parsedRels = xmlParser.parse(relsXml) as {
      Relationships?: { Relationship?: Array<Record<string, unknown>> };
    };
    for (const rel of asArray(parsedRels?.Relationships?.Relationship)) {
      const id = String(rel["@_Id"] ?? "");
      const target = String(rel["@_Target"] ?? "");
      if (id && target) relMap.set(id, resolveWorkbookTarget(target));
    }
  }

  const parsedWb = xmlParser.parse(workbookXml) as {
    workbook?: { sheets?: { sheet?: Array<Record<string, unknown>> } };
  };
  const sheetNodes = asArray(parsedWb?.workbook?.sheets?.sheet);
  const sheets: XlsxSheet[] = [];

  for (let idx = 0; idx < sheetNodes.length; idx += 1) {
    const node = sheetNodes[idx]!;
    const name = String(node["@_name"] ?? `Sheet${idx + 1}`);
    const sheetId = String(node["@_sheetId"] ?? idx + 1);
    const rId = String(node["@_r:id"] ?? "");
    const partPath = relMap.get(rId) ?? `xl/worksheets/sheet${idx + 1}.xml`;
    const sheetFile = zip.file(partPath);
    if (!sheetFile) continue;
    const sheetXml = await sheetFile.async("string");
    const { cells, maxRow, maxCol } = parseSheetCells(sheetXml, sharedStrings);
    sheets.push({ name, sheetId, partPath, cells, maxRow, maxCol });
  }

  return { sheets };
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function buildCellXml(cellRef: string, rawInput: string, styleAttr: string): string {
  const stylePart = styleAttr ? ` ${styleAttr}` : "";
  const trimmed = rawInput.trim();
  if (rawInput === "") {
    return `<c r="${cellRef}"${stylePart}/>`;
  }
  if (rawInput.startsWith("=")) {
    const formula = rawInput.slice(1);
    return `<c r="${cellRef}"${stylePart}><f>${escapeXml(formula)}</f></c>`;
  }
  if (/^-?(?:\d+\.?\d*|\.\d+)$/.test(trimmed)) {
    return `<c r="${cellRef}"${stylePart}><v>${trimmed}</v></c>`;
  }
  const preserveSpace = /^\s|\s$|\n/.test(rawInput) ? ' xml:space="preserve"' : "";
  return `<c r="${cellRef}"${stylePart} t="inlineStr"><is><t${preserveSpace}>${escapeXml(rawInput)}</t></is></c>`;
}

function patchSingleCellInSheetXml(sheetXml: string, cellRef: string, rawInput: string): string {
  const upperRef = cellRef.toUpperCase();
  const coord = parseCellRef(upperRef);
  if (!coord) return sheetXml;

  // 1. 已有单元格：保留 s="..." 样式属性并原地外科替换
  const existingCellRe = new RegExp(
    `<c\\b([^>]*\\br="${upperRef}"[^>]*)(?:\\/>|>[\\s\\S]*?<\\/c>)`,
  );
  const existingMatch = existingCellRe.exec(sheetXml);
  if (existingMatch) {
    const attrs = existingMatch[1] ?? "";
    const styleMatch = /\bs="[^"]*"/.exec(attrs);
    const replacement = buildCellXml(upperRef, rawInput, styleMatch?.[0] ?? "");
    return (
      sheetXml.slice(0, existingMatch.index) +
      replacement +
      sheetXml.slice(existingMatch.index + existingMatch[0].length)
    );
  }

  const newCellXml = buildCellXml(upperRef, rawInput, "");

  // 2. 已有行：按列序插入新单元格
  const existingRowRe = new RegExp(
    `(<row\\b[^>]*\\br="${coord.row}"[^>]*>)([\\s\\S]*?)(<\\/row>)`,
  );
  const rowMatch = existingRowRe.exec(sheetXml);
  if (rowMatch) {
    const rowOpen = rowMatch[1]!;
    const rowInner = rowMatch[2]!;
    const rowClose = rowMatch[3]!;
    const cellRe = /<c\b[^>]*\br="([A-Za-z]+\d+)"[^>]*(?:\/>|>[\s\S]*?<\/c>)/g;
    let insertOffset = rowInner.length;
    let m: RegExpExecArray | null;
    while ((m = cellRe.exec(rowInner)) !== null) {
      const cCoord = parseCellRef(m[1]!);
      if (cCoord && cCoord.col > coord.col) {
        insertOffset = m.index;
        break;
      }
    }
    const nextRow =
      rowOpen +
      rowInner.slice(0, insertOffset) +
      newCellXml +
      rowInner.slice(insertOffset) +
      rowClose;
    return (
      sheetXml.slice(0, rowMatch.index) +
      nextRow +
      sheetXml.slice(rowMatch.index + rowMatch[0].length)
    );
  }

  // 3. 新行：在 <sheetData> 内按行号顺序插入
  const newRowXml = `<row r="${coord.row}">${newCellXml}</row>`;
  if (/<sheetData\s*\/>/.test(sheetXml)) {
    return sheetXml.replace(/<sheetData\s*\/>/, `<sheetData>${newRowXml}</sheetData>`);
  }
  const sheetDataMatch = /(<sheetData\b[^>]*>)([\s\S]*?)(<\/sheetData>)/.exec(sheetXml);
  if (!sheetDataMatch) return sheetXml;
  const sdOpen = sheetDataMatch[1]!;
  const sdInner = sheetDataMatch[2]!;
  const sdClose = sheetDataMatch[3]!;
  const rowScanRe = /<row\b[^>]*\br="(\d+)"[^>]*(?:\/>|>[\s\S]*?<\/row>)/g;
  let insertOffset = sdInner.length;
  let rm: RegExpExecArray | null;
  while ((rm = rowScanRe.exec(sdInner)) !== null) {
    const rNum = Number.parseInt(rm[1]!, 10);
    if (rNum > coord.row) {
      insertOffset = rm.index;
      break;
    }
  }
  const nextSheetData =
    sdOpen + sdInner.slice(0, insertOffset) + newRowXml + sdInner.slice(insertOffset) + sdClose;
  return (
    sheetXml.slice(0, sheetDataMatch.index) +
    nextSheetData +
    sheetXml.slice(sheetDataMatch.index + sheetDataMatch[0].length)
  );
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-DATA-ED-ED-EDIT-132
 * type: DATA
 * chain: ED-EDIT
 * rules: BR-DOC-DATA-002
 * term_ref: TERM-DOC-007
 * boundary: in=baseXlsxBytesWorkbookAndCellOverrides | out=surgicallyPatchedXlsxBytes | does_not=mutate_untouched_zip_entries_or_write_disk
 */
/**
 * 对 BXlsx 原包执行单元格级外科 OOXML Patch：
 * 仅修改存在单元格覆写的工作表 `<sheetData>`（保留原有 `s="..."` 样式索引），其余工作表、样式表、图表与 ZIP 条目字节原样透传。
 */
export async function patchXlsxPackageBytes(
  baseBytes: Uint8Array,
  workbook: XlsxWorkbook,
  cellOverrides: Record<string, string>,
): Promise<Uint8Array> {
  const overrideKeys = Object.keys(cellOverrides);
  if (!overrideKeys.length) return baseBytes;

  const zip = await JSZip.loadAsync(baseBytes);
  let mutatedAny = false;

  for (const sheet of workbook.sheets) {
    const prefix = `${sheet.partPath}::`;
    const sheetEntries = overrideKeys
      .filter((k) => k.startsWith(prefix))
      .map((k) => ({ ref: k.slice(prefix.length), val: cellOverrides[k]! }));
    if (!sheetEntries.length) continue;

    const file = zip.file(sheet.partPath);
    if (!file) continue;
    let xml = await file.async("string");
    const originalXml = xml;
    for (const { ref, val } of sheetEntries) {
      xml = patchSingleCellInSheetXml(xml, ref, val);
    }
    if (xml !== originalXml) {
      zip.file(sheet.partPath, xml);
      mutatedAny = true;
    }
  }

  if (!mutatedAny) return baseBytes;
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}
