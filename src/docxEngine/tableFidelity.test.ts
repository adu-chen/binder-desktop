import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { getSchema, type Editor } from "@tiptap/core";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { parseDocx } from "./parse";
import { computeBlockNodeFingerprint, docxModelToPmJson } from "./docxToPmJson";
import { patchDocxFromPmJson } from "./pmToDocxPatch";
import { buildEditorExtensions } from "../components/ed/extensions";
import { borderSpecToCss, OoxmlNativeAttrsExtension } from "../components/ed/extensions/OoxmlNativeAttrsExtension";
import { applyTableStylePresetToEditor } from "../components/ed/ObjectPropertiesPanel";
import { applyTableCustomBorders, readActiveBorderSummary } from "../services/edTableActions";
import { createUniversalState, executeUdeTransaction } from "../docxUde";

const DOCX_NS =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
  + 'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" '
  + 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

async function makeDocxZip(bodyXml: string, extraParts?: Record<string, string>): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
      + '<Default Extension="xml" ContentType="application/xml"/>'
      + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
      + (extraParts?.["word/numbering.xml"]
        ? '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>'
        : "")
      + (extraParts?.["word/styles.xml"]
        ? '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
        : "")
      + "</Types>",
  );
  zip.file(
    "_rels/.rels",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
      + "</Relationships>",
  );
  const relItems: string[] = [];
  if (extraParts?.["word/numbering.xml"]) {
    relItems.push('<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>');
  }
  if (extraParts?.["word/styles.xml"]) {
    relItems.push('<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>');
  }
  zip.file(
    "word/_rels/document.xml.rels",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relItems.join("")}</Relationships>`,
  );
  zip.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${DOCX_NS}><w:body>${bodyXml}<w:sectPr/></w:body></w:document>`,
  );
  for (const [k, v] of Object.entries(extraParts ?? {})) {
    zip.file(k, v);
  }
  return zip.generateAsync({ type: "uint8array" });
}

async function readDocXml(bytes: Uint8Array): Promise<string> {
  const zip = await JSZip.loadAsync(bytes);
  return (await zip.file("word/document.xml")?.async("string")) ?? "";
}

function roundTripThroughTipTapSchema(pmDoc: Record<string, unknown>): Record<string, unknown> {
  const schema = getSchema(buildEditorExtensions("full"));
  const pmNode = schema.nodeFromJSON(pmDoc);
  return pmNode.toJSON() as Record<string, unknown>;
}

function countMatches(xml: string, re: RegExp): number {
  return (xml.match(re) ?? []).length;
}

describe("DOCX Table Fidelity Regressions (T-P0-01..03, T-P1-01..03)", () => {
  it("T-P0-01: untouched complex tables (SDT, gridBefore, bidiVisual, hMerge, tcMar, tblCellSpacing, nested tbl) stay byte-identical on save", async () => {
    const complexTable1 =
      `<w:tbl>`
      + `<w:tblPr><w:tblW w:w="9000" w:type="dxa"/><w:bidiVisual/></w:tblPr>`
      + `<w:tblGrid><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/></w:tblGrid>`
      + `<w:tr><w:trPr><w:gridBefore w:val="1"/><w:wBefore w:w="3000" w:type="dxa"/></w:trPr>`
      + `<w:tc><w:tcPr><w:hMerge w:val="restart"/></w:tcPr><w:p><w:r><w:t>RTL首格</w:t></w:r></w:p></w:tc>`
      + `<w:tc><w:tcPr><w:hMerge/></w:tcPr><w:p/></w:tc>`
      + `</w:tr>`
      + `<w:tr>`
      + `<w:sdt><w:sdtPr><w:tag w:val="cell-sdt"/></w:sdtPr><w:sdtContent><w:tc><w:p><w:r><w:t>SDT单元格</w:t></w:r></w:p></w:tc></w:sdtContent></w:sdt>`
      + `<w:tc><w:p><w:r><w:t>列2</w:t></w:r></w:p></w:tc>`
      + `<w:tc><w:p><w:r><w:t>列3</w:t></w:r></w:p></w:tc>`
      + `</w:tr></w:tbl>`;

    const complexTable2 =
      `<w:tbl>`
      + `<w:tblPr><w:tblW w:w="3000" w:type="pct"/><w:tblCellSpacing w:w="100" w:type="dxa"/></w:tblPr>`
      + `<w:tblGrid><w:gridCol w:w="4500"/><w:gridCol w:w="4500"/></w:tblGrid>`
      + `<w:tr>`
      + `<w:tc><w:tcPr><w:tcMar><w:top w:w="400" w:type="dxa"/><w:left w:w="60" w:type="dxa"/></w:tcMar></w:tcPr><w:p><w:r><w:t>嵌套外层</w:t></w:r></w:p>`
      + `<w:tbl><w:tblGrid><w:gridCol w:w="2000"/></w:tblGrid><w:tr><w:tc><w:p><w:r><w:t>N1</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:p/>`
      + `</w:tc>`
      + `<w:tc><w:p><w:r><w:t>普通格</w:t></w:r></w:p></w:tc>`
      + `</w:tr></w:tbl>`;

    const bytes = await makeDocxZip(
      `<w:p><w:r><w:t>外层段落原文</w:t></w:r></w:p>${complexTable1}${complexTable2}`,
    );

    const parsed = await parseDocx(bytes);
    const { doc } = docxModelToPmJson(parsed);
    const rtDoc = roundTripThroughTipTapSchema(doc as Record<string, unknown>);

    // Verify table snapshot matches identically after full TipTap schema round-trip
    const rtContent = (rtDoc.content as Array<Record<string, unknown>>) ?? [];
    for (const node of rtContent) {
      if (node.type === "table") {
        const attrs = (node.attrs as Record<string, unknown>) ?? {};
        expect(typeof attrs.ooxmlNativeSnapshot).toBe("string");
        expect(computeBlockNodeFingerprint(node)).toBe(attrs.ooxmlNativeSnapshot);
      }
    }

    // Mutate ONLY the outer paragraph, leaving both tables untouched
    const para0 = rtContent[0];
    para0.content = [{ type: "text", text: "外层段落已编辑" }];

    const patched = await patchDocxFromPmJson(bytes, rtDoc);
    expect(patched.stats.patchedBlocks).toBe(1);
    expect(patched.stats.preservedByteIdentical).toBe(2);

    const outXml = await readDocXml(patched.bytes);
    expect(outXml).toContain("外层段落已编辑");
    expect(outXml).toContain("<w:sdt>");
    expect(outXml).toContain('<w:gridBefore w:val="1"');
    expect(outXml).toContain("<w:bidiVisual");
    expect(outXml).toContain("<w:hMerge");
    expect(outXml).toContain('<w:tblCellSpacing w:w="100"');
    expect(outXml).toContain('<w:top w:w="400"');
    expect(countMatches(outXml, /<w:tbl[\s>]/g)).toBe(3);
  });

  it("T-P0-02 & T-P1-02: nested tables, tblCellSpacing, tcMar, bidiVisual & widthPct decode into Edit Mode AND survive active table edit + save", async () => {
    const bodyXml =
      `<w:tbl>`
      + `<w:tblPr><w:tblW w:w="3000" w:type="pct"/><w:jc w:val="center"/><w:bidiVisual/><w:tblCellSpacing w:w="100" w:type="dxa"/></w:tblPr>`
      + `<w:tblGrid><w:gridCol w:w="4500"/><w:gridCol w:w="4500"/></w:tblGrid>`
      + `<w:tr>`
      + `<w:tc><w:tcPr><w:tcMar><w:top w:w="400" w:type="dxa"/><w:left w:w="60" w:type="dxa"/></w:tcMar></w:tcPr>`
      + `<w:p><w:r><w:t>外层标题</w:t></w:r></w:p>`
      + `<w:tbl><w:tblGrid><w:gridCol w:w="2000"/><w:gridCol w:w="2000"/></w:tblGrid><w:tr><w:tc><w:p><w:r><w:t>N1</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>N2</w:t></w:r></w:p></w:tc></w:tr></w:tbl>`
      + `<w:p><w:r><w:t>外层尾注</w:t></w:r></w:p>`
      + `</w:tc>`
      + `<w:tc><w:p><w:r><w:t>待改单元格</w:t></w:r></w:p></w:tc>`
      + `</w:tr></w:tbl>`;

    const bytes = await makeDocxZip(bodyXml);
    const parsed = await parseDocx(bytes);
    const { doc } = docxModelToPmJson(parsed);
    const rtDoc = roundTripThroughTipTapSchema(doc as Record<string, unknown>);

    const tbl = (rtDoc.content as Array<Record<string, unknown>>)[0];
    const tblAttrs = tbl.attrs as Record<string, unknown>;
    expect(tblAttrs.ooxmlBidiVisual).toBe(true);
    expect(tblAttrs.ooxmlCellSpacing).toBe(100);
    expect(tblAttrs.ooxmlWidthPct).toBe(60);
    expect(tblAttrs.ooxmlAlign).toBe("center");

    const row0 = (tbl.content as Array<Record<string, unknown>>)[0];
    const cell0 = (row0.content as Array<Record<string, unknown>>)[0];
    const cell0Attrs = cell0.attrs as Record<string, unknown>;
    expect(cell0Attrs.ooxmlCellMar).toMatchObject({ top: 400, left: 60 });

    const cell0Children = (cell0.content as Array<Record<string, unknown>>) ?? [];
    const nestedTbl = cell0Children.find((c) => c.type === "table");
    expect(nestedTbl).toBeTruthy();
    expect(JSON.stringify(nestedTbl)).toContain("N1");
    expect(JSON.stringify(nestedTbl)).toContain("N2");

    // Edit cell 1 to trigger table rebuild
    const cell1 = (row0.content as Array<Record<string, unknown>>)[1];
    ((cell1.content as Array<Record<string, unknown>>)[0]).content = [{ type: "text", text: "已修改单元格" }];

    const patched = await patchDocxFromPmJson(bytes, rtDoc);
    expect(patched.stats.patchedBlocks).toBe(1);
    const outXml = await readDocXml(patched.bytes);
    expect(outXml).toContain("已修改单元格");
    expect(countMatches(outXml, /<w:tbl[\s>]/g)).toBe(2);
    expect(outXml).toContain("N1");
    expect(outXml).toContain("N2");
    expect(outXml).toContain("<w:bidiVisual/>");
    expect(outXml).toContain('<w:tblCellSpacing w:w="100" w:type="dxa"/>');
    expect(outXml).toContain('<w:tblW w:w="3000" w:type="pct"/>');
    expect(outXml).toContain('<w:tcMar><w:top w:w="400" w:type="dxa"/><w:left w:w="60" w:type="dxa"/></w:tcMar>');
  });

  it("T-P0-03 & T-P1-02: cell OMML <m:oMathPara><m:oMath>, bullet/ordered lists & tbRl vertical text decode for Preview & Edit and survive save", async () => {
    const numberingXml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
      + `<w:numbering ${DOCX_NS}>`
      + `<w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/></w:lvl></w:abstractNum>`
      + `<w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl></w:abstractNum>`
      + `<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>`
      + `<w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>`
      + `</w:numbering>`;

    const bodyXml =
      `<w:tbl><w:tblGrid><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/></w:tblGrid><w:tr>`
      + `<w:tc><w:p><w:r><w:t>分式公式：</w:t></w:r></w:p>`
      + `<w:p><m:oMathPara><m:oMath><m:r><m:t>x=</m:t></m:r><m:f><m:num><m:r><m:t>a+b</m:t></m:r></m:num><m:den><m:r><m:t>c</m:t></m:r></m:den></m:f></m:oMath></m:oMathPara></w:p></w:tc>`
      + `<w:tc>`
      + `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>项A</w:t></w:r></w:p>`
      + `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:t>步骤1</w:t></w:r></w:p>`
      + `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:t>步骤2</w:t></w:r></w:p>`
      + `</w:tc>`
      + `<w:tc><w:tcPr><w:textDirection w:val="tbRl"/></w:tcPr><w:p><w:r><w:t>竖排中文</w:t></w:r></w:p></w:tc>`
      + `</w:tr></w:tbl>`;

    const bytes = await makeDocxZip(bodyXml, { "word/numbering.xml": numberingXml });
    const parsed = await parseDocx(bytes);

    // Preview engine layer: cell richParas MUST carry run.math.omml
    const tblBlock = parsed.blocks.find((b) => b.type === "table");
    const mathCell = tblBlock?.table?.rows[0]?.[0];
    const mathRun = mathCell?.richParas?.[1]?.runs?.find((r) => r.math?.omml);
    expect(mathRun?.math?.omml).toContain("<m:f>");

    // Edit Mode PM layer: block math + bulletList + orderedList + ooxmlTextDirection
    const { doc } = docxModelToPmJson(parsed);
    const rtDoc = roundTripThroughTipTapSchema(doc as Record<string, unknown>);
    const tbl = (rtDoc.content as Array<Record<string, unknown>>)[0];
    const cells = ((tbl.content as Array<Record<string, unknown>>)[0].content as Array<Record<string, unknown>>);

    const mathPara = (cells[0].content as Array<Record<string, unknown>>)[1];
    const mathNode = (mathPara.content as Array<Record<string, unknown>>)[0];
    expect(mathNode.type).toBe("math");
    expect((mathNode.attrs as Record<string, unknown>).display).toBe("block");
    expect(String((mathNode.attrs as Record<string, unknown>).latex)).toContain("\\frac{a+b}{c}");

    const listTypes = ((cells[1].content as Array<Record<string, unknown>>) ?? []).map((n) => n.type);
    expect(listTypes).toEqual(["bulletList", "orderedList"]);
    expect((cells[2].attrs as Record<string, unknown>).ooxmlTextDirection).toBe("tbRl");

    // Edit cell 0 heading text -> force rebuild -> verify OMML & tbRl survive
    ((cells[0].content as Array<Record<string, unknown>>)[0]).content = [{ type: "text", text: "分式公式（已改）：" }];
    const patched = await patchDocxFromPmJson(bytes, rtDoc);
    const outXml = await readDocXml(patched.bytes);
    expect(outXml).toContain("分式公式（已改）：");
    expect(outXml).toContain("<m:oMathPara>");
    expect(outXml).toContain("<m:oMath>");
    expect(outXml).toContain("<m:f>");
    expect(outXml).toContain('<w:textDirection w:val="tbRl"/>');
  });

  it("T-P1-01: applyTableStylePresetToEditor clears white header text on light preset and sets white text on dark preset", () => {
    const schema = getSchema(buildEditorExtensions("full"));
    const initDoc = schema.nodeFromJSON({
      type: "doc",
      content: [
        {
          type: "table",
          attrs: { blockId: "b_tbl_1", tableId: "t_1" },
          content: [
            {
              type: "tableRow",
              content: [
                {
                  type: "tableHeader",
                  attrs: { backgroundColor: "#1F4E79" },
                  content: [
                    {
                      type: "paragraph",
                      content: [{ type: "text", text: "指标名称", marks: [{ type: "bold" }, { type: "textStyle", attrs: { color: "#FFFFFF" } }] }],
                    },
                  ],
                },
              ],
            },
            {
              type: "tableRow",
              content: [
                {
                  type: "tableCell",
                  content: [{ type: "paragraph", content: [{ type: "text", text: "数据值" }] }],
                },
              ],
            },
          ],
        },
      ],
    });

    let state = EditorState.create({ doc: initDoc, schema });
    const fakeEditor = {
      get state() {
        return state;
      },
      view: {
        dispatch(tr: typeof state.tr) {
          state = state.apply(tr);
        },
      },
    } as unknown as Editor;

    // Switch dark-header table to light zebra_gray (#F1F5F9): white text color MUST be cleared
    expect(applyTableStylePresetToEditor(fakeEditor, 0, "zebra_gray")).toBe(true);
    let headerCell = state.doc.child(0).child(0).child(0);
    expect(headerCell.attrs.backgroundColor).toBe("#F1F5F9");
    let headerText = headerCell.child(0).child(0);
    const lightTsMark = headerText.marks.find((m) => m.type.name === "textStyle");
    expect(lightTsMark?.attrs?.color ?? null).toBeNull();
    expect(headerText.marks.some((m) => m.type.name === "bold")).toBe(true);

    // Switch to dark navy_accent (#156082): header text color MUST become crisp white #FFFFFF
    expect(applyTableStylePresetToEditor(fakeEditor, 0, "navy_accent")).toBe(true);
    headerCell = state.doc.child(0).child(0).child(0);
    expect(headerCell.attrs.backgroundColor).toBe("#156082");
    headerText = headerCell.child(0).child(0);
    const darkTsMark = headerText.marks.find((m) => m.type.name === "textStyle");
    expect(darkTsMark?.attrs?.color).toBe("#FFFFFF");
  });

  it("T-P1-03: Agent table.set_cell accepts vAlign/verticalAlign aliases and persists <w:vAlign w:val=\"center\"/>", async () => {
    const bytes = await makeDocxZip(
      `<w:tbl><w:tblGrid><w:gridCol w:w="4000"/><w:gridCol w:w="4000"/></w:tblGrid>`
      + `<w:tr><w:tc><w:p><w:r><w:t>A1</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>B1</w:t></w:r></w:p></w:tc></w:tr></w:tbl>`,
    );
    const parsed = await parseDocx(bytes);
    const { doc } = docxModelToPmJson(parsed);
    const uState = createUniversalState(doc);
    const tableId = String(uState.editorState.doc.child(0).attrs.tableId);

    const res = executeUdeTransaction(uState, {
      operations: [
        {
          op: "table.set_cell",
          tableId,
          row: 0,
          col: 0,
          content: [{ text: "已居中", format: { bold: true } }],
          cellStyle: { backgroundColor: "#E8F5E9", vAlign: "center" },
        },
        {
          op: "table.set_cell",
          tableId,
          row: 0,
          col: 1,
          content: "middle归一化",
          cellStyle: { verticalAlign: "middle" },
        },
      ],
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const nextDoc = res.nextState.editorState.doc;
    expect(nextDoc.child(0).child(0).child(0).attrs.ooxmlVAlign).toBe("center");
    expect(nextDoc.child(0).child(0).child(1).attrs.ooxmlVAlign).toBe("center");

    const patched = await patchDocxFromPmJson(bytes, nextDoc.toJSON());
    const outXml = await readDocXml(patched.bytes);
    expect(countMatches(outXml, /<w:vAlign w:val="center"\/>/g)).toBe(2);
    expect(outXml).toContain('w:fill="E8F5E9"');
  });

  it("Real fixture smoke check (Cases 04, 07, 08): untouched & edited table fidelity against real DOCX files", async () => {
    const fsMod = (await import(/* @vite-ignore */ "node:" + "fs")) as {
      existsSync: (p: string) => boolean;
      readdirSync: (p: string) => string[];
      readFileSync: (p: string) => Uint8Array;
    };
    const pathMod = (await import(/* @vite-ignore */ "node:" + "path")) as {
      resolve: (...parts: string[]) => string;
      join: (...parts: string[]) => string;
    };
    const cwd = (globalThis as unknown as { process?: { cwd?: () => string } }).process?.cwd?.() ?? ".";
    const fixtureDir = pathMod.resolve(cwd, "docx-native-verify/docx表格用例");
    if (!fsMod.existsSync(fixtureDir)) return;
    const files = fsMod.readdirSync(fixtureDir).filter((f: string) => f.endsWith(".docx") && !f.endsWith(".draft.docx"));
    const findCase = (prefix: string) => files.find((f: string) => f.startsWith(prefix));

    // Case 04: 6 tables (2 outer + 4 nested), tcMar, tblCellSpacing
    const f04 = findCase("04_");
    if (f04) {
      const bytes = new Uint8Array(fsMod.readFileSync(pathMod.join(fixtureDir, f04)));
      const parsed = await parseDocx(bytes);
      const { doc } = docxModelToPmJson(parsed);
      const rtDoc = roundTripThroughTipTapSchema(doc as Record<string, unknown>);
      const pmJsonStr = JSON.stringify(rtDoc);
      expect(pmJsonStr).toContain("N1");
      expect(pmJsonStr).toContain("M1");
      expect(pmJsonStr).toContain("V1");
      // Edit first paragraph only -> all outer tables must stay byte-identical
      const firstPara = (rtDoc.content as Array<Record<string, unknown>>).find((n) => n.type === "paragraph" || n.type === "heading");
      if (firstPara) firstPara.content = [{ type: "text", text: "Case04测试编辑" }];
      const patched = await patchDocxFromPmJson(bytes, rtDoc);
      const outXml = await readDocXml(patched.bytes);
      expect(countMatches(outXml, /<w:tbl[\s>]/g)).toBe(6);
      expect(countMatches(outXml, /<w:tcMar[\s>]/g)).toBeGreaterThanOrEqual(1);
      expect(countMatches(outXml, /<w:tblCellSpacing[\s>]/g)).toBeGreaterThanOrEqual(1);
    }

    // Case 07: SDT, gridBefore, bidiVisual, hMerge all preserved on untouched save
    const f07 = findCase("07_");
    if (f07) {
      const bytes = new Uint8Array(fsMod.readFileSync(pathMod.join(fixtureDir, f07)));
      const parsed = await parseDocx(bytes);
      const { doc } = docxModelToPmJson(parsed);
      const rtDoc = roundTripThroughTipTapSchema(doc as Record<string, unknown>);
      for (const n of (rtDoc.content as Array<Record<string, unknown>>)) {
        if (n.type === "table") {
          const a = (n.attrs as Record<string, unknown>) ?? {};
          expect(computeBlockNodeFingerprint(n)).toBe(a.ooxmlNativeSnapshot);
        }
      }
      const firstPara = (rtDoc.content as Array<Record<string, unknown>>).find((n) => n.type === "paragraph" || n.type === "heading");
      if (firstPara) firstPara.content = [{ type: "text", text: "Case07测试编辑" }];
      const patched = await patchDocxFromPmJson(bytes, rtDoc);
      const outXml = await readDocXml(patched.bytes);
      expect(countMatches(outXml, /<w:sdt[\s>]/g)).toBeGreaterThanOrEqual(2);
      expect(countMatches(outXml, /<w:gridBefore[\s>]/g)).toBeGreaterThanOrEqual(2);
      expect(countMatches(outXml, /<w:bidiVisual[\s/>]/g)).toBeGreaterThanOrEqual(1);
      expect(countMatches(outXml, /<w:hMerge[\s/>]/g)).toBeGreaterThanOrEqual(2);
    }

    // Case 08: cell OMML fraction + lists + tbRl decoded AND preserved even after editing the table!
    const f08 = findCase("08_");
    if (f08) {
      const bytes = new Uint8Array(fsMod.readFileSync(pathMod.join(fixtureDir, f08)));
      const parsed = await parseDocx(bytes);
      const tblBlock = parsed.blocks.find((b) => b.type === "table");
      const hasOmmlInPreview = JSON.stringify(tblBlock?.table ?? {}).includes("<m:f>");
      expect(hasOmmlInPreview).toBe(true);

      const { doc } = docxModelToPmJson(parsed);
      const rtDoc = roundTripThroughTipTapSchema(doc as Record<string, unknown>);
      const rtJson = JSON.stringify(rtDoc);
      expect(rtJson).toContain("\\frac{a+b}{c}");
      expect(rtJson).toContain('"type":"bulletList"');
      expect(rtJson).toContain('"type":"orderedList"');
      expect(rtJson).toContain('"ooxmlTextDirection":"tbRl"');

      // Edit a paragraph inside the table -> verify OMML + tbRl + drawings STILL survive rebuild!
      const tbl = (rtDoc.content as Array<Record<string, unknown>>).find((n) => n.type === "table")!;
      const r1c0 = ((tbl.content as Array<Record<string, unknown>>)[1].content as Array<Record<string, unknown>>)[0];
      ((r1c0.content as Array<Record<string, unknown>>)[0]).content = [{ type: "text", text: "分式公式（实测编辑）：" }];
      const patched = await patchDocxFromPmJson(bytes, rtDoc);
      const outXml = await readDocXml(patched.bytes);
      expect(outXml).toContain("分式公式（实测编辑）：");
      expect(countMatches(outXml, /<m:oMath[\s>]/g)).toBeGreaterThanOrEqual(1);
      expect(countMatches(outXml, /<w:textDirection w:val="tbRl"\/>/g)).toBeGreaterThanOrEqual(1);
      expect(countMatches(outXml, /<w:drawing[\s>]/g)).toBeGreaterThanOrEqual(2);
    }
  });

  it("Border Fidelity & Ribbon Commands: resolved table/cell border CSS (double/dashed/dotted/thick/none) + applyTableCustomBorders OOXML round-trip", async () => {
    expect(borderSpecToCss({ style: "double", szEighths: 8, color: "1F4E79" })).toBe("3.00pt double #1F4E79");
    expect(borderSpecToCss({ style: "dashed", szEighths: 8, color: "C00000" })).toBe("1.00pt dashed #C00000");
    expect(borderSpecToCss({ style: "dotted", szEighths: 12, color: "7030A0" })).toBe("1.50pt dotted #7030A0");
    expect(borderSpecToCss({ style: "thick", szEighths: 36, color: "000000" })).toBe("4.50pt solid #000000");
    expect(borderSpecToCss({ style: "nil", szEighths: 0 })).toBe("none");

    // Table with nil table borders + distinct per-cell borders (like Case 01 Table C)
    const tableCXml =
      `<w:tbl><w:tblPr><w:tblBorders>`
      + `<w:top w:val="nil" w:sz="0" w:space="0" w:color="auto"/>`
      + `<w:left w:val="nil" w:sz="0" w:space="0" w:color="auto"/>`
      + `<w:bottom w:val="nil" w:sz="0" w:space="0" w:color="auto"/>`
      + `<w:right w:val="nil" w:sz="0" w:space="0" w:color="auto"/>`
      + `<w:insideH w:val="nil" w:sz="0" w:space="0" w:color="auto"/>`
      + `<w:insideV w:val="nil" w:sz="0" w:space="0" w:color="auto"/>`
      + `</w:tblBorders></w:tblPr>`
      + `<w:tblGrid><w:gridCol w:w="3200"/><w:gridCol w:w="3200"/></w:tblGrid>`
      + `<w:tr>`
      + `<w:tc><w:tcPr><w:tcBorders><w:top w:val="double" w:sz="8" w:color="1F4E79"/><w:left w:val="double" w:sz="8" w:color="1F4E79"/><w:bottom w:val="double" w:sz="8" w:color="1F4E79"/><w:right w:val="double" w:sz="8" w:color="1F4E79"/></w:tcBorders></w:tcPr><w:p><w:r><w:t>双线格</w:t></w:r></w:p></w:tc>`
      + `<w:tc><w:p><w:r><w:t>空无框格</w:t></w:r></w:p></w:tc>`
      + `</w:tr></w:tbl>`;
    const bytes = await makeDocxZip(tableCXml);
    const parsed = await parseDocx(bytes);
    const { doc } = docxModelToPmJson(parsed);
    const schema = getSchema(buildEditorExtensions("full"));
    const pmDoc = schema.nodeFromJSON(doc);
    const plugins = OoxmlNativeAttrsExtension.config.addProseMirrorPlugins!.call({
      name: "ooxmlNativeAttrs",
      options: {},
      storage: {},
      editor: {} as Editor,
      parent: undefined,
    } as never);
    let state = EditorState.create({ doc: pmDoc, schema, plugins });

    // Check ProseMirror decorations: table must NOT emit legacy data-binder-table-border="none"
    const decoFn = plugins[0].props.decorations!;
    const decoSet = decoFn.call(plugins[0], state);
    const allDecos = decoSet ? (decoSet as unknown as { find: () => Array<{ type?: { attrs?: Record<string, string> } }> }).find() : [];
    const attrsList = allDecos.map((d) => d.type?.attrs ?? {});
    expect(attrsList.some((a) => a["data-binder-table-border"] === "none")).toBe(false);
    expect(attrsList.some((a) => a["data-ooxml-resolved-borders"] === "1")).toBe(true);
    expect(attrsList.some((a) => (a.style ?? "").includes("3.00pt double #1F4E79"))).toBe(true);
    expect(attrsList.some((a) => (a.style ?? "").includes("border-top:none"))).toBe(true);

    // Move cursor into cell (0,0) and apply custom table outer + cell thick red borders via Ribbon command
    const firstTextPos = 4;
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, firstTextPos)));
    const fakeEditor = {
      isDestroyed: false,
      get state() {
        return state;
      },
      view: {
        dispatch(tr: typeof state.tr) {
          state = state.apply(tr);
        },
      },
    } as unknown as Editor;

    const summary = readActiveBorderSummary(fakeEditor);
    expect(summary.style).toBe("double");
    expect(summary.color).toBe("#1F4E79");

    expect(
      applyTableCustomBorders(fakeEditor, {
        scope: "table",
        edges: "outer",
        style: "double",
        widthPt: 1.5,
        color: "#1F4E79",
      }),
    ).toBe(true);

    expect(
      applyTableCustomBorders(fakeEditor, {
        scope: "cell",
        edges: "all",
        style: "thick",
        widthPt: 3,
        color: "#C00000",
      }),
    ).toBe(true);

    const patched = await patchDocxFromPmJson(bytes, state.doc.toJSON());
    const outXml = await readDocXml(patched.bytes);
    expect(outXml).toContain('<w:top w:val="double" w:sz="12" w:space="0" w:color="1F4E79"/>');
    expect(outXml).toContain('<w:top w:val="thick" w:sz="24" w:space="0" w:color="C00000"/>');
  });

  it("Title 样式底边框继承与空段落底边框 horizontalRule 颜色线宽透传至编辑态 PM JSON", async () => {
    const zip = new JSZip();
    zip.file(
      "[Content_Types].xml",
      '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>',
    );
    zip.file(
      "_rels/.rels",
      '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    );
    zip.file(
      "word/_rels/document.xml.rels",
      '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
    );
    zip.file(
      "word/styles.xml",
      '<?xml version="1.0" encoding="UTF-8"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="8" w:space="4" w:color="4F81BD"/></w:pBdr></w:pPr></w:style></w:styles>',
    );
    zip.file(
      "word/document.xml",
      '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
        + '<w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t>03 列宽压力</w:t></w:r></w:p>'
        + '<w:p><w:r><w:t>副标题说明</w:t></w:r></w:p>'
        + '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="12" w:space="1" w:color="1F4E79"/></w:pBdr></w:pPr></w:p>'
        + "</w:body></w:document>",
    );
    const bytes = new Uint8Array(await zip.generateAsync({ type: "uint8array" }));
    const parsed = await parseDocx(bytes);
    const { doc } = docxModelToPmJson(parsed);
    const nodes = doc.content ?? [];
    // 样式表级底边框由 buildDocxStylesCss 通过 [data-ooxml-style-id="Title"] 承接，不拍平污染 PM own 属性
    expect(nodes[0]?.attrs?.ooxmlStyleId).toBe("Title");
    expect(nodes[0]?.attrs?.borderBottom).toBeUndefined();
    const { buildDocxStylesCss } = await import("./styleRegistry");
    const stylesCss = buildDocxStylesCss(parsed.styles);
    expect(stylesCss).toContain('[data-ooxml-style-id="Title"]');
    expect(stylesCss).toContain("border-bottom:1pt solid #4F81BD");
    // 直接空段落底边框转 horizontalRule 时完整保留颜色与粗细
    expect(nodes[2]?.type).toBe("horizontalRule");
    expect(nodes[2]?.attrs?.borderBottom).toBe("1.5pt solid #1F4E79");

    // 验证编辑器完整 Schema 保留 horizontalRule.borderBottom 属性不丢失
    const schema = getSchema(buildEditorExtensions("full"));
    const pmDoc = schema.nodeFromJSON(doc);
    expect(pmDoc.child(0).attrs.ooxmlStyleId).toBe("Title");
    expect(pmDoc.child(2).attrs.borderBottom).toBe("1.5pt solid #1F4E79");
  });
});
