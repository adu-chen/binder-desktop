// covers: BR-ED-DATA-014
/**
 * @TEST
 * covers: BR-ED-DATA-001, BR-DOC-DATA-002, BR-ED-DATA-003, BR-CORE-STATE-001
 * layer: unit
 * owner: ED
 */
import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import type { JSONContent } from "@tiptap/core";
import {
  INLINE_ATOM_SENTINEL,
  buildCharIndexMap,
  buildDocumentOutline,
  computeCanonicalBlockFingerprint,
  computeDocContentHash,
  createHeadlessEditorState,
  createUniversalDocxSchema,
  createUniversalState,
  executeUdeTransaction,
  findBlockById,
  headerFooterUri,
  lintDocxUniversalState,
  parsePmDocFromJson,
  projectBlocksWithDeltaStyle,
  projectDocumentOverview,
  projectLayoutGeometryFeedback,
  queryBlocks,
  querySpans,
  queryTableCells,
  resolveEffectiveBlockStyle,
  resolveSpanSelector,
  rollbackUdeTransaction,
  runUdeTransactionOnV2Session,
} from "./index";
import {
  buildBinderAnchorsXml,
  computeImageAnchorFingerprint,
  createAnchorResolver,
  parseBinderAnchorsXml,
} from "../docxEngine/blockAnchors";
import { parseDocx } from "../docxEngine/parse";
import { docxModelToPmJson } from "../docxEngine/docxToPmJson";
import { patchDocxFromPmJson } from "../docxEngine/pmToDocxPatch";
import { extractPageSetupFromParsedDoc } from "../docxEngine/section";
import {
  clearDocxV2Session,
  commitDocxV2SavedBytes,
  getDocxV2Revision,
  getDocxV2Session,
  peekDocxV2PatchOptions,
  recordDocxV2StyleOverride,
  setDocxV2BaseSession,
  updateDocxV2PmDoc,
  upsertDocxV2Comment,
} from "../docxEngine/v2SessionStore";
import { fingerprintBlockNode, projectAgentEditableBlocksFromPmDoc } from "../services/edBlockOps";
import { applyHeadlessBlockOps, applyHeadlessTableOps, extractHeadlessBlockSnapshots } from "../services/edHeadlessPm";
import {
  executeEditorUdeTransaction,
  getEditorUdeState,
  lintEditorDocx,
  queryEditorDocxBlocks,
} from "../services/edUdeBridge";
import { executeUiBridgeRequest } from "../services/uiAgentBridge";

/** 构造包含段落、表格与 1x1 PNG 图片的最小合法 OOXML .docx 二进制，用于端到端跨会话 ID 往返测试。 */
async function buildMinimalRichDocxBytes(): Promise<Uint8Array> {
  const zip = new JSZip();
  const tinyPngBase64 =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const pngBytes = Uint8Array.from(atob(tinyPngBase64), (c) => c.charCodeAt(0));

  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`,
  );
  zip.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`,
  );
  zip.file(
    "word/_rels/document.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdImg1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>
</Relationships>`,
  );
  zip.file("word/media/image1.png", pngBytes);
  zip.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
  xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
  <w:body>
    <w:p><w:r><w:t>第一段正文</w:t></w:r></w:p>
    <w:tbl>
      <w:tr>
        <w:tc><w:p><w:r><w:t>表头A</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>表头B</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
    <w:p>
      <w:r>
        <w:drawing>
          <wp:inline distT="0" distB="0" distL="0" distR="0">
            <wp:extent cx="914400" cy="914400"/>
            <wp:docPr id="1" name="Picture 1" descr="示例图片"/>
            <a:graphic>
              <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
                <pic:pic>
                  <pic:nvPicPr><pic:cNvPr id="1" name="image1.png"/><pic:cNvPicPr/></pic:nvPicPr>
                  <pic:blipFill><a:blip r:embed="rIdImg1"/></pic:blipFill>
                  <pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="914400" cy="914400"/></a:xfrm></pic:spPr>
                </pic:pic>
              </a:graphicData>
            </a:graphic>
          </wp:inline>
        </w:drawing>
      </w:r>
    </w:p>
    <w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr>
  </w:body>
</w:document>`,
  );
  return zip.generateAsync({ type: "uint8array" });
}

describe("UDE Stage 1: 全节点 ID 注册、跨会话持久化、零 DOM Schema 与指纹同构", () => {
  it("零 DOM 统一 Schema 完整保留 callout/math/embeddedComponent/horizontalRule/taskList/taskItem 的 blockId", () => {
    const schema = createUniversalDocxSchema();
    for (const typeName of [
      "callout",
      "math",
      "embeddedComponent",
      "horizontalRule",
      "taskList",
      "taskItem",
      "table",
      "paragraph",
      "heading",
    ]) {
      expect(schema.nodes[typeName]?.spec.attrs?.blockId, `${typeName} 必须注册 blockId`).toBeDefined();
    }

    const docJson: JSONContent = {
      type: "doc",
      content: [
        {
          type: "callout",
          attrs: { blockId: "b_x_CALL0001", variant: "info" },
          content: [{ type: "paragraph", attrs: { blockId: "b_p_CALL0002" }, content: [{ type: "text", text: "提示框内容" }] }],
        },
        {
          type: "horizontalRule",
          attrs: { blockId: "b_x_HR000001", dataPageBreak: "1" },
        },
        {
          type: "taskList",
          attrs: { blockId: "b_x_TL000001" },
          content: [
            {
              type: "taskItem",
              attrs: { blockId: "b_x_TI000001", checked: true },
              content: [{ type: "paragraph", attrs: { blockId: "b_p_TI000002" }, content: [{ type: "text", text: "待办项" }] }],
            },
          ],
        },
        {
          type: "paragraph",
          attrs: { blockId: "b_p_MATH0001" },
          content: [{ type: "math", attrs: { blockId: "b_x_MATH0002", latex: "E=mc^2", display: false } }],
        },
      ],
    };

    const state = createHeadlessEditorState(docJson, schema);
    const roundTripped = state.doc.toJSON() as JSONContent;
    expect(roundTripped.content?.[0]?.attrs?.blockId).toBe("b_x_CALL0001");
    expect(roundTripped.content?.[1]?.attrs?.blockId).toBe("b_x_HR000001");
    expect(roundTripped.content?.[2]?.attrs?.blockId).toBe("b_x_TL000001");
    expect(roundTripped.content?.[2]?.content?.[0]?.attrs?.blockId).toBe("b_x_TI000001");
    expect(roundTripped.content?.[3]?.content?.[0]?.attrs?.blockId).toBe("b_x_MATH0002");
  });

  it("binder-anchors.xml 完整往返持久化 tableId 与 image binderImageId", () => {
    const imgFp = computeImageAnchorFingerprint({ src: "data:image/png;base64,AAAA", alt: "图1", width: "320" });
    const xml = buildBinderAnchorsXml([
      { docxIndex: 1, kind: "table", blockId: "b_x_AAA11111", tableId: "b_tbl_AAA11111", fingerprint: "table:12345678" },
      { docxIndex: 2, kind: "image", blockId: "b_img_BBB22222", fingerprint: imgFp },
    ]);
    const parsed = parseBinderAnchorsXml(xml);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toMatchObject({ kind: "table", blockId: "b_x_AAA11111", tableId: "b_tbl_AAA11111" });
    expect(parsed[1]).toMatchObject({ kind: "image", blockId: "b_img_BBB22222", fingerprint: imgFp });

    const resolver = createAnchorResolver(parsed);
    expect(resolver.matchEntry(1, "table", "table:12345678")?.tableId).toBe("b_tbl_AAA11111");
    // 即使外部编辑导致 docxIndex 偏移，也能按 kind+fingerprint 找回原图片 ID
    expect(resolver.match(99, "image", imgFp)).toBe("b_img_BBB22222");
  });

  it("DOCX 2.0 端到端保存再重开后，段落 blockId、表格 blockId+tableId、图片 binderImageId 100% 稳定不变", async () => {
    const initialBytes = await buildMinimalRichDocxBytes();
    const parsed1 = await parseDocx(initialBytes);
    const { doc: pmDoc1 } = docxModelToPmJson(parsed1);

    const p1 = pmDoc1.content?.find((n) => n.type === "paragraph" && n.content?.[0]?.type === "text");
    const tbl1 = pmDoc1.content?.find((n) => n.type === "table");
    const imgPara1 = pmDoc1.content?.find((n) => n.type === "paragraph" && n.content?.[0]?.type === "image");
    const img1 = imgPara1?.content?.[0];

    expect(p1?.attrs?.blockId).toMatch(/^b_p_[0-9A-F]{8}$/);
    expect(tbl1?.attrs?.blockId).toMatch(/^b_x_[0-9A-F]{8}$/);
    expect(tbl1?.attrs?.tableId).toMatch(/^b_tbl_[0-9A-F]{8}$/);
    expect(img1?.attrs?.binderImageId).toMatch(/^b_img_[0-9A-F]{8}$/);

    // 写回保存
    const saved = await patchDocxFromPmJson(initialBytes, pmDoc1);

    // 重新打开解析
    const parsed2 = await parseDocx(saved.bytes);
    const { doc: pmDoc2 } = docxModelToPmJson(parsed2);

    const p2 = pmDoc2.content?.find((n) => n.type === "paragraph" && n.content?.[0]?.type === "text");
    const tbl2 = pmDoc2.content?.find((n) => n.type === "table");
    const imgPara2 = pmDoc2.content?.find((n) => n.type === "paragraph" && n.content?.[0]?.type === "image");
    const img2 = imgPara2?.content?.[0];

    expect(p2?.attrs?.blockId).toBe(p1?.attrs?.blockId);
    expect(tbl2?.attrs?.blockId).toBe(tbl1?.attrs?.blockId);
    expect(tbl2?.attrs?.tableId).toBe(tbl1?.attrs?.tableId);
    expect(img2?.attrs?.binderImageId).toBe(img1?.attrs?.binderImageId);
  });

  it("Headless 块投影与活跃编辑器 PM 投影 100% 同构（相同指纹、递归列表、Mark 与保护守卫）", () => {
    const docJson: JSONContent = {
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 1, blockId: "b_p_11111111" },
          content: [{ type: "text", text: "标题", marks: [{ type: "bold" }] }],
        },
        {
          type: "bulletList",
          attrs: { blockId: "b_x_22222222" },
          content: [
            {
              type: "listItem",
              attrs: { blockId: "b_x_33333333" },
              content: [
                {
                  type: "paragraph",
                  attrs: { blockId: "b_p_44444444" },
                  content: [{ type: "text", text: "列表项正文" }],
                },
              ],
            },
          ],
        },
        {
          type: "protectedDocxObject",
          attrs: { blockId: "b_x_55555555", docxProtected: "1", fallback: "受保护对象" },
        },
      ],
    };

    const pmDoc = parsePmDocFromJson(docJson);
    const fromActiveLogic = projectAgentEditableBlocksFromPmDoc(pmDoc);
    const fromHeadless = extractHeadlessBlockSnapshots(docJson);

    expect(fromHeadless).toEqual(fromActiveLogic);
    expect(fromHeadless.map((b) => b.blockId)).toEqual([
      "b_p_11111111",
      "b_x_22222222",
      "b_x_33333333",
      "b_p_44444444",
      "b_x_55555555",
    ]);
    // 规范指纹统一以 block-v1- 开头且与 fingerprintBlockNode 完全一致
    expect(fromHeadless[0].fingerprint).toMatch(/^block-v1-[0-9a-f]{8}$/);
    expect(fromHeadless[0].fingerprint).toBe(fingerprintBlockNode(pmDoc.child(0)));
    expect(fromHeadless[0].fingerprint).toBe(computeCanonicalBlockFingerprint(pmDoc.child(0)));
    expect(fromHeadless[0].marks).toEqual([{ type: "bold", range: [0, 2] }]);
    // 受保护对象不得获得可写能力
    expect(fromHeadless[4].capabilities).toEqual([]);
    // 文档内容哈希对属性顺序稳定
    expect(computeDocContentHash(pmDoc)).toMatch(/^doc-v1-[0-9a-f]{8}$/);
  });

  it("v2SessionStore 维护单调递增 docRevision 覆盖正文、样式表、批注与保存提交", () => {
    const relPath = "__ude_stage1_rev_test__.docx";
    clearDocxV2Session(relPath);
    expect(getDocxV2Revision(relPath)).toBe(0);

    setDocxV2BaseSession(relPath, new Uint8Array([1, 2, 3]), { type: "doc", content: [] });
    const r1 = getDocxV2Revision(relPath);
    expect(r1).toBe(1);

    updateDocxV2PmDoc(relPath, { type: "doc", content: [{ type: "paragraph" }] });
    expect(getDocxV2Revision(relPath)).toBe(r1 + 1);

    recordDocxV2StyleOverride(relPath, "Heading1", { colorHex: "#112233" });
    expect(getDocxV2Revision(relPath)).toBe(r1 + 2);

    upsertDocxV2Comment(relPath, {
      id: "c1",
      author: "tester",
      text: "批注",
      quote: "正文",
      blockId: "b_p_11111111",
      resolved: false,
      createdAt: "2026-12-01T00:00:00Z",
    });
    expect(getDocxV2Revision(relPath)).toBe(r1 + 3);

    commitDocxV2SavedBytes(relPath, new Uint8Array([4, 5, 6]));
    expect(getDocxV2Revision(relPath)).toBe(r1 + 4);

    clearDocxV2Session(relPath);
  });
});

describe("UDE Stage 2: 高精度字符级编辑引擎（Precision Span Engine）与复合事务", () => {
  it("CharIndexMap 精确映射中英文混排、多 Run 与内联原子哨兵（\\uFFFC）", () => {
    const docJson: JSONContent = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          attrs: { blockId: "b_p_SPAN0001" },
          content: [
            { type: "text", text: "合同金额：" },
            { type: "text", text: "¥12,500", marks: [{ type: "bold" }, { type: "textStyle", attrs: { color: "#CC0000" } }] },
            { type: "noteRef", attrs: { kind: "footnote", id: "fn1", label: "1" } },
            { type: "text", text: "元整。" },
          ],
        },
      ],
    };
    const state = createUniversalState(docJson);
    const loc = findBlockById(state.editorState.doc, "b_p_SPAN0001");
    expect(loc).not.toBeNull();
    const map = buildCharIndexMap(loc!.node, loc!.pos);

    expect(map.logicalText).toBe(`合同金额：¥12,500${INLINE_ATOM_SENTINEL}元整。`);
    expect(map.logicalLength).toBe(16);
    expect(map.atoms).toHaveLength(1);
    expect(map.atoms[0]).toMatchObject({
      offset: 12,
      kind: "noteRef",
      id: "footnote:fn1",
      autoRemovable: false,
    });
    expect(map.runs).toHaveLength(3);
    expect(map.runs[1]).toMatchObject({ runIndex: 1, start: 5, end: 12, text: "¥12,500" });

    // 双向映射精确互逆
    for (let i = 0; i <= map.logicalLength; i += 1) {
      const pmPos = map.logicalOffsetToPmPos(i);
      expect(map.pmPosToLogicalOffset(pmPos)).toBe(i);
    }
  });

  it("4 种确定性定位器（offset+expectedText / quote+歧义候选 / regex+捕获组 / run）全覆盖", () => {
    const docJson: JSONContent = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          attrs: { blockId: "b_p_SEL00001" },
          content: [
            { type: "text", text: "甲方支付" },
            { type: "text", text: "100万元", marks: [{ type: "bold" }] },
            { type: "text", text: "，乙方确认100万元无误。" },
          ],
        },
      ],
    };
    const state = createUniversalState(docJson);
    const loc = findBlockById(state.editorState.doc, "b_p_SEL00001")!;
    const map = buildCharIndexMap(loc.node, loc.pos);

    // 1. offset + expectedText 失配返回 didYouMean
    const badOffset = resolveSpanSelector(map, { mode: "offset", start: 0, end: 5, expectedText: "100万元" });
    expect(badOffset.ok).toBe(false);
    if (!badOffset.ok) {
      expect(badOffset.error.code).toBe("EXPECTED_TEXT_MISMATCH");
      expect(badOffset.error.didYouMean).toBe("offset [4, 9)");
    }

    // 2. quote 歧义返回全部候选；加 prefix 精确命中第 2 处
    const ambig = resolveSpanSelector(map, { mode: "quote", exact: "100万元" });
    expect(ambig.ok).toBe(false);
    if (!ambig.ok) {
      expect(ambig.error.code).toBe("QUOTE_AMBIGUOUS");
      expect(ambig.error.candidates).toHaveLength(2);
    }
    const disambig = resolveSpanSelector(map, { mode: "quote", exact: "100万元", prefix: "乙方确认" });
    expect(disambig).toEqual({ ok: true, start: 14, end: 19, matchedText: "100万元" });

    // 3. regex 捕获组精确锁定数字部分
    const rx = resolveSpanSelector(map, { mode: "regex", pattern: "(\\d+)万元", captureGroup: 1, occurrence: 2 });
    expect(rx).toEqual({ ok: true, start: 14, end: 17, matchedText: "100" });

    // 4. run 索引定位 + 越界诊断
    expect(resolveSpanSelector(map, { mode: "run", runIndex: 1 })).toEqual({
      ok: true,
      start: 4,
      end: 9,
      matchedText: "100万元",
    });
    const badRun = resolveSpanSelector(map, { mode: "run", runIndex: 9 });
    expect(badRun.ok).toBe(false);
    if (!badRun.ok) {
      expect(badRun.error.code).toBe("RUN_INDEX_OUT_OF_RANGE");
      expect(badRun.error.validRange).toBe("0..2");
    }
  });

  it("span.replace 默认继承原位置字符样式，并拦截静默删除受保护内联原子", () => {
    const docJson: JSONContent = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          attrs: { blockId: "b_p_REP00001" },
          content: [
            { type: "text", text: "总额：" },
            { type: "text", text: "500元", marks: [{ type: "bold" }, { type: "textStyle", attrs: { color: "#B91C1C" } }] },
            { type: "noteRef", attrs: { kind: "footnote", id: "fn9", label: "9" } },
            { type: "text", text: "。" },
          ],
        },
      ],
    };
    const state = createUniversalState(docJson);

    // 1. 仅替换加粗红色子串 "500" → "888"，自动继承 bold + #B91C1C
    const res1 = executeUdeTransaction(state, {
      expectedRevision: 1,
      operations: [
        {
          op: "span.replace",
          blockId: "b_p_REP00001",
          selector: { mode: "quote", exact: "500" },
          replacement: "888",
        },
      ],
    });
    expect(res1.ok).toBe(true);
    if (!res1.ok) return;
    const loc1 = findBlockById(res1.nextState.editorState.doc, "b_p_REP00001")!;
    const map1 = buildCharIndexMap(loc1.node, loc1.pos);
    expect(map1.logicalText).toBe(`总额：888元${INLINE_ATOM_SENTINEL}。`);
    expect(map1.runs[1].marks).toHaveLength(2);
    expect(map1.runs[1].marks).toEqual(expect.arrayContaining([
      { type: "bold" },
      { type: "textStyle", attrs: { color: "#B91C1C", fontFamily: null, fontSize: null, letterSpacing: null } },
    ]));

    // 2. 试图覆盖包含 noteRef 的区间 → 默认硬拦截
    const blocked = executeUdeTransaction(res1.nextState, {
      operations: [
        {
          op: "span.delete",
          blockId: "b_p_REP00001",
          selector: { mode: "offset", start: 6, end: 8 },
        },
      ],
    });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.error.code).toBe("PROTECTED_INLINE_ATOM");
      expect(blocked.error.availableValues).toContain("footnote:fn9");
    }

    // 3. 显式声明 allowAtomRemoval 后允许删除
    const allowed = executeUdeTransaction(res1.nextState, {
      operations: [
        {
          op: "span.delete",
          blockId: "b_p_REP00001",
          selector: { mode: "offset", start: 6, end: 8 },
          allowAtomRemoval: ["footnote:fn9"],
        },
      ],
    });
    expect(allowed.ok).toBe(true);
    if (allowed.ok) {
      const loc2 = findBlockById(allowed.nextState.editorState.doc, "b_p_REP00001")!;
      expect(buildCharIndexMap(loc2.node, loc2.pos).atoms).toHaveLength(0);
    }
  });

  it("span.insert（内联原子+富文本）、span.format（三态）与 span.annotate（批注不覆写底色）", () => {
    const docJson: JSONContent = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          attrs: { blockId: "b_p_FMT00001" },
          content: [{ type: "text", text: "中华人民共和国合同法" }],
        },
      ],
    };
    const state = createUniversalState(docJson);

    const res = executeUdeTransaction(state, {
      operations: [
        {
          op: "span.format",
          blockId: "b_p_FMT00001",
          selector: { mode: "quote", exact: "合同法" },
          format: {
            bold: true,
            color: "#1D4ED8",
            letterSpacing: "1px",
            highlight: "#FEF08A",
            underline: true,
            underlineStyle: "wavy",
            emphasisMark: true,
          },
        },
        {
          op: "span.insert",
          blockId: "b_p_FMT00001",
          position: { mode: "quote", exact: "中华人民共和国", edge: "after" },
          content: { kind: "noteRef", noteKind: "footnote", id: "fn_law", label: "1" },
        },
      ],
    });
    expect(res).toMatchObject({ ok: true });
    if (!res.ok) return;

    // 追加批注不破坏已有 highlight 黄色底色，随后三态清除 bold 与 highlight
    const res2 = executeUdeTransaction(res.nextState, {
      operations: [
        {
          op: "span.annotate",
          blockId: "b_p_FMT00001",
          selector: { mode: "quote", exact: "合同法" },
          action: "add_comment",
          commentId: "cmt_01",
        },
      ],
    });
    expect(res2.ok).toBe(true);
    if (!res2.ok) return;

    const loc = findBlockById(res2.nextState.editorState.doc, "b_p_FMT00001")!;
    const map = buildCharIndexMap(loc.node, loc.pos);
    expect(map.atoms).toHaveLength(1);
    const lawRun = map.runs.find((r) => r.text === "合同法")!;
    expect(lawRun.marks.some((m) => m.type === "highlight" && m.attrs?.color === "#FEF08A" && m.attrs?.commentIds === "cmt_01")).toBe(true);
    expect(lawRun.marks.some((m) => m.type === "underline" && m.attrs?.decorationStyle === "wavy")).toBe(true);
    expect(lawRun.marks.some((m) => m.type === "emphasisMark")).toBe(true);

    // 三态 null 清除 bold 与 color，同时保留 letterSpacing 与 commentIds
    const res3 = executeUdeTransaction(res2.nextState, {
      operations: [
        {
          op: "span.format",
          blockId: "b_p_FMT00001",
          selector: { mode: "quote", exact: "合同法" },
          format: { bold: null, color: null, highlight: null },
        },
      ],
    });
    expect(res3.ok).toBe(true);
    if (!res3.ok) return;
    const loc3 = findBlockById(res3.nextState.editorState.doc, "b_p_FMT00001")!;
    const lawRun3 = buildCharIndexMap(loc3.node, loc3.pos).runs.find((r) => r.text === "合同法")!;
    expect(lawRun3.marks.some((m) => m.type === "bold")).toBe(false);
    expect(lawRun3.marks.some((m) => m.type === "textStyle" && m.attrs?.letterSpacing === "1px" && m.attrs?.color === null)).toBe(true);
    expect(lawRun3.marks.some((m) => m.type === "highlight" && m.attrs?.commentIds === "cmt_01")).toBe(true);
  });

  it("同块多 Span 自右向左无偏移碰撞执行 + 重叠 Span 前置拒绝 + 拆分合并 + 乐观锁与无损回滚", () => {
    const docJson: JSONContent = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          attrs: { blockId: "b_p_BATCH001", textAlign: "justify" },
          content: [{ type: "text", text: "第一条：甲方向乙方支付100元，违约金为20元。" }],
        },
      ],
    };
    const state = createUniversalState(docJson, { docRevision: 5 });

    // 1. 陈旧版本号乐观锁拦截
    const stale = executeUdeTransaction(state, {
      expectedRevision: 4,
      operations: [{ op: "span.replace", blockId: "b_p_BATCH001", selector: { mode: "quote", exact: "100" }, replacement: "200" }],
    });
    expect(stale.ok).toBe(false);
    if (!stale.ok) {
      expect(stale.error.code).toBe("STALE_DOCUMENT");
      expect(stale.error.currentRevision).toBe(5);
    }

    // 2. 重叠 Span 冲突前置拒绝
    const overlap = executeUdeTransaction(state, {
      operations: [
        { op: "span.replace", blockId: "b_p_BATCH001", selector: { mode: "offset", start: 4, end: 10 }, replacement: "X" },
        { op: "span.replace", blockId: "b_p_BATCH001", selector: { mode: "offset", start: 8, end: 12 }, replacement: "Y" },
      ],
    });
    expect(overlap.ok).toBe(false);
    if (!overlap.ok) expect(overlap.error.code).toBe("OVERLAPPING_SPANS");

    // 3. 同块 2 处不等长替换在单事务中自右向左执行，偏移零漂移
    const multi = executeUdeTransaction(state, {
      expectedRevision: 5,
      operations: [
        { op: "span.replace", blockId: "b_p_BATCH001", selector: { mode: "quote", exact: "100元" }, replacement: "壹万元整" },
        { op: "span.replace", blockId: "b_p_BATCH001", selector: { mode: "quote", exact: "20元" }, replacement: "贰仟元整" },
      ],
    });
    expect(multi.ok).toBe(true);
    if (!multi.ok) return;
    expect(multi.nextRevision).toBe(6);
    expect(multi.nextState.editorState.doc.child(0).textContent).toBe("第一条：甲方向乙方支付壹万元整，违约金为贰仟元整。");

    // 4. dry_run 不推进版本号，且不改变原 state
    const dry = executeUdeTransaction(multi.nextState, {
      commitMode: "dry_run",
      operations: [
        {
          op: "span.split_block",
          blockId: "b_p_BATCH001",
          position: { mode: "quote", exact: "，", edge: "after" },
          newBlockId: "b_p_SPLIT002",
        },
      ],
    });
    expect(dry.ok).toBe(true);
    if (!dry.ok) return;
    expect(dry.nextRevision).toBe(6);
    expect(dry.nextState.editorState.doc.childCount).toBe(2);
    expect(dry.nextState.editorState.doc.child(1).attrs.blockId).toBe("b_p_SPLIT002");
    expect(dry.nextState.editorState.doc.child(1).attrs.textAlign).toBe("justify");

    // 5. 正式 split + merge + inverseSnapshot 精确回滚
    const splitRes = executeUdeTransaction(multi.nextState, {
      operations: [
        {
          op: "span.split_block",
          blockId: "b_p_BATCH001",
          position: { mode: "quote", exact: "，", edge: "after" },
          newBlockId: "b_p_SPLIT002",
        },
      ],
    });
    expect(splitRes.ok).toBe(true);
    if (!splitRes.ok) return;
    const merged = executeUdeTransaction(splitRes.nextState, {
      operations: [{ op: "block.merge", targetBlockId: "b_p_BATCH001", sourceBlockId: "b_p_SPLIT002" }],
    });
    expect(merged.ok).toBe(true);
    if (!merged.ok) return;
    expect(merged.nextState.editorState.doc.childCount).toBe(1);
    expect(merged.nextState.editorState.doc.child(0).textContent).toBe("第一条：甲方向乙方支付壹万元整，违约金为贰仟元整。");

    const rolledBack = rollbackUdeTransaction(multi.nextState, multi.inverseSnapshot);
    expect(rolledBack.editorState.doc.child(0).textContent).toBe("第一条：甲方向乙方支付100元，违约金为20元。");
  });

  it("Headless Runtime Adapter 直接在 v2SessionStore 上完成高精度字符级编辑并推进 docRevision", () => {
    const relPath = "__ude_stage2_headless_test__.docx";
    clearDocxV2Session(relPath);
    setDocxV2BaseSession(relPath, new Uint8Array([1, 2]), {
      type: "doc",
      content: [
        {
          type: "paragraph",
          attrs: { blockId: "b_p_HL000001" },
          content: [{ type: "text", text: "无头模式精准改字测试" }],
        },
      ],
    });

    const revBefore = getDocxV2Revision(relPath);
    const res = runUdeTransactionOnV2Session(relPath, {
      expectedRevision: revBefore,
      operations: [
        {
          op: "span.replace",
          blockId: "b_p_HL000001",
          selector: { mode: "quote", exact: "精准改字" },
          replacement: [{ text: "外科手术级编辑", format: { bold: true, color: "#059669" } }],
        },
      ],
    });
    expect(res.ok).toBe(true);
    expect(getDocxV2Revision(relPath)).toBe(revBefore + 1);
    if (res.ok) {
      expect(res.nextState.editorState.doc.child(0).textContent).toBe("无头模式外科手术级编辑测试");
    }
    clearDocxV2Session(relPath);
  });
});

describe("UDE Stage 3: 全内容模型算子化、自动格式继承与 own/effective 级联分离", () => {
  it("block.replace 自动继承段落 20+ 属性、docxIndex 与主导字符样式；resolveEffectiveBlockStyle 严格分离 own/effective", () => {
    const docJson: JSONContent = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          attrs: {
            blockId: "b_p_INH00001",
            docxIndex: "3",
            ooxmlStyleId: "BodyText",
            textAlign: "justify",
            lineHeight: "1.75",
            textIndent: "2em",
            keepNext: true,
          },
          content: [
            { type: "text", text: "旧段落内容", marks: [{ type: "bold" }, { type: "textStyle", attrs: { color: "#1E293B" } }] },
          ],
        },
      ],
    };
    const state = createUniversalState(docJson);
    const registry = new Map([
      ["Normal", { styleId: "Normal", paragraph: { marginBottom: "8pt", lineHeight: "1.5" } }],
      ["BodyText", { styleId: "BodyText", basedOn: "Normal", paragraph: { textIndent: "2em" } }],
    ]);

    const viewBefore = resolveEffectiveBlockStyle(state.editorState.doc.child(0), registry);
    expect(viewBefore.styleId).toBe("BodyText");
    expect(viewBefore.own.marginBottom).toBeUndefined();
    expect(viewBefore.inherited.marginBottom).toBe("8pt");
    expect(viewBefore.effective.marginBottom).toBe("8pt");
    expect(viewBefore.effective.lineHeight).toBe("1.75");

    const res = executeUdeTransaction(state, {
      operations: [{ op: "block.replace", blockId: "b_p_INH00001", content: "替换后的新正文" }],
    });
    expect(res).toMatchObject({ ok: true });
    if (!res.ok) return;
    const replaced = res.nextState.editorState.doc.child(0);
    expect(replaced.textContent).toBe("替换后的新正文");
    expect(replaced.attrs.ooxmlStyleId).toBe("BodyText");
    expect(replaced.attrs.docxIndex).toBe("3");
    expect(replaced.attrs.lineHeight).toBe("1.75");
    expect(replaced.attrs.keepNext).toBe(true);
    // 主导字符样式自动继承
    const firstChildMarks = replaced.firstChild?.marks.map((m) => m.type.name) ?? [];
    expect(firstChildMarks).toEqual(expect.arrayContaining(["bold", "textStyle"]));
  });

  it("block.convert 全路径块类型转换 + block.format 三态清除 + block.move 保持 blockId 稳定", () => {
    const docJson: JSONContent = {
      type: "doc",
      content: [
        { type: "paragraph", attrs: { blockId: "b_p_CVT00001", textAlign: "center", lineHeight: "2.0" }, content: [{ type: "text", text: "第一章 总则" }] },
        { type: "paragraph", attrs: { blockId: "b_p_CVT00002" }, content: [{ type: "text", text: "第二段" }] },
      ],
    };
    const state = createUniversalState(docJson);

    const res = executeUdeTransaction(state, {
      operations: [
        { op: "block.convert", blockId: "b_p_CVT00001", target: { nodeType: "heading", level: 2 } },
        { op: "block.format", blockId: "b_p_CVT00001", style: { textAlign: null, keepNext: true, ooxmlStyleId: "Heading2" } },
        { op: "block.convert", blockId: "b_p_CVT00002", target: { nodeType: "callout", variant: "warning" } },
        { op: "block.move", blockId: "b_p_CVT00002", anchorBlockId: "b_p_CVT00001", position: "before" },
      ],
    });
    expect(res).toMatchObject({ ok: true });
    if (!res.ok) return;

    const doc = res.nextState.editorState.doc;
    expect(doc.child(0).type.name).toBe("callout");
    expect(doc.child(0).attrs.blockId).toBe("b_p_CVT00002");
    expect(doc.child(0).textContent).toBe("第二段");

    expect(doc.child(1).type.name).toBe("heading");
    expect(doc.child(1).attrs.level).toBe(2);
    expect(doc.child(1).attrs.blockId).toBe("b_p_CVT00001");
    expect(doc.child(1).attrs.textAlign).toBeNull();
    expect(doc.child(1).attrs.lineHeight).toBe("2.0");
    expect(doc.child(1).attrs.keepNext).toBe(true);
    expect(doc.child(1).attrs.ooxmlStyleId).toBe("Heading2");
  });

  it("零 DOM 全量表格引擎：新建表、富文本多段写单元格、增删行列、表头重复与表格样式", () => {
    const state = createUniversalState({
      type: "doc",
      content: [{ type: "paragraph", attrs: { blockId: "b_p_TBL00001" }, content: [{ type: "text", text: "报价表" }] }],
    });

    const res = executeUdeTransaction(state, {
      operations: [
        {
          op: "block.insert",
          position: "after",
          anchorBlockId: "b_p_TBL00001",
          spec: {
            nodeType: "table",
            tableId: "b_tbl_QUOTE001",
            hasHeaderRow: true,
            rows: [
              ["项目", "金额"],
              ["研发服务", "100,000"],
            ],
          },
        },
        {
          op: "table.set_cell",
          tableId: "b_tbl_QUOTE001",
          row: 1,
          col: 1,
          content: [
            [{ text: "¥120,000", format: { bold: true, color: "#B91C1C" } }],
            "（含税 6%）",
          ],
          cellStyle: { backgroundColor: "#FEF3C7", ooxmlVAlign: "center" },
          paragraphStyle: { textAlign: "right" },
        },
        {
          op: "table.insert_row",
          tableId: "b_tbl_QUOTE001",
          at: 2,
          cells: ["合计", "¥120,000"],
        },
        {
          op: "table.insert_column",
          tableId: "b_tbl_QUOTE001",
          at: 2,
          cells: ["备注", "首期款", "最终确认"],
        },
        {
          op: "table.format",
          tableId: "b_tbl_QUOTE001",
          format: { borderStyle: "grid", ooxmlTblStyleId: "TableGrid" },
        },
      ],
    });
    expect(res).toMatchObject({ ok: true });
    if (!res.ok) return;

    const tbl = res.nextState.editorState.doc.child(1);
    expect(tbl.type.name).toBe("table");
    expect(tbl.attrs.tableId).toBe("b_tbl_QUOTE001");
    expect(tbl.attrs.ooxmlTblStyleId).toBe("TableGrid");
    expect(tbl.childCount).toBe(3); // 3 rows
    expect(tbl.child(0).childCount).toBe(3); // 3 cols
    const richCell = tbl.child(1).child(1);
    expect(richCell.attrs.backgroundColor).toBe("#FEF3C7");
    expect(richCell.attrs.ooxmlVAlign).toBe("center");
    expect(richCell.childCount).toBe(2); // 2 paragraphs inside cell
    expect(richCell.child(0).attrs.textAlign).toBe("right");
    expect(richCell.child(0).textContent).toBe("¥120,000");
    expect(richCell.child(1).textContent).toBe("（含税 6%）");
  });

  it("富对象（columnChart/image/tocBlock/mathBlock）与受保护对象安全槽位编辑 + 混合批次失败零写入", () => {
    const state = createUniversalState({
      type: "doc",
      content: [
        { type: "paragraph", attrs: { blockId: "b_p_OBJ00001" }, content: [{ type: "text", text: "季度营收报告" }] },
        {
          type: "protectedDocxObject",
          attrs: { blockId: "b_x_TBX00001", docxProtected: "1", docxProtectedKind: "textbox" },
          content: [{ type: "protectedDocxLine", attrs: { slot: "line_0" }, content: [{ type: "text", text: "旧文本框" }] }],
        },
        {
          type: "protectedDocxObject",
          attrs: { blockId: "b_x_SMT00001", docxProtected: "1", docxProtectedKind: "SmartArt" },
        },
      ],
    });

    // 混合事务：Stage 2 字符替换 + 插入图表/图片/目录 + 更新对象属性 + 编辑文本框槽位
    const res = executeUdeTransaction(state, {
      operations: [
        { op: "span.replace", blockId: "b_p_OBJ00001", selector: { mode: "quote", exact: "季度" }, replacement: "2026年度" },
        {
          op: "block.insert",
          position: "after",
          anchorBlockId: "b_p_OBJ00001",
          spec: {
            nodeType: "columnChart",
            blockId: "b_x_CHT00001",
            title: "季度营收",
            categories: ["Q1", "Q2"],
            series: [{ name: "营收", values: [100, 180] }],
          },
        },
        {
          op: "block.insert",
          position: "append",
          spec: {
            nodeType: "imageBlock",
            binderImageId: "b_img_HERO0001",
            src: "data:image/png;base64,AAAA",
            width: "320",
          },
        },
        {
          op: "object.update",
          targetId: "b_x_CHT00001",
          attrs: { title: "2026 营收趋势", chartType: "line" },
        },
        {
          op: "object.update",
          targetId: "b_img_HERO0001",
          attrs: { ooxmlWrap: "square-right", layoutOffsetX: 24 },
        },
        {
          op: "protected.edit_slot",
          blockId: "b_x_TBX00001",
          lines: ["更新后的文本框第一行", "第二行"],
        },
      ],
    });
    expect(res).toMatchObject({ ok: true });
    if (!res.ok) return;
    expect(res.nextState.editorState.doc.child(0).textContent).toBe("2026年度营收报告");
    expect(res.nextState.editorState.doc.child(1).attrs.title).toBe("2026 营收趋势");
    expect(res.nextState.editorState.doc.child(1).attrs.chartType).toBe("line");
    const tbx = findBlockById(res.nextState.editorState.doc, "b_x_TBX00001")!;
    expect(tbx.node.textContent).toBe("更新后的文本框第一行第二行");

    // 混合事务后半段失败（试图编辑只读 SmartArt）→ 整批次原子回滚，零部分写入
    const failedBatch = executeUdeTransaction(res.nextState, {
      operations: [
        { op: "span.replace", blockId: "b_p_OBJ00001", selector: { mode: "quote", exact: "2026年度" }, replacement: "不应生效" },
        { op: "protected.edit_slot", blockId: "b_x_SMT00001", lines: ["非法写入"] },
      ],
    });
    expect(failedBatch.ok).toBe(false);
    if (!failedBatch.ok) expect(failedBatch.error.code).toBe("PROTECTED_BLOCK");
    expect(res.nextState.editorState.doc.child(0).textContent).toBe("2026年度营收报告");
  });
});

describe("UDE Stage 4: 8 大非内容模块（D1–D8）一等基础能力与跨正文原子联动事务", () => {
  it("D1 分节竖排边框行号 + D2 Mini-PM 页眉字符级编辑 + D3 样式主题 + D4 多级编号", () => {
    const state = createUniversalState({
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 1, blockId: "b_p_D1_H1" }, content: [{ type: "text", text: "古籍竖排章节" }] },
        { type: "paragraph", attrs: { blockId: "b_p_D1_P1" }, content: [{ type: "text", text: "正文第一段" }] },
      ],
    });

    const res = executeUdeTransaction(state, {
      operations: [
        {
          op: "section.update",
          sectionIndex: 0,
          patch: {
            textDirection: "tbRl",
            columns: 2,
            lineNumbers: { countBy: 5, start: 1, restart: "newPage" },
            pageBorders: { style: "double", color: "#1E293B" },
          },
        },
        {
          op: "section.insert",
          atIndex: 1,
          spec: { orientation: "landscape", textDirection: "lrTb" },
          afterBlockId: "b_p_D1_P1",
        },
        {
          op: "headerFooter.set",
          kind: "header",
          sectionIndex: 0,
          slot: "default",
          paragraphs: ["机密文件 · 第一版"],
          borderRule: "bottom",
        },
        // 直接在页眉 Mini-PM 文档内执行高精度字符级替换与格式化！
        {
          op: "headerFooter.mutate",
          kind: "header",
          sectionIndex: 0,
          slot: "default",
          operations: [
            {
              op: "span.replace",
              blockId: "header_0_default_p_0",
              selector: { mode: "quote", exact: "第一版" },
              replacement: [{ text: "2026 终稿", format: { bold: true, color: "#B91C1C" } }],
            },
          ],
        },
        {
          op: "style.upsert",
          styleId: "Heading1",
          definition: { name: "标题 1", kind: "paragraph", run: { fontFamily: "黑体", fontSizePt: 16 } },
        },
        {
          op: "theme.update",
          patch: { majorFont: "思源黑体", colorScheme: { accent1: "#1D4ED8" } },
        },
        {
          op: "numbering.upsert",
          numId: "num_legal_1",
          definition: {
            name: "合同法条编号",
            levels: [
              { ilvl: 0, format: "chineseCounting", text: "第%1条", start: 1, linkedStyleId: "Heading1" },
              { ilvl: 1, format: "decimal", text: "%1.%2", start: 1 },
            ],
          },
        },
      ],
    });
    expect(res).toMatchObject({ ok: true });
    if (!res.ok) return;

    const side = res.nextState.sideState;
    expect(side.sections).toHaveLength(2);
    expect(side.sections[0].textDirection).toBe("tbRl");
    expect(side.sections[0].columns).toBe(2);
    expect(side.sections[1].orientation).toBe("landscape");
    expect(findBlockById(res.nextState.editorState.doc, "b_p_D1_P1")!.node.attrs.layoutSectionEnd).toBe("section-0");

    const hdr = side.headersFooters[headerFooterUri("header", 0, "default")];
    expect(hdr.borderRule).toBe("bottom");
    const hdrPara = hdr.doc.content?.[0];
    expect(hdrPara?.content?.map((c) => c.text).join("")).toBe("机密文件 · 2026 终稿");
    expect(side.styles.Heading1.run?.fontFamily).toBe("黑体");
    expect(side.theme.colorScheme.accent1).toBe("#1D4ED8");
    expect(side.numbering.num_legal_1.levels[0].text).toBe("第%1条");
  });

  it("D5 脚注正文联动插删与 Mini-PM 字符级编辑 + D6 批注正文联动插删与修订裁决", () => {
    const state = createUniversalState(
      {
        type: "doc",
        content: [
          {
            type: "paragraph",
            attrs: { blockId: "b_p_D5_P1" },
            content: [{ type: "text", text: "依据民法典第五百七十七条承担违约责任。" }],
          },
        ],
      },
      {
        sideState: {
          review: {
            comments: {},
            revisions: {
              rev_1: { id: "rev_1", kind: "ins", author: "法务", blockId: "b_p_D5_P1", text: "违约责任", status: "pending" },
            },
          },
        },
      },
    );

    const res = executeUdeTransaction(state, {
      operations: [
        // 插入脚注：自动同步在正文指定位置插入 noteRef 原子
        {
          op: "note.insert",
          kind: "footnote",
          noteId: "fn_civil",
          text: "参见《中华人民共和国民法典》第577条原文。",
          anchorBlockId: "b_p_D5_P1",
          position: { mode: "quote", exact: "第五百七十七条", edge: "after" },
        },
        // 直接在脚注 Mini-PM 文档中执行高精度字符替换
        {
          op: "note.mutate",
          kind: "footnote",
          noteId: "fn_civil",
          operations: [
            {
              op: "span.replace",
              blockId: "footnote_fn_civil_p_0",
              selector: { mode: "quote", exact: "第577条" },
              replacement: "第 577 条（2021 施行）",
            },
          ],
        },
        // 创建批注：自动同步在正文精确跨度上挂 commentIds
        {
          op: "comment.create",
          commentId: "cmt_law",
          author: "合规顾问",
          text: "建议补充违约金比例上限",
          anchorBlockId: "b_p_D5_P1",
          selector: { mode: "quote", exact: "违约责任" },
        },
        { op: "comment.reply", commentId: "cmt_law", author: "经办人", text: "已核实，按 20% 上限" },
        { op: "comment.resolve", commentId: "cmt_law", resolved: true },
        { op: "bookmark.upsert", name: "bm_liability", blockId: "b_p_D5_P1", startOffset: 0, endOffset: 5 },
        { op: "revision.decide", revisionId: "rev_1", decision: "accept" },
      ],
    });
    expect(res).toMatchObject({ ok: true });
    if (!res.ok) return;

    const loc = findBlockById(res.nextState.editorState.doc, "b_p_D5_P1")!;
    const map = buildCharIndexMap(loc.node, loc.pos);
    expect(map.atoms.some((a) => a.kind === "noteRef" && a.id === "footnote:fn_civil")).toBe(true);
    expect(map.runs.some((r) => r.text === "违约责任" && r.marks.some((m) => m.type === "highlight" && m.attrs?.commentIds === "cmt_law"))).toBe(true);
    expect(res.nextState.sideState.notes.footnotes.fn_civil.doc.content?.[0]?.content?.[0]?.text).toContain("第 577 条（2021 施行）");
    expect(res.nextState.sideState.review.comments.cmt_law.resolved).toBe(true);
    expect(res.nextState.sideState.review.comments.cmt_law.replies).toHaveLength(1);
    expect(res.nextState.sideState.review.revisions.rev_1.status).toBe("accepted");

    // 删除脚注与批注 → 自动双向清理正文 noteRef 与 commentIds
    const cleaned = executeUdeTransaction(res.nextState, {
      operations: [
        { op: "note.delete", kind: "footnote", noteId: "fn_civil" },
        { op: "comment.delete", commentId: "cmt_law" },
      ],
    });
    expect(cleaned.ok).toBe(true);
    if (!cleaned.ok) return;
    const locClean = findBlockById(cleaned.nextState.editorState.doc, "b_p_D5_P1")!;
    const mapClean = buildCharIndexMap(locClean.node, locClean.pos);
    expect(mapClean.atoms).toHaveLength(0);
    expect(mapClean.runs.every((r) => !r.marks.some((m) => m.type === "highlight"))).toBe(true);
  });

  it("D7 水印/目录刷新 + D8 元数据/媒体 GC + 跨正文与 8 大非内容域单事务整体原子回滚", () => {
    const state = createUniversalState({
      type: "doc",
      content: [
        { type: "tocBlock", attrs: { blockId: "b_x_TOC00001", title: "目录", maxLevel: 2 } },
        { type: "heading", attrs: { level: 1, blockId: "b_p_H1_0001" }, content: [{ type: "text", text: "一、项目概述" }] },
        { type: "heading", attrs: { level: 2, blockId: "b_p_H2_0001" }, content: [{ type: "text", text: "1.1 核心目标" }] },
        { type: "heading", attrs: { level: 3, blockId: "b_p_H3_0001" }, content: [{ type: "text", text: "三级不入目录" }] },
        {
          type: "paragraph",
          attrs: { blockId: "b_p_IMG_001" },
          content: [{ type: "image", attrs: { src: "data:image/png;base64,LIVE", binderImageId: "b_img_LIVE0001" } }],
        },
      ],
    });

    const res = executeUdeTransaction(state, {
      operations: [
        { op: "span.replace", blockId: "b_p_H1_0001", selector: { mode: "quote", exact: "项目概述" }, replacement: "总体方案" },
        { op: "toc.refresh", blockId: "b_x_TOC00001", maxLevel: 2 },
        { op: "watermark.set", sectionIndex: 0, spec: { text: "内部评审稿", opacity: 0.15, diagonal: true } },
        { op: "meta.update", core: { title: "总体方案 V2", author: "Binder" }, custom: { dept: "架构组" } },
        { op: "asset.register", asset: { assetId: "b_img_LIVE0001", mimeType: "image/png", byteLength: 1024 } },
        { op: "asset.register", asset: { assetId: "b_img_ORPHAN01", mimeType: "image/png", byteLength: 2048 } },
        { op: "asset.gc" },
      ],
    });
    expect(res).toMatchObject({ ok: true });
    if (!res.ok) return;

    const toc = findBlockById(res.nextState.editorState.doc, "b_x_TOC00001")!;
    expect(JSON.parse(String(toc.node.attrs.entriesJson))).toEqual([
      { level: 1, text: "一、总体方案", targetBlockId: "b_p_H1_0001" },
      { level: 2, text: "1.1 核心目标", targetBlockId: "b_p_H2_0001" },
    ]);
    expect(res.nextState.sideState.watermarks[0].text).toBe("内部评审稿");
    expect(res.nextState.sideState.meta.title).toBe("总体方案 V2");
    expect(res.nextState.sideState.meta.custom.dept).toBe("架构组");
    expect(Object.keys(res.nextState.sideState.assets)).toEqual(["b_img_LIVE0001"]);

    // 一次原子回滚：正文 + 水印 + 元数据 + 资产全部精确恢复到事务前！
    const rolled = rollbackUdeTransaction(res.nextState, res.inverseSnapshot);
    expect(findBlockById(rolled.editorState.doc, "b_p_H1_0001")!.node.textContent).toBe("一、项目概述");
    expect(rolled.sideState.watermarks[0]).toBeUndefined();
    expect(rolled.sideState.meta.title).toBeUndefined();
    expect(Object.keys(rolled.sideState.assets)).toHaveLength(0);
  });
});

describe("UDE Stage 5: 结构化 AST 查询、主样式差量观测、分页几何反馈桥与 DOCX 2.0 15 规则 Linter", () => {
  it("AST 查询引擎支持标题子树 queryBlocks、跨正文与页眉/脚注 querySpans、语义列 queryTableCells", () => {
    const state = createUniversalState({
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 1, blockId: "b_p_Q_H1" }, content: [{ type: "text", text: "第一章 商务条款" }] },
        { type: "paragraph", attrs: { blockId: "b_p_Q_P1" }, content: [{ type: "text", text: "总预算 500 万元，分两期支付。" }] },
        {
          type: "table",
          attrs: { blockId: "b_x_Q_T1", tableId: "b_tbl_Q_T1" },
          content: [
            {
              type: "tableRow",
              content: [
                { type: "tableHeader", attrs: { blockId: "b_x_c00" }, content: [{ type: "paragraph", attrs: { blockId: "b_p_c00" }, content: [{ type: "text", text: "阶段" }] }] },
                { type: "tableHeader", attrs: { blockId: "b_x_c01" }, content: [{ type: "paragraph", attrs: { blockId: "b_p_c01" }, content: [{ type: "text", text: "金额" }] }] },
              ],
            },
            {
              type: "tableRow",
              content: [
                { type: "tableCell", attrs: { blockId: "b_x_c10" }, content: [{ type: "paragraph", attrs: { blockId: "b_p_c10" }, content: [{ type: "text", text: "一期" }] }] },
                { type: "tableCell", attrs: { blockId: "b_x_c11" }, content: [{ type: "paragraph", attrs: { blockId: "b_p_c11" }, content: [{ type: "text", text: "300 万元" }] }] },
              ],
            },
          ],
        },
        { type: "heading", attrs: { level: 1, blockId: "b_p_Q_H2" }, content: [{ type: "text", text: "第二章 验收标准" }] },
        { type: "paragraph", attrs: { blockId: "b_p_Q_P2" }, content: [{ type: "text", text: "交付后 10 日内验收。" }] },
      ],
    });

    const enriched = executeUdeTransaction(state, {
      operations: [
        { op: "headerFooter.set", kind: "header", sectionIndex: 0, slot: "default", paragraphs: ["商务条款 · 500 万元合同"] },
        { op: "note.insert", kind: "footnote", noteId: "fn_amt", text: "500 万元含增值税。" },
      ],
    });
    expect(enriched.ok).toBe(true);
    if (!enriched.ok) return;

    // 1. 大纲与标题子树查询
    expect(buildDocumentOutline(enriched.nextState).map((h) => h.blockId)).toEqual(["b_p_Q_H1", "b_p_Q_H2"]);
    const ch1Blocks = queryBlocks(enriched.nextState, { underHeadingBlockId: "b_p_Q_H1", nodeTypes: ["paragraph"] });
    expect(ch1Blocks.map((b) => b.blockId)).toContain("b_p_Q_P1");
    expect(ch1Blocks.map((b) => b.blockId)).not.toContain("b_p_Q_P2");

    // 2. 跨正文 + 页眉 + 脚注检索 "500 万元"
    const spans = querySpans(enriched.nextState, {
      quote: "500 万元",
      includeSideDomains: ["headersFooters", "footnotes"],
    });
    expect(spans.map((s) => s.domainUri)).toEqual(["body", "header:0:default", "footnote:fn_amt"]);

    // 3. 表格按表头语义列 "金额" 检索
    const amountCells = queryTableCells(enriched.nextState, { tableId: "b_tbl_Q_T1", columnHeaderText: "金额", rowRange: [1, 1] });
    expect(amountCells).toHaveLength(1);
    expect(amountCells[0]).toMatchObject({ row: 1, col: 1, text: "300 万元" });
  });

  it("主样式差量观测器压缩冗余 Run + Layout Geometry Bridge 检出孤立标题与跨页断表", () => {
    const state = createUniversalState({
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 1, blockId: "b_p_PROJ_H1" }, content: [{ type: "text", text: "结论" }] },
        {
          type: "paragraph",
          attrs: { blockId: "b_p_PROJ_P1" },
          content: [
            { type: "text", text: "这是一段绝大多数都是普通样式的正文，仅有" },
            { type: "text", text: "关键结论", marks: [{ type: "bold" }] },
            { type: "text", text: "四个字加粗展示。" },
          ],
        },
        {
          type: "table",
          attrs: { blockId: "b_x_PROJ_T1", tableId: "b_tbl_PROJ_T1" },
          content: [
            {
              type: "tableRow",
              content: [
                { type: "tableCell", attrs: { blockId: "b_x_pc0" }, content: [{ type: "paragraph", attrs: { blockId: "b_p_pc0" }, content: [{ type: "text", text: "数据" }] }] },
              ],
            },
          ],
        },
      ],
    });

    const layoutMetrics = {
      totalPages: 3,
      prevTotalPages: 2,
      blockMetrics: {
        b_p_PROJ_H1: { page: 1, heightPx: 32 },
        b_p_PROJ_P1: { page: 2, heightPx: 80 },
        b_x_PROJ_T1: { page: 2, heightPx: 420, splitAcrossPages: true },
      },
    };

    const overview = projectDocumentOverview(state, layoutMetrics);
    expect(overview.layoutFeedback?.pageDelta).toBe(1);
    expect(overview.layoutFeedback?.orphanHeadings).toEqual([
      { blockId: "b_p_PROJ_H1", text: "结论", headingPage: 1, nextBlockPage: 2 },
    ]);
    expect(overview.layoutFeedback?.splitTables).toEqual([{ blockId: "b_x_PROJ_T1", page: 2 }]);

    const projected = projectBlocksWithDeltaStyle(state, { blockIds: ["b_p_PROJ_P1"], layoutMetrics });
    expect(projected).toHaveLength(1);
    expect(projected[0].page).toBe(2);
    expect(projected[0].dominantMarks).toEqual([]);
    // deltaRuns 仅包含与主导样式不同的 "关键结论" 1 个片段！
    expect(projected[0].deltaRuns).toHaveLength(1);
    expect(projected[0].deltaRuns[0].text).toBe("关键结论");
  });

  it("DOCX 2.0 内置 15 规则 Linter 精准检出结构/语义/非内容域/分页几何问题，且修复后清零", () => {
    const state = createUniversalState(
      {
        type: "doc",
        content: [
          { type: "tocBlock", attrs: { blockId: "b_x_LINT_TOC", maxLevel: 3, entriesJson: "[]" } },
          { type: "heading", attrs: { level: 1, blockId: "b_p_LINT_H1" }, content: [{ type: "text", text: "一级标题" }] },
          { type: "heading", attrs: { level: 3, blockId: "b_p_LINT_H3" }, content: [{ type: "text", text: "跳级标题" }] },
          { type: "paragraph", attrs: { blockId: "b_p_LINT_E1" } },
          { type: "paragraph", attrs: { blockId: "b_p_LINT_E2" } },
          {
            type: "paragraph",
            attrs: { blockId: "b_p_LINT_P1" },
            content: [
              { type: "text", text: "悬空脚注" },
              { type: "noteRef", attrs: { kind: "footnote", id: "fn_missing", label: "1" } },
            ],
          },
        ],
      },
      {
        sideState: {
          notes: {
            footnotes: {
              fn_orphan: { id: "fn_orphan", kind: "footnote", doc: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "孤儿脚注" }] }] } },
            },
            endnotes: {},
            footnoteConfig: { numberFormat: "decimal", position: "pageBottom", restartRule: "continuous", startNumber: 1 },
            endnoteConfig: { numberFormat: "lowerRoman", position: "docEnd", restartRule: "continuous", startNumber: 1 },
            bookmarks: {},
          },
        },
      },
    );

    const feedback = projectLayoutGeometryFeedback(state, {
      totalPages: 2,
      blockMetrics: {
        b_p_LINT_H1: { page: 1, heightPx: 30 },
        b_p_LINT_H3: { page: 2, heightPx: 28 },
      },
    });
    const report = lintDocxUniversalState(state, feedback);
    const ruleIds = new Set(report.issues.map((i) => i.ruleId));

    expect(report.ok).toBe(false);
    expect(ruleIds.has("HEADING_LEVEL_SKIP")).toBe(true);
    expect(ruleIds.has("EXCESSIVE_EMPTY_PARAGRAPHS")).toBe(true);
    expect(ruleIds.has("DANGLING_NOTE_REF")).toBe(true);
    expect(ruleIds.has("ORPHAN_NOTE_BODY")).toBe(true);
    expect(ruleIds.has("STALE_TOC_SNAPSHOT")).toBe(true);
    expect(ruleIds.has("LAYOUT_GEOMETRY_WARNING")).toBe(true);

    // 通过 UDE 单次复合事务一键修复全部问题 → Linter 复检转绿
    const fixed = executeUdeTransaction(state, {
      operations: [
        { op: "block.convert", blockId: "b_p_LINT_H3", target: { nodeType: "heading", level: 2 } },
        { op: "block.delete", blockId: "b_p_LINT_E2" },
        { op: "note.insert", kind: "footnote", noteId: "fn_missing", text: "补齐缺失脚注体" },
        { op: "note.delete", kind: "footnote", noteId: "fn_orphan" },
        { op: "toc.refresh", blockId: "b_x_LINT_TOC", maxLevel: 3 },
      ],
    });
    expect(fixed.ok).toBe(true);
    if (!fixed.ok) return;
    const cleanReport = lintDocxUniversalState(fixed.nextState);
    expect(cleanReport.ok).toBe(true);
    expect(cleanReport.counts.error).toBe(0);
    expect(cleanReport.counts.warning).toBe(0);
    expect(cleanReport.score).toBe(100);
  });
});

describe("UDE 端到端真实 OOXML .docx 往返自验证", () => {
  it("从真实 .docx 二进制解析 → UDE 复合事务（字符替换+表格富文本+批注+样式表）→ patchDocxFromPmJson 落盘 → 重开 100% 保真", async () => {
    const relPath = "__ude_e2e_ooxml_roundtrip__.docx";
    clearDocxV2Session(relPath);

    const initialBytes = await buildMinimalRichDocxBytes();
    const parsed1 = await parseDocx(initialBytes);
    const { doc: pmDoc1 } = docxModelToPmJson(parsed1);
    setDocxV2BaseSession(relPath, initialBytes, pmDoc1);

    const p1 = pmDoc1.content?.find((n) => n.type === "paragraph" && n.content?.[0]?.type === "text");
    const tbl1 = pmDoc1.content?.find((n) => n.type === "table");
    const imgPara1 = pmDoc1.content?.find((n) => n.type === "paragraph" && n.content?.[0]?.type === "image");
    const p1Id = String(p1?.attrs?.blockId);
    const tbl1Id = String(tbl1?.attrs?.tableId);
    const img1Id = String(imgPara1?.content?.[0]?.attrs?.binderImageId);

    // 通过 Headless Adapter 执行复合事务：字符替换 + 表格富文本写单元格 + 批注创建 + 样式覆写
    const res = runUdeTransactionOnV2Session(relPath, {
      operations: [
        {
          op: "span.replace",
          blockId: p1Id,
          selector: { mode: "quote", exact: "正文" },
          replacement: [{ text: "精修正文", format: { bold: true, color: "#1D4ED8" } }],
        },
        {
          op: "table.set_cell",
          tableId: tbl1Id,
          row: 0,
          col: 1,
          content: [{ text: "更新表头B", format: { bold: true } }],
          cellStyle: { backgroundColor: "#E0F2FE" },
        },
        {
          op: "comment.create",
          commentId: "cmt_e2e_1",
          author: "审阅人",
          text: "确认已精修",
          anchorBlockId: p1Id,
          selector: { mode: "quote", exact: "精修正文" },
        },
        {
          op: "style.upsert",
          styleId: "Normal",
          definition: { name: "Normal", kind: "paragraph", run: { fontFamily: "微软雅黑", fontSizePt: 11 } },
        },
      ],
    });
    expect(res).toMatchObject({ ok: true });
    if (!res.ok) return;

    // 经 v2SessionStore 写回真实 OOXML .docx 压缩包
    const sess = getDocxV2Session(relPath)!;
    const patchOpts = peekDocxV2PatchOptions(relPath);
    expect(patchOpts?.comments).toHaveLength(1);
    expect(patchOpts?.styleOverrides?.Normal?.fontFamily).toBe("微软雅黑");

    const saved = await patchDocxFromPmJson(sess.baseBytes, sess.pmDoc!, patchOpts);

    // 重新解析落盘后的 .docx，验证内容、持久 ID（段落/表格/图片）与批注 100% 往返无损
    const parsed2 = await parseDocx(saved.bytes);
    const { doc: pmDoc2 } = docxModelToPmJson(parsed2);

    const p2 = pmDoc2.content?.find((n) => n.attrs?.blockId === p1Id);
    const tbl2 = pmDoc2.content?.find((n) => n.attrs?.tableId === tbl1Id);
    const imgPara2 = pmDoc2.content?.find((n) => n.type === "paragraph" && n.content?.[0]?.type === "image");

    expect(p2).toBeDefined();
    expect(p2?.content?.map((c) => c.text).join("")).toBe("第一段精修正文");
    expect(tbl2).toBeDefined();
    expect(tbl2?.content?.[0]?.content?.[1]?.content?.[0]?.content?.[0]?.text).toBe("更新表头B");
    expect(imgPara2?.content?.[0]?.attrs?.binderImageId).toBe(img1Id);
    expect(parsed2.comments?.some((c) => c.text.includes("确认已精修"))).toBe(true);

    clearDocxV2Session(relPath);
  });
});

describe("编辑器端 UDE 接入（edUdeBridge + edHeadlessPm 精确回滚与无头表格）", () => {
  it("edUdeBridge 统一驱动无头会话事务、AST 查询与 15 规则 Linter", () => {
    const relPath = "__ed_ude_bridge_test__.docx";
    clearDocxV2Session(relPath);
    setDocxV2BaseSession(relPath, new Uint8Array([1, 2]), {
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 1, blockId: "b_p_BR_H1" }, content: [{ type: "text", text: "引言" }] },
        { type: "paragraph", attrs: { blockId: "b_p_BR_P1" }, content: [{ type: "text", text: "初稿内容。" }] },
      ],
    });

    expect(getEditorUdeState(relPath)?.docRevision).toBe(1);
    const res = executeEditorUdeTransaction(relPath, {
      operations: [
        { op: "span.replace", blockId: "b_p_BR_P1", selector: { mode: "quote", exact: "初稿" }, replacement: "定稿" },
      ],
    });
    expect(res.ok).toBe(true);
    const hits = queryEditorDocxBlocks(relPath, { underHeadingBlockId: "b_p_BR_H1", nodeTypes: ["paragraph"] });
    expect(hits).toHaveLength(1);
    expect(hits[0].text).toBe("定稿内容。");
    expect(lintEditorDocx(relPath)?.ok).toBe(true);
    clearDocxV2Session(relPath);
  });

  it("edHeadlessPm delete_node 逆向回滚精确还原原位，且 applyHeadlessTableOps 零 DOM 正常执行", () => {
    const doc: JSONContent = {
      type: "doc",
      content: [
        { type: "paragraph", attrs: { blockId: "b_p_01" }, content: [{ type: "text", text: "第一段" }] },
        { type: "paragraph", attrs: { blockId: "b_p_02" }, content: [{ type: "text", text: "第二段" }] },
        { type: "paragraph", attrs: { blockId: "b_p_03" }, content: [{ type: "text", text: "第三段" }] },
      ],
    };
    const payload = {
      payloadVersion: 1 as const,
      base: { sessionVersion: 1, contentHash: "hash_1" },
      operations: [
        {
          op: "delete_node" as const,
          blockId: "b_p_02",
          fingerprint: "fp",
          expectedNodeType: "paragraph",
          beforeNode: doc.content![1] as Record<string, unknown>,
          afterNode: null,
        },
      ],
    };
    const fwd = applyHeadlessBlockOps(doc, payload, "forward");
    expect(fwd.ok).toBe(true);
    if (!fwd.ok) return;
    expect(fwd.nextDoc.content?.map((n) => n.attrs?.blockId)).toEqual(["b_p_01", "b_p_03"]);

    const rev = applyHeadlessBlockOps(fwd.nextDoc, payload, "reverse");
    expect(rev.ok).toBe(true);
    if (!rev.ok) return;
    // 精确插回原位（索引 1），不再错误追加到末尾！
    expect(rev.nextDoc.content?.map((n) => n.attrs?.blockId)).toEqual(["b_p_01", "b_p_02", "b_p_03"]);

    // 验证 applyHeadlessTableOps 可直接在无头 PM JSON 上跑通 table_ops 规划器
    const tblDoc: JSONContent = {
      type: "doc",
      content: [
        {
          type: "table",
          attrs: { blockId: "b_x_t1", tableId: "b_tbl_t1" },
          content: [
            {
              type: "tableRow",
              content: [
                { type: "tableCell", attrs: { blockId: "b_x_c0" }, content: [{ type: "paragraph", attrs: { blockId: "b_p_c0" }, content: [{ type: "text", text: "原值" }] }] },
              ],
            },
          ],
        },
      ],
    };
    // 传入不匹配指纹时应走真实 TableOps 校验而非报错崩溃
    const badFp = applyHeadlessTableOps(tblDoc, {
      tableId: "b_tbl_t1",
      fingerprint: "stale_fp",
      operations: [{ op: "insert_row", at: 1 }],
    });
    expect(badFp).toEqual({ ok: false, reason: "table_fingerprint_mismatch" });
  });
});

describe("Agent 跨进程协议桥（SYS-DOC-BRIDGE: ude_inspect & ude_stage）", () => {
  it("executeUiBridgeRequest 完整处理 ude_inspect 与 ude_stage（含编辑后 Linter 与错误诊断，零副作用）", async () => {
    const relPath = "__sys_doc_bridge_test__.docx";
    clearDocxV2Session(relPath);
    setDocxV2BaseSession(relPath, new Uint8Array([1, 2]), {
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 1, blockId: "b_p_BRIDGE_H1" }, content: [{ type: "text", text: "服务协议" }] },
        { type: "paragraph", attrs: { blockId: "b_p_BRIDGE_P1" }, content: [{ type: "text", text: "服务费为人民币 100 万元。" }] },
      ],
    });

    // 1. ude_inspect (overview)
    const inspResp = await executeUiBridgeRequest({
      callId: "call_1",
      turnId: "turn_1",
      op: "ude_inspect",
      args: { relPath, mode: "overview" },
      timeoutMs: 5000,
      issuedAt: Date.now(),
    });
    expect(inspResp.ok).toBe(true);
    const overview = inspResp.payload as { docRevision: number; outline: Array<{ blockId: string }> };
    expect(overview.docRevision).toBe(1);
    expect(overview.outline[0].blockId).toBe("b_p_BRIDGE_H1");

    // 2. ude_stage (复合字符替换 + 批注暂存，零写入 v2SessionStore)
    const stageResp = await executeUiBridgeRequest({
      callId: "call_2",
      turnId: "turn_1",
      op: "ude_stage",
      args: {
        relPath,
        expectedRevision: 1,
        operations: [
          { op: "span.replace", blockId: "b_p_BRIDGE_P1", selector: { mode: "quote", exact: "100 万元" }, replacement: "150 万元" },
          { op: "comment.create", commentId: "cmt_b1", author: "AI", text: "已按最新报价更新", anchorBlockId: "b_p_BRIDGE_P1", selector: { mode: "quote", exact: "150 万元" } },
        ],
      },
      timeoutMs: 5000,
      issuedAt: Date.now(),
    });
    expect(stageResp.ok).toBe(true);
    const staged = stageResp.payload as {
      commitMode: string;
      affectedBlockIds: string[];
      affectedDomains: string[];
      lint: { ok: boolean; score: number };
    };
    expect(staged.commitMode).toBe("stage");
    expect(staged.affectedBlockIds).toContain("b_p_BRIDGE_P1");
    expect(staged.affectedDomains).toContain("comment:cmt_b1");
    expect(staged.lint.ok).toBe(true);

    // stage 模式绝不修改内存会话真实状态（docRevision 仍为 1，正文仍为 100 万元）
    expect(getDocxV2Revision(relPath)).toBe(1);
    expect(getEditorUdeState(relPath)!.editorState.doc.child(1).textContent).toBe("服务费为人民币 100 万元。");

    // 3. 乐观锁冲突返回结构化 diagnostic
    const staleResp = await executeUiBridgeRequest({
      callId: "call_3",
      turnId: "turn_1",
      op: "ude_stage",
      args: {
        relPath,
        expectedRevision: 99,
        operations: [{ op: "span.replace", blockId: "b_p_BRIDGE_P1", selector: { mode: "quote", exact: "100" }, replacement: "200" }],
      },
      timeoutMs: 5000,
      issuedAt: Date.now(),
    });
    expect(staleResp.ok).toBe(false);
    expect(staleResp.error?.code).toBe("UDE_STALE_DOCUMENT");
    expect(staleResp.error?.retriable).toBe(true);

    clearDocxV2Session(relPath);
  });

  it("F-17/F-18 复杂元素与页眉+页脚+水印+脚注+批注+表格+Callout+公式+柱状图完整 OOXML 落盘与重开保真", async () => {
    const relPath = "test/ude-complex-roundtrip.draft.docx";
    const baseBytes = await buildMinimalRichDocxBytes();
    const parsed = await parseDocx(baseBytes);
    const initialPm = docxModelToPmJson(parsed).doc;
    setDocxV2BaseSession(relPath, baseBytes, initialPm);

    const textBlocks = (initialPm.content ?? []).filter((n) => n.type === "paragraph" || n.type === "heading");
    const b1 = String(textBlocks[0]?.attrs?.blockId ?? "");
    const b2 = b1;

    const res = runUdeTransactionOnV2Session(relPath, {
      operations: [
        {
          op: "headerFooter.set",
          kind: "header",
          sectionIndex: 0,
          slot: "default",
          paragraphs: [{ text: "青岛市人社局便民办事指南", align: "center", bold: true, color: "#1E3A8A" }] as unknown as string[],
          borderRule: "bottom",
        },
        {
          op: "headerFooter.set",
          kind: "footer",
          sectionIndex: 0,
          slot: "default",
          paragraphs: [{ text: "第 {PAGE} 页 / 共 {NUMPAGES} 页", align: "center" }] as unknown as string[],
          borderRule: "top",
        },
        {
          op: "watermark.set",
          sectionIndex: 0,
          spec: { text: "内部试行版", color: "#94A3B8", opacity: 0.28, rotationDeg: -45 },
        },
        {
          op: "section.update",
          sectionIndex: 0,
          patch: { pageBorders: { style: "single", color: "3B82F6", sizeEighthPt: 12 } },
        },
        {
          op: "note.insert",
          kind: "footnote",
          noteId: "1",
          text: "如官网无法打开，建议更换 Chrome 或 Edge 浏览器访问。",
          anchorBlockId: b1,
          position: { mode: "offset", offset: 2 },
        },
        {
          op: "comment.create",
          commentId: "cmt_complex_1",
          author: "政务审校",
          text: "请同步核对灵活就业人员参保入口",
          anchorBlockId: b2,
          selector: { mode: "offset", start: 0, end: 2 },
        },
        {
          op: "block.insert",
          position: "append",
          spec: {
            nodeType: "table",
            hasHeaderRow: true,
            borderStyle: "grid",
            rows: [
              ["办理阶段", "核心入口", "预计耗时"],
              ["线上查询", [{ text: "社会保险-查看详情", format: { bold: true, color: "#1D4ED8" } }], "1分钟"],
            ],
          },
        },
        {
          op: "block.insert",
          position: "append",
          spec: {
            nodeType: "callout",
            variant: "info",
            title: "办理须知",
            paragraphs: ["请提前准备好身份证号与电子社保卡。"],
          },
        },
        {
          op: "block.insert",
          position: "append",
          spec: {
            nodeType: "mathBlock",
            latex: "\\text{月缴费基数} = \\frac{S \\times 60\\%}{12}",
          },
        },
        {
          op: "block.insert",
          position: "append",
          spec: {
            nodeType: "columnChart",
            title: "季度线上办理量对比",
            categories: ["Q1", "Q2", "Q3", "Q4"],
            series: [{ name: "线上查询", color: "#2563EB", values: [120, 185, 240, 310] }],
          },
        },
      ],
    });
    if (!res.ok) throw new Error(JSON.stringify(res.error));
    const session = getDocxV2Session(relPath)!;
    const patchOpts = peekDocxV2PatchOptions(relPath);
    const patched = await patchDocxFromPmJson(session.baseBytes!, session.pmDoc!, {
      ...(patchOpts ?? {}),
      pageSetup: {
        watermark: "内部试行版",
        watermarkStyle: { color: "#94A3B8", opacity: 0.28, rotation: -45, size: "md" },
        pageBorder: { style: "solid", color: "#3B82F6", widthPx: 2 },
      },
    });
    const zip = await JSZip.loadAsync(patched.bytes);
    const hdrXml = await zip.file("word/header1.xml")?.async("string");
    const ftrXml = await zip.file("word/footer1.xml")?.async("string");
    const cmtXml = await zip.file("word/comments.xml")?.async("string");
    const fnXml = await zip.file("word/footnotes.xml")?.async("string");
    const docXml = await zip.file("word/document.xml")!.async("string");

    expect(hdrXml).toContain("青岛市人社局便民办事指南");
    expect(hdrXml).toContain("内部试行版");
    expect(ftrXml).toContain("PAGE");
    expect(ftrXml).toContain("NUMPAGES");
    expect(cmtXml).toContain("政务审校");
    expect(fnXml).toContain("Chrome 或 Edge");
    expect(docXml).toContain("w:headerReference");
    expect(docXml).toContain("w:footerReference");
    expect(docXml).toContain("<w:tbl");
    expect(docXml).toContain("办理阶段");
    expect(docXml).toContain("电子社保卡");
    expect(docXml).toContain("w:footnoteReference");
    expect(docXml).toContain("w:pgBorders");
    // F-25: 正文必须序列化与 word/comments.xml 对齐的 commentRangeStart/End/Reference
    expect(docXml).toContain('<w:commentRangeStart w:id="1"/>');
    expect(docXml).toContain('<w:commentRangeEnd w:id="1"/>');
    expect(docXml).toContain('<w:commentReference w:id="1"/>');

    // F-24 / F-25: 落盘后纯盘重开必须无损还原复合页眉+水印与正文批注锚点
    const reopened = await parseDocx(patched.bytes);
    expect(reopened.headerText).toContain("青岛市人社局便民办事指南");
    expect(reopened.watermarkText).toBe("内部试行版");
    expect(reopened.comments?.some((c) => c.id === "1" && c.author === "政务审校")).toBe(true);
    const { doc: reopenedPm } = docxModelToPmJson(reopened);
    const hasAnchoredCommentRun = JSON.stringify(reopenedPm).includes('"commentIds":"1"');
    expect(hasAnchoredCommentRun).toBe(true);

    // Wave 1 (M-1 / M-2 / N-1 / H-1 / S-1): 二次保存不抹除页眉富样式/分隔线与正文批注锚点，脚注默认数字 ID 且水合后 Linter 零悬空报错，settings.xml 合规序位
    commitDocxV2SavedBytes(relPath, patched.bytes);
    const save2Opts = peekDocxV2PatchOptions(relPath);
    const save2 = await patchDocxFromPmJson(getDocxV2Session(relPath)!.baseBytes!, getDocxV2Session(relPath)!.pmDoc!, {
      ...(save2Opts ?? {}),
      headerFooterOverrides: {
        ...(save2Opts?.headerFooterOverrides ?? {}),
        "word/header1.xml": {
          kind: "header",
          paragraphs: [],
          richParagraphs: [{ align: "center", runs: [{ text: "被降损覆盖文本", field: null, bold: false, italic: false }] }],
          fallbackOnlyIfPartMissing: true,
        },
      },
      pageSetup: { evenAndOddHeaders: true },
    });
    const zip2 = await JSZip.loadAsync(save2.bytes);
    const hdr2 = await zip2.file("word/header1.xml")!.async("string");
    const doc2 = await zip2.file("word/document.xml")!.async("string");
    const settings2 = await zip2.file("word/settings.xml")!.async("string");
    expect(hdr2).toContain("1E3A8A");
    expect(hdr2).toContain("w:pBdr");
    expect(hdr2).not.toContain("被降损覆盖文本");
    expect(doc2).toContain('<w:commentRangeStart w:id="1"/>');
    expect(doc2).toContain('<w:commentRangeEnd w:id="1"/>');
    expect(settings2).toContain("<w:evenAndOddHeaders/>");
    const evenIdx = settings2.indexOf("<w:evenAndOddHeaders/>");
    const compatIdx = settings2.indexOf("<w:compat");
    if (compatIdx >= 0) expect(evenIdx).toBeLessThan(compatIdx);

    // H-1: 脚注水合后跨事务 Linter 零 DANGLING_NOTE_REF 误报
    const lintAfter = lintEditorDocx(relPath);
    expect(lintAfter?.issues.some((i) => i.ruleId === "DANGLING_NOTE_REF")).toBe(false);

    clearDocxV2Session(relPath);
  });

  it("Wave 2 回归：taskList、异步表格单元格/vMerge、pPr/ind 斜体盲区、扩展格式、Schema 对齐与分栏/底色/A5 往返", async () => {
    // 1. 构造含首行缩进段落、rowspan>1 纵向合并表格与普通表格的基准 DOCX
    const zip = new JSZip();
    zip.file(
      "[Content_Types].xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`,
    );
    zip.file(
      "_rels/.rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`,
    );
    zip.file(
      "word/_rels/document.xml.rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`,
    );
    zip.file(
      "word/styles.xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
</w:styles>`,
    );
    zip.file(
      "word/document.xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:body>
    <w:p>
      <w:pPr><w:ind w:firstLine="420"/></w:pPr>
      <w:r><w:t>中文首行缩进正文</w:t></w:r>
    </w:p>
    <w:p>
      <w:r><w:rPr><w:color w:val="DC2626"/><w:shd w:val="clear" w:color="auto" w:fill="FEF08A"/></w:rPr><w:t>清除高亮与字色</w:t></w:r>
    </w:p>
    <w:tbl>
      <w:tblPr><w:tblW w:w="0" w:type="auto"/></w:tblPr>
      <w:tblGrid><w:gridCol w:w="2400"/><w:gridCol w:w="2400"/></w:tblGrid>
      <w:tr>
        <w:tc><w:tcPr><w:vMerge w:val="restart"/></w:tcPr><w:p><w:r><w:t>合并列</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>第一行</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p/></w:tc>
        <w:tc><w:p><w:r><w:t>第二行</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
    <w:tbl>
      <w:tblPr><w:tblW w:w="0" w:type="auto"/></w:tblPr>
      <w:tblGrid><w:gridCol w:w="2400"/><w:gridCol w:w="2400"/></w:tblGrid>
      <w:tr>
        <w:tc><w:p><w:r><w:t>单元格原文</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>右列</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
    <w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>
  </w:body>
</w:document>`,
    );

    const baseBytes = new Uint8Array(await zip.generateAsync({ type: "uint8array" }));
    const parsed0 = await parseDocx(baseBytes);
    const { doc: pm0 } = docxModelToPmJson(parsed0);
    const blocks = (pm0.content ?? []) as JSONContent[];
    expect(blocks.length).toBeGreaterThanOrEqual(4);

    // F-B01: 给带 <w:ind> 的中文段落加斜体 + 字体/字距/波浪下划线/上标/着重号（不改文字）
    blocks[0].content = [
      {
        type: "text",
        text: "中文首行缩进正文",
        marks: [
          { type: "italic" },
          { type: "underline", attrs: { decorationStyle: "wavy" } },
          { type: "superscript" },
          { type: "emphasisMark", attrs: { style: "dot" } },
          { type: "textStyle", attrs: { fontFamily: "FangSong", fontSize: "16px", letterSpacing: "1.5pt" } },
        ],
      },
    ];
    // F-B02: 反向清除段落2的字色与高亮（不改文字）
    blocks[1].content = [{ type: "text", text: "清除高亮与字色" }];

    // F-A03: blocks[2]（含 rowspan=2 的 vMerge 表格）保持原封不动，必须字节级保留！
    // F-B04 + F-A02: blocks[3]（普通表格）在单元格内给文字加粗，并插入超链接、公式、脚注引用、批注与嵌套无序列表
    const tbl2Rows = blocks[3].content as JSONContent[];
    const cell00 = tbl2Rows[0].content![0];
    cell00.content = [
      {
        type: "paragraph",
        content: [
          {
            type: "text",
            text: "单元格原文",
            marks: [
              { type: "bold" },
              { type: "link", attrs: { href: "https://example.com/cell" } },
              { type: "highlight", attrs: { color: "#FEF3C7", commentIds: "c_tbl" } },
            ],
          },
          { type: "math", attrs: { latex: "E=mc^2", display: "inline" } },
          { type: "noteRef", attrs: { kind: "footnote", id: "1", label: "1" } },
        ],
      },
      {
        type: "bulletList",
        content: [
          { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "格内列表项" }] }] },
        ],
      },
    ];

    // F-A01: 末尾追加 taskList（勾选/未勾选）
    blocks.push({
      type: "taskList",
      content: [
        { type: "taskItem", attrs: { checked: true }, content: [{ type: "paragraph", content: [{ type: "text", text: "已完成事项" }] }] },
        { type: "taskItem", attrs: { checked: false }, content: [{ type: "paragraph", content: [{ type: "text", text: "待办事项" }] }] },
      ],
    });

    // F-C01..F-C04: 用 UDE 事务生成 ruby / mathBlock / callout(warning+title) / protected.edit_slot 并校验 Schema 合法性
    const schema = createUniversalDocxSchema();
    const udeBaseDoc: JSONContent = {
      type: "doc",
      content: [
        { type: "paragraph", attrs: { blockId: "p_ude" }, content: [{ type: "text", text: "拼音测试" }] },
        {
          type: "protectedDocxObject",
          attrs: { blockId: "prot_tb", docxProtected: "1", docxProtectedKind: "textbox", binderAuthored: "1" },
          content: [
            { type: "protectedDocxLine", content: [{ type: "protectedDocxRun", content: [{ type: "text", text: "旧文本框" }] }] },
          ],
        },
      ],
    };
    const state0 = createUniversalState(udeBaseDoc, { schema });
    const txRes = executeUdeTransaction(state0, {
      operations: [
        {
          op: "span.insert",
          blockId: "p_ude",
          position: { mode: "offset", offset: 4 },
          content: { kind: "ruby", base: "汉", rt: "hàn" },
        },
        {
          op: "block.insert",
          position: "after",
          anchorBlockId: "p_ude",
          spec: { nodeType: "mathBlock", latex: "a^2+b^2=c^2" },
        },
        {
          op: "block.insert",
          position: "after",
          anchorBlockId: "p_ude",
          spec: { nodeType: "callout", variant: "warning", title: "风险提示", paragraphs: ["请仔细核对条款。"] },
        },
        {
          op: "protected.edit_slot",
          blockId: "prot_tb",
          lines: ["新文本框内容"],
        },
      ],
    });
    expect(txRes.ok).toBe(true);
    if (!txRes.ok) throw new Error(txRes.error.message);
    txRes.nextState.editorState.doc.check();
    const udeJson = txRes.nextState.editorState.doc.toJSON() as JSONContent;
    for (const uBlock of udeJson.content ?? []) {
      blocks.push(uBlock);
    }

    // F-D05 / F-D06: 持久化分栏 columns=2、页面底色 #FEFCE8、A5 纸张尺寸与表格批注
    const patched = await patchDocxFromPmJson(baseBytes, { type: "doc", content: blocks }, {
      comments: [{
        id: "c_tbl",
        author: "审核员",
        text: "核对表格链接",
        quote: "单元格原文",
        blockId: null,
        resolved: false,
        createdAt: "2026-12-01T00:00:00Z",
      }],
      pageSetup: {
        paperSize: "A5",
        orientation: "portrait",
        columns: 2,
        pageColor: "#FEFCE8",
      },
    });
    // F-A03: 未改动的 vMerge 表格（blocks[2]）必须走 preservedByteIdentical
    expect(patched.stats.preservedByteIdentical).toBe(1);

    const outZip = await JSZip.loadAsync(patched.bytes);
    const outDocXml = await outZip.file("word/document.xml")!.async("string");
    const outRelsXml = await outZip.file("word/_rels/document.xml.rels")!.async("string");
    const outSettingsXml = await outZip.file("word/settings.xml")!.async("string");

    // 验证 F-B01 + F-B02
    expect(outDocXml).toContain("<w:i/>");
    expect(outDocXml).toContain('<w:u w:val="wave"/>');
    expect(outDocXml).toContain('<w:vertAlign w:val="superscript"/>');
    expect(outDocXml).toContain('<w:em w:val="dot"/>');
    expect(outDocXml).toContain('w:eastAsia="FangSong"');
    expect(outDocXml).toContain('<w:sz w:val="24"/>');
    expect(outDocXml).toContain('<w:spacing w:val="30"/>');
    // 段落2已清除红色与黄色高亮
    const p2Match = /<w:p\b[^>]*>(?:(?!<\/w:p>)[\s\S])*清除高亮与字色[\s\S]*?<\/w:p>/.exec(outDocXml)?.[0] ?? "";
    expect(p2Match).not.toContain("DC2626");
    expect(p2Match).not.toContain("FEF08A");

    // 验证 F-A02 + F-B04（表格内粗体/超链接/公式/脚注/批注/嵌套列表）
    expect(outDocXml).toContain("<w:b/>");
    expect(outDocXml).toContain("<w:hyperlink");
    expect(outRelsXml).toContain("https://example.com/cell");
    expect(outDocXml).toContain("<m:oMath>");
    expect(outDocXml).toContain('<w:footnoteReference w:id="1"/>');
    expect(outDocXml).toContain('<w:commentRangeStart w:id="1"/>');
    expect(outDocXml).toContain("格内列表项");
    expect(outDocXml).toContain("<w:numPr>");

    // 验证 F-A01（taskList）
    expect(outDocXml).toContain("☑ 已完成事项");
    expect(outDocXml).toContain("☐ 待办事项");

    // 验证 F-C01..F-C04（ruby/mathBlock/callout/protected）
    expect(outDocXml).toContain("<w:rt>");
    expect(outDocXml).toContain("hàn");
    expect(outDocXml).toContain("<m:oMathPara>");
    expect(outDocXml).toContain("D97706");
    expect(outDocXml).toContain("FFFBEB");
    expect(outDocXml).toContain("风险提示");
    expect(outDocXml).toContain("新文本框内容");

    // 验证 F-D05 + F-D06（A5 / columns=2 / pageColor=#FEFCE8 + displayBackgroundShape）并冷重载往返
    expect(outDocXml).toContain('<w:pgSz w:w="8391" w:h="11906"/>');
    expect(outDocXml).toContain('<w:cols w:num="2"');
    expect(outDocXml).toContain('<w:background w:color="FEFCE8"/>');
    expect(outSettingsXml).toContain("<w:displayBackgroundShape/>");

    const reparsed = await parseDocx(patched.bytes);
    const pageSetupRoundtrip = extractPageSetupFromParsedDoc(reparsed);
    expect(pageSetupRoundtrip.paperSize).toBe("A5");
    expect(pageSetupRoundtrip.columns).toBe(2);
    expect(pageSetupRoundtrip.pageColor).toBe("#FEFCE8");
  });

  it("AG-TBL-01/02: table.insert_column 与 delete_column 等比缩放列宽并继承表头/邻格样式，不污染单格高亮", () => {
    const state = createUniversalState({
      type: "doc",
      content: [
        {
          type: "table",
          attrs: {
            blockId: "b_tbl_AG01",
            tableId: "b_tbl_AG01",
            ooxmlColWidthsTwips: [1800, 1800, 1800, 3600],
          },
          content: [
            {
              type: "tableRow",
              attrs: { repeatHeader: true },
              content: [
                { type: "tableHeader", attrs: { blockId: "b_c_h0", colwidth: [120], backgroundColor: "#1F4E79", ooxmlVAlign: "center" }, content: [{ type: "paragraph", attrs: { blockId: "b_p_h0", textAlign: "center" }, content: [{ type: "text", text: "阶段", marks: [{ type: "bold" }] }] }] },
                { type: "tableHeader", attrs: { blockId: "b_c_h1", colwidth: [120], backgroundColor: "#1F4E79", ooxmlVAlign: "center" }, content: [{ type: "paragraph", attrs: { blockId: "b_p_h1", textAlign: "center" }, content: [{ type: "text", text: "负责人", marks: [{ type: "bold" }] }] }] },
                { type: "tableHeader", attrs: { blockId: "b_c_h2", colwidth: [120], backgroundColor: "#1F4E79", ooxmlVAlign: "center" }, content: [{ type: "paragraph", attrs: { blockId: "b_p_h2", textAlign: "center" }, content: [{ type: "text", text: "状态", marks: [{ type: "bold" }] }] }] },
                { type: "tableHeader", attrs: { blockId: "b_c_h3", colwidth: [240], backgroundColor: "#1F4E79", ooxmlVAlign: "center" }, content: [{ type: "paragraph", attrs: { blockId: "b_p_h3", textAlign: "center" }, content: [{ type: "text", text: "风险备注", marks: [{ type: "bold" }] }] }] },
              ],
            },
            {
              type: "tableRow",
              content: [
                { type: "tableCell", attrs: { blockId: "b_c_r1_0", colwidth: [120], ooxmlVAlign: "center" }, content: [{ type: "paragraph", attrs: { blockId: "b_p_r1_0", textAlign: "left" }, content: [{ type: "text", text: "验证" }] }] },
                { type: "tableCell", attrs: { blockId: "b_c_r1_1", colwidth: [120], ooxmlVAlign: "center" }, content: [{ type: "paragraph", attrs: { blockId: "b_p_r1_1", textAlign: "left" }, content: [{ type: "text", text: "QA" }] }] },
                { type: "tableCell", attrs: { blockId: "b_c_r1_2", colwidth: [120], backgroundColor: "#D9F7BE", ooxmlVAlign: "center" }, content: [{ type: "paragraph", attrs: { blockId: "b_p_r1_2", textAlign: "center" }, content: [{ type: "text", text: "已通过" }] }] },
                { type: "tableCell", attrs: { blockId: "b_c_r1_3", colwidth: [240], ooxmlVAlign: "center" }, content: [{ type: "paragraph", attrs: { blockId: "b_p_r1_3", textAlign: "left" }, content: [{ type: "text", text: "合并与表头" }] }] },
              ],
            },
          ],
        },
      ],
    });

    const ins = executeUdeTransaction(state, {
      commitMode: "apply",
      operations: [{ op: "table.insert_column", tableId: "b_tbl_AG01", at: 4, cells: ["优先级", "P0"] }],
    });
    expect(ins.ok).toBe(true);
    if (!ins.ok) return;
    const tbl = ins.nextState.editorState.doc.child(0);
    const twips = tbl.attrs.ooxmlColWidthsTwips as number[];
    expect(twips).toHaveLength(5);
    expect(twips.reduce((a, b) => a + b, 0)).toBe(9000);
    expect(twips[4]).toBeGreaterThanOrEqual(720);

    // 验证所有单元格像素总宽守恒（原 600px），新列不被挤出右边界
    const hdrRow = tbl.child(0);
    const pxSum = Array.from({ length: 5 }, (_, i) => (hdrRow.child(i).attrs.colwidth as number[])[0]).reduce((a, b) => a + b, 0);
    expect(pxSum).toBe(600);
    const newHdr = hdrRow.child(4);
    expect(newHdr.type.name).toBe("tableHeader");
    expect(newHdr.attrs.backgroundColor).toBe("#1F4E79");
    expect(newHdr.attrs.ooxmlVAlign).toBe("center");
    expect(newHdr.firstChild?.attrs.textAlign).toBe("center");
    expect(newHdr.firstChild?.firstChild?.marks.some((m) => m.type.name === "bold")).toBe(true);

    // 验证正文行新列继承垂直对齐，但不误继承第 3 列单格绿色高亮 #D9F7BE
    const bodyNewCell = tbl.child(1).child(4);
    expect(bodyNewCell.attrs.ooxmlVAlign).toBe("center");
    expect(bodyNewCell.attrs.backgroundColor).toBeNull();

    // 插入新数据行：继承列宽、垂直对齐，不误继承表头深色底纹
    const insRow = executeUdeTransaction(ins.nextState, {
      commitMode: "apply",
      operations: [{ op: "table.insert_row", tableId: "b_tbl_AG01", at: 2, cells: ["发布", "Rel", "待发", "无", "P1"] }],
    });
    expect(insRow.ok).toBe(true);
    if (!insRow.ok) return;
    const addedRow = insRow.nextState.editorState.doc.child(0).child(2);
    expect((addedRow.child(4).attrs.colwidth as number[])[0]).toBeGreaterThanOrEqual(48);
    expect(addedRow.child(0).attrs.ooxmlVAlign).toBe("center");
    expect(addedRow.child(0).attrs.backgroundColor).toBeNull();

    // 删除列：同步移除 ooxmlColWidthsTwips 并等比回扩至原总宽 9000
    const delCol = executeUdeTransaction(insRow.nextState, {
      commitMode: "apply",
      operations: [{ op: "table.delete_column", tableId: "b_tbl_AG01", col: 4 }],
    });
    expect(delCol.ok).toBe(true);
    if (!delCol.ok) return;
    const afterDelTwips = delCol.nextState.editorState.doc.child(0).attrs.ooxmlColWidthsTwips as number[];
    expect(afterDelTwips).toHaveLength(4);
    expect(afterDelTwips.reduce((a, b) => a + b, 0)).toBe(9000);
  });

  it("AG-TBL-03: queryTableCells 与 projectBlocksWithDeltaStyle 暴露竖排 ooxmlTextDirection 与逐边 ooxmlBorders", () => {
    const state = createUniversalState({
      type: "doc",
      content: [
        {
          type: "table",
          attrs: { blockId: "b_tbl_AG03", tableId: "b_tbl_AG03" },
          content: [
            {
              type: "tableRow",
              content: [
                {
                  type: "tableCell",
                  attrs: {
                    blockId: "b_c_v0",
                    backgroundColor: "#FFF2CC",
                    ooxmlVAlign: "center",
                    ooxmlTextDirection: "tbRl",
                    ooxmlBorders: { top: { style: "single", color: "C00000", sizeEighthPt: 12 } },
                  },
                  content: [{ type: "paragraph", attrs: { blockId: "b_p_v0" }, content: [{ type: "text", text: "竖排校验" }] }],
                },
              ],
            },
          ],
        },
      ],
    });
    const cells = queryTableCells(state, { tableId: "b_tbl_AG03" });
    expect(cells).toHaveLength(1);
    expect(cells[0].ooxmlTextDirection).toBe("tbRl");
    expect(cells[0].ooxmlVAlign).toBe("center");
    expect(cells[0].ooxmlBorders).toEqual({ top: { style: "single", color: "C00000", sizeEighthPt: 12 } });

    const blocks = projectBlocksWithDeltaStyle(state, { blockIds: ["b_c_v0"] });
    expect(blocks).toHaveLength(1);
    expect(blocks[0].ownStyle.ooxmlTextDirection).toBe("tbRl");
    expect(blocks[0].ownStyle.ooxmlVAlign).toBe("center");
    expect(blocks[0].ownStyle.backgroundColor).toBe("#FFF2CC");
    expect(blocks[0].ownStyle.ooxmlBorders).toEqual({ top: { style: "single", color: "C00000", sizeEighthPt: 12 } });
  });

  it("AG-TBL-04: ude_inspect 全模式回传 docRevision/contentHash，且 dryRun 后正式提交沿用 contentHash 零首轮哈希冲突", async () => {
    const relPath = "__ag_tbl_04_hash_test__.docx";
    clearDocxV2Session(relPath);
    setDocxV2BaseSession(relPath, new Uint8Array([1, 2]), {
      type: "doc",
      content: [
        { type: "paragraph", attrs: { blockId: "b_p_H04" }, content: [{ type: "text", text: "原文 A" }] },
      ],
    });

    // 非 overview 模式（blocks / lint）同样返回实时 docRevision 与 contentHash
    const blocksResp = await executeUiBridgeRequest({
      callId: "c_blk",
      turnId: "t_04",
      op: "ude_inspect",
      args: { relPath, mode: "blocks" },
      timeoutMs: 5000,
      issuedAt: Date.now(),
    });
    expect(blocksResp.ok).toBe(true);
    const blocksPayload = blocksResp.payload as { docRevision: number; contentHash: string; blocks: unknown[] };
    expect(blocksPayload.docRevision).toBe(1);
    expect(blocksPayload.contentHash).toMatch(/^doc-v1-/);

    // dryRun=true 返回实时 contentHash（与未修改前一致）及独立 postEditContentHash
    const dryResp = await executeUiBridgeRequest({
      callId: "c_dry",
      turnId: "t_04",
      op: "ude_stage",
      args: {
        relPath,
        dryRun: true,
        expectedRevision: blocksPayload.docRevision,
        expectedContentHash: blocksPayload.contentHash,
        operations: [{ op: "span.replace", blockId: "b_p_H04", selector: { mode: "quote", exact: "原文 A" }, replacement: "改文 B" }],
      },
      timeoutMs: 5000,
      issuedAt: Date.now(),
    });
    expect(dryResp.ok).toBe(true);
    const dryPayload = dryResp.payload as {
      contentHash: string;
      currentContentHash: string;
      postEditContentHash: string;
      currentRevision: number;
      lockHint?: string;
    };
    expect(dryPayload.contentHash).toBe(blocksPayload.contentHash);
    expect(dryPayload.currentContentHash).toBe(blocksPayload.contentHash);
    expect(dryPayload.postEditContentHash).not.toBe(blocksPayload.contentHash);
    expect(dryPayload.lockHint).toBeTruthy();

    // 紧接正式提交（dryRun=false）直接复用 dryResp.contentHash：零 UDE_STALE_DOCUMENT
    const stageResp = await executeUiBridgeRequest({
      callId: "c_stg",
      turnId: "t_04",
      op: "ude_stage",
      args: {
        relPath,
        dryRun: false,
        expectedRevision: dryPayload.currentRevision,
        expectedContentHash: dryPayload.contentHash,
        operations: [{ op: "span.replace", blockId: "b_p_H04", selector: { mode: "quote", exact: "原文 A" }, replacement: "改文 B" }],
      },
      timeoutMs: 5000,
      issuedAt: Date.now(),
    });
    expect(stageResp.ok).toBe(true);
    clearDocxV2Session(relPath);
  });

  it("FULL-STRESS-01..08: block.convert别名、underline字符串、style.upsert扁平写盘、taskList text别名、comment自动锚点、meta.update写core.xml与书签水合", async () => {
    const relPath = "test/full-stress-01-08.draft.docx";
    const baseBytes = await buildMinimalRichDocxBytes();
    const parsed = await parseDocx(baseBytes);
    const initialPm = docxModelToPmJson(parsed).doc;
    // 在首段注入书签元数据用于验证 FULL-STRESS-08 书签水合
    const firstPara = (initialPm.content ?? []).find((n) => n.type === "paragraph" || n.type === "heading");
    expect(firstPara).toBeTruthy();
    firstPara!.attrs = {
      ...(firstPara!.attrs ?? {}),
      tocBookmarks: ["bm_heading_1"],
      ooxmlOriginalXml: '<w:p><w:bookmarkStart w:id="1" w:name="bm_inline_2"/><w:r><w:t>原文</w:t></w:r><w:bookmarkEnd w:id="1"/></w:p>',
    };
    const p1Id = String(firstPara!.attrs!.blockId);
    setDocxV2BaseSession(relPath, baseBytes, initialPm);

    // FULL-STRESS-08: overview 正确水合 2 个书签
    const overview = projectDocumentOverview(getEditorUdeState(relPath)!);
    expect(overview.sideDomains.bookmarkCount).toBe(2);

    // 单事务验证 FULL-STRESS-01/02/03/04/06/07
    const res = runUdeTransactionOnV2Session(relPath, {
      commitMode: "apply",
      operations: [
        // FULL-STRESS-02: underline 直接传 "wave" 字符串
        { op: "span.format", blockId: p1Id, selector: { mode: "offset", start: 0, end: 2 }, format: { underline: "wave" as unknown as boolean } },
        // FULL-STRESS-04: taskList 项传 text 别名与 content 混排
        {
          op: "block.insert",
          position: "append",
          spec: {
            nodeType: "taskList",
            items: [
              { text: "公式与图表回写校验", checked: true } as unknown as { content: string; checked: boolean },
              { content: "冷重载复核", checked: false },
            ],
          },
        },
        // FULL-STRESS-01: block.insert 一段再以字符串 target="blockquote" 转换
        { op: "block.insert", position: "append", spec: { nodeType: "paragraph", blockId: "b_p_conv_bq", content: "待转引用段" } },
        { op: "block.convert", blockId: "b_p_conv_bq", target: "blockquote" as unknown as { nodeType: "blockquote" } },
        // FULL-STRESS-03: style.upsert 扁平传参更新 Heading2
        {
          op: "style.upsert",
          styleId: "Heading2",
          definition: { fontFamily: "SimHei", colorHex: "#0F4761", bold: true } as unknown as { name: string },
        },
        // FULL-STRESS-06: comment.create 仅传 anchorBlockId + quote 自动标注正文，零 DANGLING_COMMENT_ANCHOR
        { op: "comment.create", commentId: "cmt_auto_1", author: "QA", text: "自动锚点核验", anchorBlockId: p1Id, quote: firstPara!.content?.[0]?.text?.slice(0, 2) || "首" },
        // FULL-STRESS-07: meta.update 写入 docProps/core.xml
        { op: "meta.update", core: { title: "S4全要素压测文档", author: "BinderQA" } },
      ],
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    // Linter 验证无 DANGLING_COMMENT_ANCHOR
    const lint = lintDocxUniversalState(res.nextState);
    expect(lint.issues.some((i) => i.code === "DANGLING_COMMENT_ANCHOR")).toBe(false);

    // 验证转换后的 blockquote 节点存在
    const hasBq = res.nextState.editorState.doc.toJSON().content?.some((n: { type?: string; attrs?: { blockId?: string } }) => n.type === "blockquote" && n.attrs?.blockId === "b_p_conv_bq");
    expect(hasBq).toBe(true);

    // 真实写回 DOCX ZIP 并做 OOXML 二进制核验
    const patchOpts = peekDocxV2PatchOptions(relPath);
    const patched = await patchDocxFromPmJson(baseBytes, getDocxV2Session(relPath)!.pmDoc!, patchOpts);
    const zip = await JSZip.loadAsync(patched.bytes);
    const docXml = await zip.file("word/document.xml")!.async("string");
    const stylesXml = await zip.file("word/styles.xml")!.async("string");
    const coreXml = await zip.file("docProps/core.xml")!.async("string");

    expect(docXml).toContain('<w:u w:val="wave"/>');
    expect(docXml).toContain("☑ 公式与图表回写校验");
    expect(docXml).toContain("☐ 冷重载复核");
    expect(stylesXml).toContain('w:styleId="Heading2"');
    expect(stylesXml).toContain("SimHei");
    expect(stylesXml).toContain("0F4761");
    expect(coreXml).toContain("<dc:title>S4全要素压测文档</dc:title>");
    expect(coreXml).toContain("<dc:creator>BinderQA</dc:creator>");
    clearDocxV2Session(relPath);
  });

  it("同源能力目录 1:1 治理校验：声明算子、块节点类型、视觉引擎类型与真实实现 100% 双向对齐", async () => {
    const { verifyCatalogMatchesImplementation } = await import("./catalogRegistry");
    expect(verifyCatalogMatchesImplementation()).toEqual({
      missingInCatalog: [],
      extraInCatalog: [],
      missingNodeTypes: [],
      missingVisualKinds: [],
    });
  });

  it("object.insert_visual 支持函数图像（functionPlot）与五线谱（abc）离屏插入并完整保留 OOXML 二次编辑元数据", async () => {
    const relPath = "visual-score-plot.draft.docx";
    const initZip = new JSZip();
    initZip.file("[Content_Types].xml", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
    initZip.file("_rels/.rels", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
    initZip.file("word/_rels/document.xml.rels", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>');
    initZip.file("word/document.xml", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>函数与乐谱测试文档</w:t></w:r></w:p><w:sectPr/></w:body></w:document>');
    const baseBytes = await initZip.generateAsync({ type: "uint8array" });
    const parsed = await parseDocx(baseBytes);
    const initialPm = docxModelToPmJson(parsed).doc;
    setDocxV2BaseSession(relPath, baseBytes, initialPm);

    const png1x1 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const abcSpec = "X:1\nT:C大调音阶\nM:4/4\nL:1/4\nK:C\nC D E F | G A B c |]";
    const res = runUdeTransactionOnV2Session(relPath, {
      commitMode: "apply",
      operations: [
        {
          op: "object.insert_visual",
          position: "append",
          kind: "functionPlot",
          alt: "一元二次函数图像",
          spec: { expressions: "x^2 - 2*x - 3", xMin: -3, xMax: 5, title: "f(x) = x² - 2x - 3" },
        },
        {
          op: "object.insert_visual",
          position: "append",
          kind: "abc",
          alt: "C大调五线谱",
          spec: abcSpec,
          _renderedSrc: png1x1,
          _renderedWidth: 520,
          _renderedHeight: 160,
        },
      ],
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const patchOpts = peekDocxV2PatchOptions(relPath);
    const patched = await patchDocxFromPmJson(baseBytes, getDocxV2Session(relPath)!.pmDoc!, patchOpts);
    const zip = await JSZip.loadAsync(patched.bytes);
    const docXml = await zip.file("word/document.xml")!.async("string");
    const mediaFiles = Object.keys(zip.files).filter((n) => n.startsWith("word/media/"));
    expect(mediaFiles.length).toBeGreaterThanOrEqual(2);
    expect(docXml).toContain("[fnplot:");
    expect(docXml).toContain("x^2 - 2*x - 3");
    expect(docXml).toContain("[visual:");
    expect(docXml).toContain("&quot;kind&quot;:&quot;abc&quot;");
    clearDocxV2Session(relPath);
  });

  it("Audit Remediation P0/P1: 预分配稳定 blockId、fontSizePt/script、note.insert 默认锚点、callout variant、style/meta 回滚与未落盘域守卫", async () => {
    const relPath = "audit_remediation_p0.draft.docx";
    const initZip = new JSZip();
    initZip.file("[Content_Types].xml", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
    initZip.file("_rels/.rels", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
    initZip.file("word/_rels/document.xml.rels", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>');
    initZip.file("word/document.xml", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>第一段：化学式 H2O 与平方 x2</w:t></w:r></w:p><w:p><w:r><w:t>第二段：用于转换为警示框与删除定位测试</w:t></w:r></w:p><w:sectPr/></w:body></w:document>');
    const baseBytes = await initZip.generateAsync({ type: "uint8array" });
    const parsed = await parseDocx(baseBytes);
    const initialPm = docxModelToPmJson(parsed).doc;
    setDocxV2BaseSession(relPath, baseBytes, initialPm);

    const firstBlockId = String(initialPm.content?.[0]?.attrs?.blockId ?? "");
    const secondBlockId = String(initialPm.content?.[1]?.attrs?.blockId ?? "");
    expect(firstBlockId).toBeTruthy();
    expect(secondBlockId).toBeTruthy();

    // 1. ude_stage 预分配稳定 blockId：preparedOperations 固化后的 ID 与二次正式应用完全一致
    const stageInsert = await executeUiBridgeRequest({
      callId: "c-pin-1",
      turnId: "t-pin-1",
      op: "ude_stage",
      args: {
        relPath,
        operations: [
          { op: "block.insert", position: "append", spec: { nodeType: "paragraph", content: "新增段落" } },
        ],
      },
    });
    expect(stageInsert.ok).toBe(true);
    const stagePayload = stageInsert.payload as Record<string, unknown>;
    const stagedBlockId = (stagePayload.affectedBlockIds as string[])[0];
    const preparedOps = stagePayload.preparedOperations as Array<Record<string, unknown>>;
    expect(preparedOps?.[0]?.spec && (preparedOps[0].spec as Record<string, unknown>).blockId).toBe(stagedBlockId);

    // 2. span.format 支持 fontSizePt + script，note.insert 缺省 position 默认挂载块尾，block.convert callout 映射 variant 颜色
    const tx = runUdeTransactionOnV2Session(relPath, {
      commitMode: "apply",
      operations: [
        {
          op: "span.format",
          blockId: firstBlockId,
          selector: { mode: "quote", exact: "H2O" },
          format: { fontSizePt: 14, script: "sub" },
        },
        {
          op: "note.insert",
          kind: "footnote",
          text: "自动挂到块尾的脚注",
          anchorBlockId: firstBlockId,
        },
        {
          op: "block.convert",
          blockId: secondBlockId,
          target: { nodeType: "callout", variant: "warning" },
        },
        {
          op: "style.upsert",
          styleId: "Heading1",
          definition: { name: "Heading 1", type: "paragraph", run: { fontSize: "18pt", color: "#1D4ED8" } },
        },
        {
          op: "meta.update",
          core: { title: "审计修复验证标题", author: "Binder" },
        },
      ],
    });
    expect(tx.ok).toBe(true);
    if (!tx.ok) return;
    const pmAfter = JSON.stringify(getDocxV2Session(relPath)!.pmDoc);
    expect(pmAfter).toContain('"fontSize":"14pt"');
    expect(pmAfter).toContain('"type":"subscript"');
    expect(pmAfter).toContain('"type":"noteRef"');
    expect(pmAfter).toContain('"borderColor":"#D97706"');
    expect(peekDocxV2PatchOptions(relPath)?.styleOverrides?.Heading1?.fontSizePt).toBe(18);
    expect(peekDocxV2PatchOptions(relPath)?.metaOverrides?.title).toBe("审计修复验证标题");

    // 3. Reject 回滚：syncSideDomainsToV2Session 使用 inverseSnapshot 彻底撤销 styleOverrides 与 metaOverrides
    const { syncSideDomainsToV2Session } = await import("./adapters");
    syncSideDomainsToV2Session(relPath, tx.inverseSnapshot.sideState, tx.affectedDomains);
    expect(peekDocxV2PatchOptions(relPath)?.styleOverrides?.Heading1).toBeUndefined();
    expect(peekDocxV2PatchOptions(relPath)?.metaOverrides).toBeUndefined();

    // 4. 未落盘非内容域（theme.update）在 ude_stage 阶段诚实拒绝而非静默返回 ok:true
    const unpersistedRes = await executeUiBridgeRequest({
      callId: "c-theme-1",
      turnId: "t-theme-1",
      op: "ude_stage",
      args: {
        relPath,
        operations: [{ op: "theme.update", patch: { majorFont: "PingFang SC" } }],
      },
    });
    expect(unpersistedRes.ok).toBe(false);
    expect(unpersistedRes.error?.code).toBe("UDE_DOMAIN_PERSISTENCE_UNSUPPORTED");

    // 5. 纯 block.delete 的 ude_stage 返回存活兄弟块作为 locateBlockId，避免点击定位报「目标块已不可定位」
    const deleteStage = await executeUiBridgeRequest({
      callId: "c-del-1",
      turnId: "t-del-1",
      op: "ude_stage",
      args: {
        relPath,
        operations: [{ op: "block.delete", blockId: secondBlockId }],
      },
    });
    expect(deleteStage.ok).toBe(true);
    expect((deleteStage.payload as Record<string, unknown>).locateBlockId).toBe(firstBlockId);

    clearDocxV2Session(relPath);
  });

  it("object.insert_visual(kind=geoMap) 离线生成 Natural Earth 110m 出版级世界地图（支持国家高亮与城市标记）", async () => {
    const { buildGeoMapSvg } = await import("../services/edGeoMapRender");
    const { prepareUdeVisualOperations } = await import("../services/edUdeBridge");
    const { svg, width, height } = buildGeoMapSvg(
      {
        scope: "world",
        title: "全球主要经济体分布",
        highlight: ["CN", "US", "DE", "JP"],
        markers: [{ name: "北京", lon: 116.4, lat: 39.9 }],
        themeColor: "#0F4761",
      },
      580,
    );
    expect(width).toBe(580);
    expect(height).toBeGreaterThan(220);
    expect(svg).toContain("<svg ");
    expect(svg).toContain("全球主要经济体分布");
    expect(svg).toContain("北京");
    expect(svg).not.toContain("NaN");

    const prepared = await prepareUdeVisualOperations([
      {
        op: "object.insert_visual",
        position: "append",
        kind: "geoMap",
        alt: "世界地图",
        width: 580,
        textAlign: "center",
        spec: { scope: "world", highlight: ["CN", "US"] },
      },
    ]);
    expect(prepared.ok).toBe(true);
    if (prepared.ok) {
      expect(prepared.hasVisuals).toBe(true);
      const op = prepared.operations[0] as Extract<UdeOperation, { op: "object.insert_visual" }>;
      expect(op._renderedSrc).toMatch(/^data:image\/(png|svg\+xml)/);
      expect(op._renderedWidth).toBe(580);

      // 回归验证：object.update 修改 visualSpec 时必须重新离线渲染出新的 src，不得出现“元数据更新但图仍是旧图”
      const updated = await prepareUdeVisualOperations([
        {
          op: "object.update",
          targetId: "img_geo_1",
          attrs: {
            visualKind: "geoMap",
            visualSpec: { scope: "world", showGraticule: false, showLabels: false, highlight: { EG: "#DC2626", NG: "#DC2626" } },
            width: 560,
          },
        },
      ]);
      expect(updated.ok).toBe(true);
      if (updated.ok) {
        const uOp = updated.operations[0] as Extract<UdeOperation, { op: "object.update" }>;
        expect(uOp.attrs.src).toMatch(/^data:image\/(png|svg\+xml)/);
        expect(uOp.attrs.src).not.toBe(op._renderedSrc);
        expect(uOp.attrs.width).toBe(560);
      }
      // 回归验证：geoMap highlight 支持大洲名（如“非洲”/africa），遇到无法识别的区域名必须诚实报错而非静默成功
      const africaOk = await prepareUdeVisualOperations([
        {
          op: "object.update",
          targetId: "img_geo_1",
          attrs: {
            visualKind: "geoMap",
            visualSpec: { scope: "world", highlight: { 非洲: "#DC2626" } },
          },
        },
      ]);
      expect(africaOk.ok).toBe(true);

      const unknownRegion = await prepareUdeVisualOperations([
        {
          op: "object.update",
          targetId: "img_geo_1",
          attrs: {
            visualKind: "geoMap",
            visualSpec: { scope: "world", highlight: { Mars: "#DC2626" } },
          },
        },
      ]);
      expect(unknownRegion.ok).toBe(false);
    }
  });

  it("契约一 S1-S4: coverPage 扁平写入/补行、严格字段诊断、双 ID 统一与 blocks 紧凑层级投影", async () => {
    const catalog = (await import("./ude_op_catalog.json")).default;
    const blockDomain = (catalog.domains as Record<string, unknown>).block;
    expect(blockDomain).toBeDefined();
    // S1-a: ude_op_catalog.specExamples 必须覆盖全部 supportedNodeTypes（含 coverPage）
    const supportedTypes: string[] = (blockDomain as { supportedNodeTypes?: string[] }).supportedNodeTypes ?? [];
    const specExamples = (blockDomain as { specExamples?: Record<string, unknown> }).specExamples ?? {};
    for (const nt of supportedTypes) {
      expect(specExamples).toHaveProperty(nt);
    }

    // S1-b: block.insert(coverPage) 支持扁平字段并写入真实 coverLine，不静默丢弃
    const baseState = createUniversalState({
      type: "doc",
      content: [
        { type: "paragraph", attrs: { blockId: "b_p_BODY1" }, content: [{ type: "text", text: "正文首段" }] },
      ],
    });
    const inserted = executeUdeTransaction(baseState, {
      operations: [
        {
          op: "block.insert",
          position: "prepend",
          spec: {
            nodeType: "coverPage",
            blockId: "b_cov_1",
            title: "Q3 业务复盘汇报",
            subtitle: "核心指标与增长策略",
            author: "产品运营部",
            date: "2026-10",
            accentColor: "#0F4761",
            coverStyle: "classic",
          },
        },
      ],
    });
    expect(inserted.ok).toBe(true);
    if (!inserted.ok) return;
    expect(inserted.diagnostics).toBeUndefined();
    const coverProj = projectBlocksWithDeltaStyle(inserted.nextState, { blockIds: ["b_cov_1"] });
    expect(coverProj).toHaveLength(1);
    expect(coverProj[0].logicalText).toContain("Q3 业务复盘汇报");
    expect(coverProj[0].ownStyle.accentColor).toBe("#0F4761");
    expect((coverProj[0].ownStyle.coverFields as Record<string, string>).title).toBe("Q3 业务复盘汇报");
    expect((coverProj[0].ownStyle.coverFields as Record<string, string>).subtitle).toBe("核心指标与增长策略");

    // S1-c: object.update(coverPage) 对空封面补建 coverLine，且 highlights.afterText 反映更新后的真实标题
    const emptyCoverState = createUniversalState({
      type: "doc",
      content: [
        { type: "coverPage", attrs: { blockId: "b_cov_EMPTY", coverStyle: "classic", accentColor: "#156082", owned: true }, content: [] },
      ],
    });
    const patchedEmpty = executeUdeTransaction(emptyCoverState, {
      operations: [
        {
          op: "object.update",
          targetId: "b_cov_EMPTY",
          attrs: { title: "补建封面主标题", accentColor: "#0F4761" },
        },
      ],
    });
    expect(patchedEmpty.ok).toBe(true);
    if (!patchedEmpty.ok) return;
    expect(patchedEmpty.highlights[0].afterText).toContain("补建封面主标题");
    expect(patchedEmpty.highlights[0].afterText).toContain("#0F4761");

    // S1-d: 严禁静默吞字段——部分未识别字段产出 DOCX_FIELD_REJECTED warning（与 AG diagnosticHint 强提醒同码），全未识别字段直接拒绝
    const partialUnknown = executeUdeTransaction(inserted.nextState, {
      operations: [
        {
          op: "object.update",
          targetId: "b_cov_1",
          attrs: { accentColor: "#1E3A5F", bogusField: "should_warn" },
        },
      ],
    });
    expect(partialUnknown.ok).toBe(true);
    if (!partialUnknown.ok) return;
    expect(partialUnknown.diagnostics?.some((d) => d.code === "DOCX_FIELD_REJECTED" && d.rejectedFields?.includes("bogusField"))).toBe(true);

    const allUnknown = executeUdeTransaction(inserted.nextState, {
      operations: [
        {
          op: "object.update",
          targetId: "b_cov_1",
          attrs: { completelyInvalidKey: "nope" },
        },
      ],
    });
    expect(allUnknown.ok).toBe(false);
    if (!allUnknown.ok) {
      expect(allUnknown.error.reason).toBe("all_fields_rejected");
    }

    // S3 & S4: 表格双 ID 统一寻址 + 默认紧凑顶层投影 + 嵌套展开继承父块 page
    const richState = createUniversalState({
      type: "doc",
      content: [
        { type: "heading", attrs: { blockId: "b_h_1", level: 1 }, content: [{ type: "text", text: "一、总览" }] },
        {
          type: "table",
          attrs: { blockId: "b_x_TBL1", tableId: "b_tbl_TBL1" },
          content: [
            {
              type: "tableRow",
              content: [
                { type: "tableHeader", attrs: { blockId: "b_c_00" }, content: [{ type: "paragraph", attrs: { blockId: "b_p_c00" }, content: [{ type: "text", text: "指标" }] }] },
                { type: "tableHeader", attrs: { blockId: "b_c_01" }, content: [{ type: "paragraph", attrs: { blockId: "b_p_c01" }, content: [{ type: "text", text: "数值" }] }] },
              ],
            },
            {
              type: "tableRow",
              content: [
                { type: "tableCell", attrs: { blockId: "b_c_10" }, content: [{ type: "paragraph", attrs: { blockId: "b_p_c10" }, content: [{ type: "text", text: "收入" }] }] },
                { type: "tableCell", attrs: { blockId: "b_c_11" }, content: [{ type: "paragraph", attrs: { blockId: "b_p_c11" }, content: [{ type: "text", text: "1200万" }] }] },
              ],
            },
          ],
        },
        {
          type: "bulletList",
          attrs: { blockId: "b_ul_1" },
          content: [
            { type: "listItem", attrs: { blockId: "b_li_1" }, content: [{ type: "paragraph", attrs: { blockId: "b_p_li1" }, content: [{ type: "text", text: "要点一" }] }] },
            { type: "listItem", attrs: { blockId: "b_li_2" }, content: [{ type: "paragraph", attrs: { blockId: "b_p_li2" }, content: [{ type: "text", text: "要点二" }] }] },
          ],
        },
      ],
    });

    // S3: overview.tables 暴露 blockId ↔ tableId 映射，且 blocks(blockIds=["b_tbl_TBL1"]) 可直接命中
    const overview = projectDocumentOverview(richState);
    expect(overview.totalBlocks).toBe(3);
    expect(overview.tables).toEqual([{ blockId: "b_x_TBL1", tableId: "b_tbl_TBL1", rows: 2, cols: 2 }]);
    const byTableId = projectBlocksWithDeltaStyle(richState, { blockIds: ["b_tbl_TBL1"] });
    expect(byTableId).toHaveLength(1);
    expect(byTableId[0].blockId).toBe("b_x_TBL1");
    expect(byTableId[0].tableId).toBe("b_tbl_TBL1");
    expect(byTableId[0].tableSummary).toEqual({ rows: 2, cols: 2 });

    // S4: 默认 includeNested=false 仅返回 3 个顶层块，不把表格单元格/列表子项拍平，且省略普通块静态 capabilities
    const layoutMetrics = {
      totalPages: 2,
      blockMetrics: {
        b_h_1: { page: 1, heightPx: 32 },
        b_x_TBL1: { page: 1, heightPx: 140 },
        b_ul_1: { page: 2, heightPx: 80 },
      },
    };
    const topBlocks = projectBlocksWithDeltaStyle(richState, { layoutMetrics });
    expect(topBlocks).toHaveLength(3);
    expect(topBlocks.map((b) => b.blockId)).toEqual(["b_h_1", "b_x_TBL1", "b_ul_1"]);
    expect(topBlocks[0].capabilities).toBeUndefined();
    expect(topBlocks[0].atoms).toBeUndefined();
    expect(topBlocks[1].tableSummary).toEqual({ rows: 2, cols: 2 });
    expect(topBlocks[2].childCount).toBe(2);

    // S4: includeNested=true 时子块全部继承外层顶层块的 page（不再出现 page: undefined/null）
    const nestedBlocks = projectBlocksWithDeltaStyle(richState, { includeNested: true, layoutMetrics });
    expect(nestedBlocks.length).toBeGreaterThan(3);
    const listItemBlock = nestedBlocks.find((b) => b.blockId === "b_p_li1");
    expect(listItemBlock?.page).toBe(2);
    const cellParaBlock = nestedBlocks.find((b) => b.blockId === "b_p_c10");
    expect(cellParaBlock?.page).toBe(1);
  });

  // covers: BR-ED-DATA-003
  it("Wave 2（F2/F5）: 封面导出默认写 <w:titlePg/>；新建表格单 ID 归一（无 b_tbl vs b_x 漂移）；table.format/set_cell/block.format 回执摘要可核验", async () => {
    const { pinUdeOperationIds } = await import("./blockAndObjectOps");
    const { patchDocxFromPmJson } = await import("../docxEngine/pmToDocxPatch");
    const JSZip = (await import("jszip")).default;

    // 1. F5：新建表格在 pinUdeOperationIds + executeUdeTransaction + docx_inspect 全程使用单一稳定 ID（blockId === tableId === b_tbl_*）
    const docState = createUniversalState({
      type: "doc",
      content: [
        { type: "paragraph", attrs: { blockId: "b_p_W2_1" }, content: [{ type: "text", text: "正文段落" }] },
      ],
    });
    const pinnedOps = pinUdeOperationIds(docState.editorState.doc, [
      {
        op: "block.insert",
        position: "append",
        spec: {
          nodeType: "table",
          hasHeaderRow: true,
          rows: [
            ["指标", "Q3 完成", "达成率"],
            ["收入", "1200万", "108%"],
          ],
        },
      },
    ]);
    const insertRes = executeUdeTransaction(docState, { operations: pinnedOps });
    expect(insertRes.ok).toBe(true);
    if (!insertRes.ok) return;
    const insertedId = insertRes.affectedBlockIds[0];
    expect(insertedId).toMatch(/^b_tbl_[0-9A-F]{8}$/);
    expect(insertRes.highlights[0].blockId).toBe(insertedId);

    const inspectedBlocks = projectBlocksWithDeltaStyle(insertRes.nextState);
    const tblProj = inspectedBlocks.find((b) => b.nodeType === "table");
    expect(tblProj?.blockId).toBe(insertedId);
    expect(tblProj?.tableId).toBe(insertedId);

    // 2. F5：使用回执 ID 直接续改 table.format、table.set_cell(cellStyle) 与 block.format，highlights[].afterText 必须输出可核验摘要
    const styleRes = executeUdeTransaction(insertRes.nextState, {
      operations: [
        {
          op: "table.format",
          tableId: insertedId,
          format: { borderStyle: "horizontal", ooxmlColWidthsTwips: [2400, 3200, 3200] },
        },
        {
          op: "table.set_cell",
          tableId: insertedId,
          row: 0,
          col: 0,
          cellStyle: { backgroundColor: "#0F4761", ooxmlVAlign: "center" },
        },
        {
          op: "block.format",
          blockId: "b_p_W2_1",
          style: { textAlign: "center", lineHeight: 1.5 },
        },
      ],
    });
    expect(styleRes.ok).toBe(true);
    if (!styleRes.ok) return;
    expect(styleRes.highlights).toHaveLength(3);
    expect(styleRes.highlights[0].afterText).toContain("borderStyle=horizontal");
    expect(styleRes.highlights[0].afterText).toContain("colWidths=[2400,3200,3200]");
    expect(styleRes.highlights[1].afterText).toContain("backgroundColor=#0F4761");
    expect(styleRes.highlights[2].afterText).toContain("textAlign=center");
    expect(styleRes.highlights[2].afterText).toContain("lineHeight=1.5");

    // 3. F2 导出协同：首块为独立 coverPage 时，patchDocxFromPmJson 自动开启 <w:titlePg/>
    const baseZip = new JSZip();
    baseZip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
    baseZip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
    baseZip.file("word/_rels/document.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`);
    baseZip.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>old</w:t></w:r></w:p><w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>`);
    const baseBytes = await baseZip.generateAsync({ type: "uint8array" });

    const coverPmDoc = {
      type: "doc",
      content: [
        {
          type: "coverPage",
          attrs: { blockId: "b_cov_W2", coverStyle: "classic", accentColor: "#0F4761", breakAfter: true, owned: true },
          content: [
            { type: "coverLine", attrs: { field: "title" }, content: [{ type: "text", text: "Q3 业务复盘汇报" }] },
          ],
        },
        { type: "paragraph", attrs: { blockId: "b_p_W2_BODY" }, content: [{ type: "text", text: "正文第 2 页" }] },
      ],
    };
    const patched = await patchDocxFromPmJson(baseBytes, coverPmDoc);
    const outZip = await JSZip.loadAsync(patched.bytes);
    const outDocXml = await outZip.file("word/document.xml")!.async("string");
    expect(outDocXml).toContain("<w:titlePg/>");

    // W-1 导出一致：若显式关闭 titlePage: false，导出严禁覆写为 <w:titlePg/>
    const patchedExplicitOff = await patchDocxFromPmJson(baseBytes, coverPmDoc, {
      pageSetup: { titlePage: false },
    });
    const outZipOff = await JSZip.loadAsync(patchedExplicitOff.bytes);
    const outDocXmlOff = await outZipOff.file("word/document.xml")!.async("string");
    expect(outDocXmlOff).not.toContain("<w:titlePg/>");

    // W-4 边界锁定：历史导入态表格保留 b_x_<HEX8> + b_tbl_<HEX8> 锚点契约，且 UDE 双向透明寻址
    const importedTableState = createUniversalState({
      type: "doc",
      content: [
        {
          type: "table",
          attrs: { blockId: "b_x_A1B2C3D4", tableId: "b_tbl_A1B2C3D4" },
          content: [
            {
              type: "tableRow",
              content: [
                {
                  type: "tableCell",
                  attrs: { blockId: "b_x_A1B2C3D4_c_0_0" },
                  content: [{ type: "paragraph", attrs: { blockId: "b_p_A1B2C3D4_0" }, content: [{ type: "text", text: "导入格" }] }],
                },
              ],
            },
          ],
        },
      ],
    });
    expect(projectBlocksWithDeltaStyle(importedTableState, { blockIds: ["b_x_A1B2C3D4"] })[0]?.tableId).toBe("b_tbl_A1B2C3D4");
    expect(projectBlocksWithDeltaStyle(importedTableState, { blockIds: ["b_tbl_A1B2C3D4"] })[0]?.blockId).toBe("b_x_A1B2C3D4");
  });

  // covers: BR-ED-DATA-003
  it("Wave 3（P0 F1/F2）: Callout block.format(lineHeight) 下传子段 + 非段落块诚实告警；table.set_cell/table.format 列宽全列同步", () => {
    const state = createUniversalState({
      type: "doc",
      content: [
        {
          type: "callout",
          attrs: { blockId: "b_x_CALL_W3", bgColor: "#EFF6FF", borderColor: "#2563EB" },
          content: [
            { type: "paragraph", attrs: { blockId: "b_p_CALL_1" }, content: [{ type: "text", text: "核心结论" }] },
            { type: "paragraph", attrs: { blockId: "b_p_CALL_2" }, content: [{ type: "text", text: "详细说明段落" }] },
          ],
        },
        {
          type: "horizontalRule",
          attrs: { blockId: "b_x_HR_W3" },
        },
        {
          type: "table",
          attrs: { blockId: "b_tbl_W3", tableId: "b_tbl_W3", ooxmlColWidthsTwips: [3600, 3600, 3255] },
          content: [
            {
              type: "tableRow",
              content: [
                { type: "tableHeader", attrs: { blockId: "b_c_00", colwidth: [240] }, content: [{ type: "paragraph", attrs: { blockId: "b_p_00" }, content: [{ type: "text", text: "指标" }] }] },
                { type: "tableHeader", attrs: { blockId: "b_c_01", colwidth: [240] }, content: [{ type: "paragraph", attrs: { blockId: "b_p_01" }, content: [{ type: "text", text: "说明" }] }] },
                { type: "tableHeader", attrs: { blockId: "b_c_02", colwidth: [217] }, content: [{ type: "paragraph", attrs: { blockId: "b_p_02" }, content: [{ type: "text", text: "数值" }] }] },
              ],
            },
            {
              type: "tableRow",
              content: [
                { type: "tableCell", attrs: { blockId: "b_c_10", colwidth: [240] }, content: [{ type: "paragraph", attrs: { blockId: "b_p_10" }, content: [{ type: "text", text: "营收" }] }] },
                { type: "tableCell", attrs: { blockId: "b_c_11", colwidth: [240] }, content: [{ type: "paragraph", attrs: { blockId: "b_p_11" }, content: [{ type: "text", text: "同比增长 18%" }] }] },
                { type: "tableCell", attrs: { blockId: "b_c_12", colwidth: [217] }, content: [{ type: "paragraph", attrs: { blockId: "b_p_12" }, content: [{ type: "text", text: "1.2亿" }] }] },
              ],
            },
          ],
        },
      ],
    });

    // F1-a: block.format(lineHeight=1.5) 作用在 callout 容器上时，下传到内部所有子 paragraph
    const calloutRes = executeUdeTransaction(state, {
      operations: [
        { op: "block.format", blockId: "b_x_CALL_W3", style: { lineHeight: 1.5, textAlign: "left" } },
      ],
    });
    expect(calloutRes.ok).toBe(true);
    if (!calloutRes.ok) return;
    expect(calloutRes.highlights[0].afterText).toContain("lineHeight=1.5");
    expect(calloutRes.highlights[0].afterText).toContain("2 inner paragraphs");
    const calloutChildren = projectBlocksWithDeltaStyle(calloutRes.nextState, { blockIds: ["b_p_CALL_1", "b_p_CALL_2"] });
    expect(calloutChildren).toHaveLength(2);
    expect(calloutChildren[0].ownStyle.lineHeight).toBe(1.5);
    expect(calloutChildren[1].ownStyle.lineHeight).toBe(1.5);

    // F1-b: block.format 作用在不支持段落样式的 horizontalRule 上时，产出 DOCX_FIELD_REJECTED 诊断告警
    const hrRes = executeUdeTransaction(calloutRes.nextState, {
      operations: [
        { op: "block.format", blockId: "b_x_HR_W3", style: { lineHeight: 1.5 } },
      ],
    });
    expect(hrRes.ok).toBe(true);
    if (!hrRes.ok) return;
    expect(hrRes.diagnostics?.some((d) => d.code === "DOCX_FIELD_REJECTED" && d.targetId === "b_x_HR_W3")).toBe(true);

    // F2: table.set_cell 修改 3 列 colwidth 为 80/215/135（总和 430px）时，同步整列全部行并更新 ooxmlColWidthsTwips
    const shrinkRes = executeUdeTransaction(calloutRes.nextState, {
      operations: [
        { op: "table.set_cell", tableId: "b_tbl_W3", row: 0, col: 0, cellStyle: { colwidth: [80] } },
        { op: "table.set_cell", tableId: "b_tbl_W3", row: 0, col: 1, cellStyle: { colwidth: [215] } },
        { op: "table.set_cell", tableId: "b_tbl_W3", row: 0, col: 2, cellStyle: { colwidth: [135] } },
      ],
    });
    expect(shrinkRes.ok).toBe(true);
    if (!shrinkRes.ok) return;
    const tblNode = shrinkRes.nextState.editorState.doc.child(2);
    expect(tblNode.attrs.ooxmlColWidthsTwips).toEqual([1200, 3225, 2025]);
    // 第 2 行（row=1）单元格也已同步收缩为 [80], [215], [135]
    const row1 = tblNode.child(1);
    expect(row1.child(0).attrs.colwidth).toEqual([80]);
    expect(row1.child(1).attrs.colwidth).toEqual([215]);
    expect(row1.child(2).attrs.colwidth).toEqual([135]);
  });

  // covers: BR-ED-DATA-003
  it("Wave 4（P1 F1）: block.insert(coverPage) 返回的 contentHash 与紧随 docx_inspect 水合后的 contentHash 逐字一致", async () => {
    const relPath = "wave4-f1-cover-hash.draft.docx";
    const { setDocxV2BaseSession, clearDocxV2Session } = await import("../docxEngine/v2SessionStore");
    const { runUdeTransactionOnV2Session, createUniversalStateFromV2Session } = await import("./adapters");
    const { projectEditorDocxOverview } = await import("../services/edUdeBridge");

    clearDocxV2Session(relPath);
    const initialPm = {
      type: "doc",
      content: [
        { type: "paragraph", attrs: { blockId: "b_p_W4_BODY" }, content: [{ type: "text", text: "正文首段" }] },
      ],
    };
    setDocxV2BaseSession(relPath, new Uint8Array([1, 2, 3]), initialPm);

    const tx = runUdeTransactionOnV2Session(relPath, {
      commitMode: "apply",
      operations: [
        {
          op: "block.insert",
          position: "prepend",
          spec: {
            nodeType: "coverPage",
            blockId: "b_cov_W4",
            title: "Q4 战略复盘",
            subtitle: "年度总结",
            accentColor: "#0F4761",
            coverStyle: "classic",
            breakAfter: true,
          },
        },
      ],
    });
    expect(tx.ok).toBe(true);
    if (!tx.ok) return;
    expect(tx.nextState.sideState.sections[0]?.differentFirstPage).toBe(true);
    expect(tx.affectedDomains).toContain("section:0");

    // 紧随其后的 docx_inspect（createUniversalStateFromV2Session / projectEditorDocxOverview）
    // 产出的 contentHash 必须与 block.insert(coverPage) 回执 contentHash 逐字一致
    const hydrated = createUniversalStateFromV2Session(relPath);
    expect(hydrated?.contentHash).toBe(tx.contentHash);
    const overview = projectEditorDocxOverview(relPath);
    expect(overview?.contentHash).toBe(tx.contentHash);

    // 清源第 3 轮 W-1：含封面且用户显式关闭 differentFirstPage: false 时，
    // 普通 block.replace 绝不覆写为 true，且回执 contentHash 与紧邻 docx_inspect 保持一致
    const disableTitlePg = runUdeTransactionOnV2Session(relPath, {
      commitMode: "apply",
      operations: [
        { op: "section.update", sectionIndex: 0, patch: { differentFirstPage: false } },
      ],
    });
    expect(disableTitlePg.ok).toBe(true);
    if (!disableTitlePg.ok) return;
    expect(disableTitlePg.nextState.sideState.sections[0]?.differentFirstPage).toBe(false);

    const bodyEdit = runUdeTransactionOnV2Session(relPath, {
      commitMode: "apply",
      operations: [
        { op: "block.replace", blockId: "b_p_W4_BODY", content: "正文首段（显式保留首页页眉）" },
      ],
    });
    expect(bodyEdit.ok).toBe(true);
    if (!bodyEdit.ok) return;
    expect(bodyEdit.nextState.sideState.sections[0]?.differentFirstPage).toBe(false);
    expect(bodyEdit.affectedDomains).not.toContain("section:0");
    expect(createUniversalStateFromV2Session(relPath)?.contentHash).toBe(bodyEdit.contentHash);
    expect(projectEditorDocxOverview(relPath)?.contentHash).toBe(bodyEdit.contentHash);

    clearDocxV2Session(relPath);
  });

  it("清源 v2（W-1/W-3）: columnChart 目录真源含 chartType 与 specNotes；object.update(shape/callout) 清空 ooxmlNativeSnapshot 后写回不被旧 XML 覆盖", async () => {
    const catalog = (await import("./ude_op_catalog.json")).default;
    const blockDomain = (catalog.domains as Record<string, { specExamples?: Record<string, Record<string, unknown>>; specNotes?: Record<string, string> }>).block;
    expect(blockDomain.specExamples?.columnChart?.chartType).toBe("column");
    expect(blockDomain.specNotes?.columnChart).toContain("series[]");

    const { patchDocxFromPmJson } = await import("../docxEngine/pmToDocxPatch");
    const JSZip = (await import("jszip")).default;

    const staleXml = "<w:p><w:r><w:t>STALE_OLD_SHAPE_XML</w:t></w:r></w:p>";
    const state = createUniversalState({
      type: "doc",
      content: [
        {
          type: "shape",
          attrs: {
            blockId: "b_x_SHP_W3",
            shapeType: "roundRect",
            text: "旧形状文案",
            fillColor: "#EFF6FF",
            strokeColor: "#156082",
            ooxmlOriginalXml: staleXml,
            ooxmlNativeSnapshot: "stale-shape-snapshot-fp",
          },
        },
      ],
    });

    const updated = executeUdeTransaction(state, {
      operations: [
        {
          op: "object.update",
          targetId: "b_x_SHP_W3",
          attrs: { text: "更新后形状文案", fillColor: "#FEF3C7" },
        },
      ],
    });
    expect(updated.ok).toBe(true);
    if (!updated.ok) return;
    const nextShape = updated.nextState.editorState.doc.child(0);
    expect(nextShape.attrs.ooxmlOriginalXml).toBeNull();
    expect(nextShape.attrs.ooxmlNativeSnapshot).toBeNull();

    const baseZip = new JSZip();
    baseZip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
    baseZip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
    baseZip.file("word/_rels/document.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`);
    baseZip.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>init</w:t></w:r></w:p><w:sectPr/></w:body></w:document>`);
    const baseBytes = await baseZip.generateAsync({ type: "uint8array" });

    const patched = await patchDocxFromPmJson(baseBytes, updated.nextState.editorState.doc.toJSON());
    const outZip = await JSZip.loadAsync(patched.bytes);
    const outXml = await outZip.file("word/document.xml")!.async("string");
    expect(outXml).not.toContain("STALE_OLD_SHAPE_XML");
    expect(outXml).toContain("更新后形状文案");
  });

  // covers: BR-ED-DATA-003
  it("Wave 5 F3：docx_inspect(blocks) 为 columnChart / tocBlock / shape 投影可读摘要与 chartSummary，不再返回空 logicalText", () => {
    const state = createUniversalState({
      type: "doc",
      content: [
        {
          type: "columnChart",
          attrs: {
            blockId: "b_x_CHART_F3",
            title: "2026 Q3 各区域营收对比",
            chartType: "column",
            categories: ["华东", "华南", "华北"],
            series: [
              { name: "Q3 实际", values: [120, 95, 80], color: "#156082" },
              { name: "Q3 目标", values: [110, 90, 85], color: "#94A3B8" },
            ],
          },
        },
        {
          type: "tocBlock",
          attrs: {
            blockId: "b_x_TOC_F3",
            tocTitle: "核心目录",
            maxLevel: 2,
            entriesJson: JSON.stringify([{ level: 1, text: "一、总览" }, { level: 2, text: "1.1 营收" }]),
          },
        },
        {
          type: "shape",
          attrs: {
            blockId: "b_x_SHAPE_F3",
            preset: "roundRect",
            text: "关键结论框",
          },
        },
      ],
    });

    const blocks = projectBlocksWithDeltaStyle(state);
    expect(blocks).toHaveLength(3);

    const chart = blocks[0]!;
    expect(chart.nodeType).toBe("columnChart");
    expect(chart.logicalText).toContain("[chart:column]");
    expect(chart.logicalText).toContain("2026 Q3 各区域营收对比");
    expect(chart.logicalText).toContain("华东,华南,华北");
    expect(chart.logicalText).toContain("Q3 实际(#156082)=[120,95,80]");
    expect(chart.chartSummary).toEqual({
      title: "2026 Q3 各区域营收对比",
      chartType: "column",
      categories: ["华东", "华南", "华北"],
      series: [
        { name: "Q3 实际", values: [120, 95, 80], color: "#156082" },
        { name: "Q3 目标", values: [110, 90, 85], color: "#94A3B8" },
      ],
    });

    const toc = blocks[1]!;
    expect(toc.nodeType).toBe("tocBlock");
    expect(toc.logicalText).toBe("[toc] 核心目录 (maxLevel=2, entries=2)");
    expect(toc.chartSummary).toBeUndefined();

    const shape = blocks[2]!;
    expect(shape.nodeType).toBe("shape");
    expect(shape.logicalText).toBe("[shape:roundRect] 关键结论框");
  });

  // covers: BR-ED-DATA-003
  it("table.set_cell colwidth 归一化/拒止/null清除回归：'148px' 归一为 [148] 整列同步，非法值报阻断诊断拒写，null 清整列与 ooxmlColWidthsTwips", async () => {
    const catalog = (await import("./ude_op_catalog.json")).default;
    const tableOps = (catalog.domains as Record<string, { ops: Array<{ op: string; note?: string }> }>).table.ops;
    const setCellOpDoc = tableOps.find((o) => o.op === "table.set_cell");
    expect(setCellOpDoc?.note).toContain("[148]");
    expect(setCellOpDoc?.note).toContain("null");

    const baseState = createUniversalState({
      type: "doc",
      content: [
        {
          type: "table",
          attrs: {
            blockId: "b_tbl_CW_GUARD",
            tableId: "b_tbl_CW_GUARD",
            ooxmlColWidthsTwips: [3000, 3000],
          },
          content: [
            {
              type: "tableRow",
              content: [
                { type: "tableHeader", attrs: { colwidth: [200] }, content: [{ type: "paragraph", attrs: { blockId: "b_p_cw_00" }, content: [{ type: "text", text: "列1" }] }] },
                { type: "tableHeader", attrs: { colwidth: [200] }, content: [{ type: "paragraph", attrs: { blockId: "b_p_cw_01" }, content: [{ type: "text", text: "列2" }] }] },
              ],
            },
            {
              type: "tableRow",
              content: [
                { type: "tableCell", attrs: { colwidth: [200] }, content: [{ type: "paragraph", attrs: { blockId: "b_p_cw_10" }, content: [{ type: "text", text: "A1" }] }] },
                { type: "tableCell", attrs: { colwidth: [200] }, content: [{ type: "paragraph", attrs: { blockId: "b_p_cw_11" }, content: [{ type: "text", text: "B1" }] }] },
              ],
            },
          ],
        },
      ],
    });

    // ① "148px" 归一化为 [148] 并整列同步，不塌陷为 1px；同时验证单数字与下限 >= 24 钳制
    const pxStrRes = executeUdeTransaction(baseState, {
      operations: [
        {
          op: "table.set_cell",
          tableId: "b_tbl_CW_GUARD",
          row: 0,
          col: 0,
          cellStyle: { colwidth: "148px" as unknown as number[] },
        },
      ],
    });
    expect(pxStrRes.ok).toBe(true);
    if (!pxStrRes.ok) return;
    const tblAfterStr = pxStrRes.nextState.editorState.doc.child(0);
    expect(tblAfterStr.child(0).child(0).attrs.colwidth).toEqual([148]);
    expect(tblAfterStr.child(1).child(0).attrs.colwidth).toEqual([148]);
    expect(tblAfterStr.attrs.ooxmlColWidthsTwips).toEqual([2220, 3000]);

    const clampRes = executeUdeTransaction(pxStrRes.nextState, {
      operations: [
        {
          op: "table.set_cell",
          tableId: "b_tbl_CW_GUARD",
          row: 0,
          col: 1,
          cellStyle: { colwidth: ["10px"] as unknown as number[] },
        },
      ],
    });
    expect(clampRes.ok).toBe(true);
    if (!clampRes.ok) return;
    const tblAfterClamp = clampRes.nextState.editorState.doc.child(0);
    expect(tblAfterClamp.child(0).child(1).attrs.colwidth).toEqual([24]);
    expect(tblAfterClamp.child(1).child(1).attrs.colwidth).toEqual([24]);

    // ② 非法值（"auto" / 0 / -10 / {} / []）严格拒止并产出阻断级 hostDiagnostics 错误，跳过脏写
    for (const invalidVal of ["auto", 0, -10, {}, [], ["auto"], [-5]]) {
      const badRes = executeUdeTransaction(pxStrRes.nextState, {
        operations: [
          {
            op: "table.set_cell",
            tableId: "b_tbl_CW_GUARD",
            row: 0,
            col: 0,
            cellStyle: { colwidth: invalidVal as unknown as number[] },
          },
        ],
      });
      expect(badRes.ok).toBe(false);
      if (badRes.ok) continue;
      expect(badRes.error.reason).toBe("invalid_colwidth");
      expect(badRes.diagnostics?.[0]).toMatchObject({
        level: "error",
        code: "INVALID_COLWIDTH",
        op: "table.set_cell",
        targetId: "b_tbl_CW_GUARD",
        rejectedFields: ["colwidth"],
      });
    }

    // ③ colwidth: null 同步清除整列所有行单元格的 colwidth 与表级 ooxmlColWidthsTwips
    const clearRes = executeUdeTransaction(pxStrRes.nextState, {
      operations: [
        {
          op: "table.set_cell",
          tableId: "b_tbl_CW_GUARD",
          row: 0,
          col: 0,
          cellStyle: { colwidth: null },
        },
      ],
    });
    expect(clearRes.ok).toBe(true);
    if (!clearRes.ok) return;
    const tblAfterClear = clearRes.nextState.editorState.doc.child(0);
    expect(tblAfterClear.child(0).child(0).attrs.colwidth).toBeNull();
    expect(tblAfterClear.child(1).child(0).attrs.colwidth).toBeNull();
    expect(tblAfterClear.attrs.ooxmlColWidthsTwips).toBeNull();
  });

  // covers: BR-ED-DATA-003
  // covers: BR-DOC-DATA-002
  it("ED-HF-FIELD-ROUNDTRIP-01：headerFooter.set('第 {PAGE} 页 / 共 {NUMPAGES} 页') → 紧邻水合零 contentHash 漂移 → 保存落盘重开后 docx_inspect 完整读回 {PAGE}/{NUMPAGES}", async () => {
    const { edStore } = await import("../store/edStore");
    const { getDocxV2Session } = await import("../docxEngine/v2SessionStore");
    const { PAGE_MARK, TOTAL_PAGES_MARK } = await import("../docxEngine/types");
    const { restoreHeaderFooterFieldTokens } = await import("./adapters");
    const relPath = "test/ed-hf-field-roundtrip.draft.docx";

    expect(restoreHeaderFooterFieldTokens(`第 ${PAGE_MARK} 页 / 共 ${TOTAL_PAGES_MARK} 页`)).toBe(
      "第 {PAGE} 页 / 共 {NUMPAGES} 页",
    );

    const baseBytes = await buildMinimalRichDocxBytes();
    const parsed = await parseDocx(baseBytes);
    const initialPm = docxModelToPmJson(parsed).doc;
    setDocxV2BaseSession(relPath, baseBytes, initialPm);

    try {
      // 1) 执行 headerFooter.set 写入含 {PAGE}/{NUMPAGES} 的页脚
      const tx = runUdeTransactionOnV2Session(relPath, {
        operations: [
          {
            op: "headerFooter.set",
            kind: "footer",
            sectionIndex: 0,
            slot: "default",
            paragraphs: [{ text: "第 {PAGE} 页 / 共 {NUMPAGES} 页", align: "center" }] as unknown as string[],
            borderRule: "top",
          },
        ],
      });
      expect(tx.ok).toBe(true);
      if (!tx.ok) return;

      // 2) 紧邻重新水合（docx_inspect 路径）：优先消费 v2Session.headerFooterOverrides，文本完整且 contentHash 零漂移
      const inspectedImmediate = getEditorUdeState(relPath)!;
      const immediateFooter = inspectedImmediate.sideState.headersFooters["footer:0:default"];
      expect(immediateFooter).toBeDefined();
      const immediateText = (immediateFooter?.doc.content ?? [])
        .map((p) => (p.content ?? []).map((n) => n.text ?? "").join(""))
        .join("\n");
      expect(immediateText).toBe("第 {PAGE} 页 / 共 {NUMPAGES} 页");
      expect(immediateFooter?.doc.content?.[0]?.attrs?.textAlign).toBe("center");
      expect(immediateFooter?.borderRule).toBe("top");
      expect(inspectedImmediate.contentHash).toBe(tx.contentHash);

      // 3) 落盘写回 .docx，确认 word/footer1.xml 含 <w:fldSimple w:instr=" PAGE "> 与 NUMPAGES 且无剥离
      const v2Sess = getDocxV2Session(relPath)!;
      const patched = await patchDocxFromPmJson(baseBytes, v2Sess.pmDoc ?? initialPm, {
        headerFooterOverrides: v2Sess.headerFooterOverrides,
      });
      const outZip = await JSZip.loadAsync(patched.bytes);
      const footerXml = await outZip.file("word/footer1.xml")!.async("string");
      expect(footerXml).toContain('w:instr=" PAGE "');
      expect(footerXml).toContain('w:instr=" NUMPAGES "');

      // 4) 模拟保存重开（清空 v2Session overrides）：
      //    4a) TS parseDocx 路径（layout.footers.default.text 含 PAGE_MARK / TOTAL_PAGES_MARK）
      clearDocxV2Session(relPath);
      const reopenedParsed = await parseDocx(patched.bytes);
      const reopenedPm = docxModelToPmJson(reopenedParsed).doc;
      setDocxV2BaseSession(relPath, patched.bytes, reopenedPm);
      const reopenedFooterText = reopenedParsed.footerText ?? "";
      expect(reopenedFooterText).toContain(PAGE_MARK);
      expect(reopenedFooterText).toContain(TOTAL_PAGES_MARK);

      edStore.loadDoc(relPath, JSON.stringify(reopenedPm), 2, null, "html", "html");
      edStore.setPageSetup(relPath, {
        layout: {
          schemaVersion: 2,
          sections: [
            {
              index: 0,
              settings: {
                paper: "A4",
                orientation: "portrait",
                marginTop: 25.4,
                marginBottom: 25.4,
                marginLeft: 31.75,
                marginRight: 31.75,
                columns: 1,
                columnGap: 12.7,
                differentFirstPage: false,
                differentOddEven: false,
                headerDistance: 15,
                footerDistance: 17.5,
              },
              headers: { default: null, first: null, even: null },
              footers: {
                default: {
                  part: "word/footer1.xml",
                  text: reopenedFooterText,
                  pageNumber: true,
                  watermark: null,
                  borderRule: true,
                },
                first: null,
                even: null,
              },
            },
          ],
        },
        footerText: "第  页 / 共  页",
        showPageNumber: true,
      } as unknown as import("../services/docService").PageSetupMeta);

      const inspectedAfterReopenText = getEditorUdeState(relPath)!;
      const reopenedFooterFromText = inspectedAfterReopenText.sideState.headersFooters["footer:0:default"];
      const reopenedText1 = (reopenedFooterFromText?.doc.content ?? [])
        .map((p) => (p.content ?? []).map((n) => n.text ?? "").join(""))
        .join("\n");
      expect(reopenedText1).toBe("第 {PAGE} 页 / 共 {NUMPAGES} 页");

      //    4b) Rust open_ooxml_package 路径（layout.footers.default.paragraphs 保留 field: page/totalPages，text 剥离域）
      edStore.setPageSetup(relPath, {
        layout: {
          schemaVersion: 2,
          sections: [
            {
              index: 0,
              settings: {
                paper: "A4",
                orientation: "portrait",
                marginTop: 25.4,
                marginBottom: 25.4,
                marginLeft: 31.75,
                marginRight: 31.75,
                columns: 1,
                columnGap: 12.7,
                differentFirstPage: false,
                differentOddEven: false,
                headerDistance: 15,
                footerDistance: 17.5,
              },
              headers: { default: null, first: null, even: null },
              footers: {
                default: {
                  part: "word/footer1.xml",
                  text: "第  页 / 共  页",
                  pageNumber: true,
                  watermark: null,
                  borderRule: true,
                  paragraphs: [
                    {
                      align: "center",
                      runs: [
                        { text: "第 ", bold: false, italic: false },
                        { text: "", field: "page", bold: false, italic: false },
                        { text: " 页 / 共 ", bold: false, italic: false },
                        { text: "", field: "totalPages", bold: false, italic: false },
                        { text: " 页", bold: false, italic: false },
                      ],
                    },
                  ],
                },
                first: null,
                even: null,
              },
            },
          ],
        },
        footerText: "第  页 / 共  页",
        showPageNumber: true,
      } as unknown as import("../services/docService").PageSetupMeta);

      const inspectedAfterReopenRich = getEditorUdeState(relPath)!;
      const reopenedFooterFromRich = inspectedAfterReopenRich.sideState.headersFooters["footer:0:default"];
      const reopenedText2 = (reopenedFooterFromRich?.doc.content ?? [])
        .map((p) => (p.content ?? []).map((n) => n.text ?? "").join(""))
        .join("\n");
      expect(reopenedText2).toBe("第 {PAGE} 页 / 共 {NUMPAGES} 页");
      expect(reopenedFooterFromRich?.doc.content?.[0]?.attrs?.textAlign).toBe("center");
      expect(reopenedFooterFromRich?.borderRule).toBe("top");

      //    4c) 空覆盖（paragraphs: []）严禁落穿复活旧页眉页脚
      const { recordDocxV2HeaderFooterOverride } = await import("../docxEngine/v2SessionStore");
      recordDocxV2HeaderFooterOverride(relPath, "word/footer1.xml", "footer", []);
      const inspectedAfterEmptyOverride = getEditorUdeState(relPath)!;
      expect(inspectedAfterEmptyOverride.sideState.headersFooters["footer:0:default"]).toBeUndefined();
    } finally {
      clearDocxV2Session(relPath);
      edStore.closeSession(relPath);
    }
  });

  // covers: BR-DOC-DATA-002
  // covers: BR-ED-DATA-001
  it("ED-MATH-UDE-FIX-01（F1/F4）：\\mathcal/\\mathbb/\\mathbf/\\boldsymbol 等字体宏与 \\!/~ 间距转 OMML、UDE 暂存前置预检拒止未知宏、以及建表单 InlineRunSpec 对象不崩 TypeError", async () => {
    const { latexToOmml } = await import("../docxEngine/math");

    // 1) F1: 字体/文本宏与间距命令 OMML 转换
    const complexFormula = String.raw`\mathcal{L}(\boldsymbol{\theta}) = \sigma\!\left(\mathbf{w} + \mathbb{R}\right) + \mathit{a}\:\mathsf{S}\;\mathtt{T}\,\mathfrak{g}\enspace\text{loss}~\textbf{B}\textit{I}\textrm{R}`;
    const omml = latexToOmml(complexFormula);
    expect(omml).toContain('<m:scr m:val="script"/>');
    expect(omml).toContain('<m:sty m:val="bi"/>');
    expect(omml).toContain('<m:sty m:val="b"/>');
    expect(omml).toContain('<m:scr m:val="double-struck"/>');
    expect(omml).toContain('<m:sty m:val="i"/>');
    expect(omml).toContain('<m:scr m:val="sans-serif"/>');
    expect(omml).toContain('<m:scr m:val="monospace"/>');
    expect(omml).toContain('<m:scr m:val="fraktur"/>');
    expect(omml).toContain('<m:t xml:space="preserve">\u00A0</m:t>');
    // 确认 \! 负窄空格无异常且不抛错；嵌套 \mathcal{\mathbf{L}} 严格遵循 ECMA-376 <m:scr> 在 <m:sty> 之前
    expect(latexToOmml(String.raw`\sigma\!\left(x\right)`)).toContain("<m:d>");
    expect(latexToOmml(String.raw`\mathcal{\mathbf{L}}`)).toContain(
      '<m:rPr><m:scr m:val="script"/><m:sty m:val="b"/></m:rPr>',
    );

    const baseState = createUniversalState({
      type: "doc",
      content: [
        { type: "paragraph", attrs: { blockId: "b_p_MATH_BASE" }, content: [{ type: "text", text: "正文锚点" }] },
      ],
    });

    // 2) F1: UDE 暂存 mathBlock（含 \mathcal + \!）通过预检并可无损写回 OOXML
    const insertMathRes = executeUdeTransaction(baseState, {
      operations: [
        {
          op: "block.insert",
          anchorBlockId: "b_p_MATH_BASE",
          position: "after",
          spec: {
            nodeType: "mathBlock",
            latex: String.raw`\mathcal{L} = \sigma\!\left(\mathbf{x}\right)`,
          },
        },
      ],
    });
    expect(insertMathRes.ok).toBe(true);
    if (!insertMathRes.ok) return;

    const baseBytes = await buildMinimalRichDocxBytes();
    const patched = await patchDocxFromPmJson(baseBytes, insertMathRes.nextState.editorState.doc.toJSON());
    const outZip = await JSZip.loadAsync(patched.bytes);
    const outXml = await outZip.file("word/document.xml")!.async("string");
    expect(outXml).toContain('<m:scr m:val="script"/>');

    // 3) F1: 不支持的 LaTeX 宏在 UDE 暂存阶段即被拦截并返回结构化 INVALID_MATH_LATEX 诊断（不拖到保存失败）
    const badBlockMath = executeUdeTransaction(baseState, {
      operations: [
        {
          op: "block.insert",
          anchorBlockId: "b_p_MATH_BASE",
          position: "after",
          spec: { nodeType: "mathBlock", latex: String.raw`\unsupportedmacro{x}` },
        },
      ],
    });
    expect(badBlockMath.ok).toBe(false);
    if (!badBlockMath.ok) {
      expect(badBlockMath.error.reason).toBe("invalid_math_latex");
      expect(badBlockMath.diagnostics?.[0]).toMatchObject({
        level: "error",
        code: "INVALID_MATH_LATEX",
        rejectedFields: ["latex"],
      });
    }

    const badInlineMath = executeUdeTransaction(baseState, {
      operations: [
        {
          op: "span.insert",
          blockId: "b_p_MATH_BASE",
          at: { mode: "offset", offset: 4 },
          content: { kind: "math", latex: String.raw`\unsupportedmacro{y}` },
        },
      ],
    });
    expect(badInlineMath.ok).toBe(false);
    if (!badInlineMath.ok) {
      expect(badInlineMath.error.reason).toBe("invalid_math_latex");
      expect(badInlineMath.diagnostics?.[0]).toMatchObject({
        level: "error",
        code: "INVALID_MATH_LATEX",
        rejectedFields: ["latex"],
      });
    }

    // 4) F4: 建表单元格传入单个 InlineRunSpec 对象（未包数组）与空对象 {}，不抛 TypeError: {} is not iterable
    const tableRes = executeUdeTransaction(baseState, {
      operations: [
        {
          op: "block.insert",
          anchorBlockId: "b_p_MATH_BASE",
          position: "after",
          spec: {
            nodeType: "table",
            hasHeaderRow: true,
            rows: [
              [
                { text: "特征类别", format: { color: "#FFFFFF", bold: true } } as unknown as string,
                {} as unknown as string,
              ],
              ["基础指标", "数值"],
            ],
          },
        },
      ],
    });
    expect(tableRes.ok).toBe(true);
    if (!tableRes.ok) return;
    const insertedTbl = tableRes.nextState.editorState.doc.child(1);
    expect(insertedTbl.type.name).toBe("table");
    const firstHeaderCell = insertedTbl.child(0).child(0);
    expect(firstHeaderCell.textContent).toBe("特征类别");
    const firstTextNode = firstHeaderCell.child(0).child(0);
    expect(firstTextNode.marks.some((m) => m.type.name === "bold")).toBe(true);
    expect(firstTextNode.marks.some((m) => m.type.name === "textStyle" && m.attrs.color === "#FFFFFF")).toBe(true);
    const secondHeaderCell = insertedTbl.child(0).child(1);
    expect(secondHeaderCell.textContent).toBe("");
  });

  // covers: BR-DOC-DATA-002
  // covers: BR-ED-DATA-001
  it("ED-MATH-HASH-FIX-01（F3/F2）：L2 范数公式（\\| / \\big* / \\Vert / \\vert / \\mid / \\langle / \\rangle）OMML 转换与预检，以及活跃编辑器默认属性/TrailingNode 补全后同 docRevision 零假 UDE_STALE_DOCUMENT", async () => {
    const { latexToOmml } = await import("../docxEngine/math");
    const { computeDocContentHash } = await import("./fingerprint");
    const { executeEditorUdeTransaction } = await import("../services/edUdeBridge");

    // 1) F3: L2 范数 + 定界/尺寸修饰命令 OMML 转换
    const l2Formula = String.raw`\mathcal{L}(\mathbf{w}) = \frac{1}{n}\sum_{i=1}^{n}\bigl(y_i - \langle \mathbf{w}, \mathbf{x}_i \rangle\bigr)^2 + \lambda \Bigl\|\mathbf{w}\Bigr\|_2^2 + \biggl\Vert \mathbf{u} \biggr\Vert + \big\vert x \Big\vert + \bigg( a \mid b \Bigg)`;
    const omml = latexToOmml(l2Formula);
    expect(omml).toContain("‖");
    expect(omml).toContain("⟨");
    expect(omml).toContain("⟩");
    expect(omml).toContain("∣");
    expect(omml).toContain("|");

    // 2) F2 Layer 1: computeDocContentHash 对 null/undefined 默认等价 attrs 归一化一致
    const docCompact = {
      type: "doc",
      content: [{ type: "paragraph", attrs: { blockId: "b_p_NORM1" }, content: [{ type: "text", text: "正文" }] }],
    };
    const docWithNullDefaults = {
      type: "doc",
      content: [{ type: "paragraph", attrs: { blockId: "b_p_NORM1", textAlign: null, lineHeight: null, ooxmlOriginalXml: null }, content: [{ type: "text", text: "正文" }] }],
    };
    expect(computeDocContentHash(docCompact)).toBe(computeDocContentHash(docWithNullDefaults));

    // 3) F2 Layer 2: 模拟批次 2 插入 mathBlock（含 L2 范数 \| 与 \big）+ table 后，
    //    活跃编辑器 dispatch 时插件（如 TrailingNode）自动在末尾补空段落导致 liveHash != stagedHash；
    //    紧邻批次 3 携带 stagedHash（next_base）在同 docRevision 下不得误报 UDE_STALE_DOCUMENT，
    //    而发生真实人工编辑后仍严格拦截 STALE_DOCUMENT。
    const relPath = "test/ed-math-hash-f2.draft.docx";
    const baseBytes = await buildMinimalRichDocxBytes();
    const initialPm = {
      type: "doc",
      content: [{ type: "paragraph", attrs: { blockId: "b_p_F2_ROOT" }, content: [{ type: "text", text: "初始段" }] }],
    };
    setDocxV2BaseSession(relPath, baseBytes, initialPm);

    try {
      const schema = createUniversalDocxSchema();
      let liveState = createHeadlessEditorState(initialPm, schema);
      const mockLiveEditor = {
        isDestroyed: false,
        get state() {
          return liveState;
        },
        view: {
          dispatch(tr: import("@tiptap/pm/state").Transaction) {
            liveState = liveState.apply(tr);
            // 模拟 TipTap StarterKit TrailingNode 插件：若末块为 table，自动补尾部空段
            const last = liveState.doc.lastChild;
            if (last && last.type.name === "table") {
              const trailingP = schema.nodes.paragraph.create({ blockId: "b_p_TRAILING_AUTO" });
              liveState = liveState.apply(liveState.tr.insert(liveState.doc.content.size, trailingP));
            }
          },
        },
      } as unknown as import("@tiptap/core").Editor;

      const batch2 = executeEditorUdeTransaction(
        relPath,
        {
          operations: [
            {
              op: "block.insert",
              anchorBlockId: "b_p_F2_ROOT",
              position: "after",
              spec: {
                nodeType: "table",
                hasHeaderRow: true,
                rows: [["指标", "值"], ["L2", "0.01"]],
              },
            },
            {
              op: "block.insert",
              anchorBlockId: "b_p_F2_ROOT",
              position: "after",
              spec: {
                nodeType: "mathBlock",
                latex: String.raw`\lambda \bigl\|\mathbf{w}\bigr\|_2^2`,
              },
            },
          ],
        },
        mockLiveEditor,
      );
      expect(batch2.ok).toBe(true);
      if (!batch2.ok) return;

      // 确认 live editor 确实因 TrailingNode 补段产生了与 staged 不同的实时哈希
      const liveHashAfterBatch2 = computeDocContentHash(
        mockLiveEditor.state.doc,
        batch2.nextState.sideState as unknown as Record<string, unknown>,
      );
      expect(liveHashAfterBatch2).not.toBe(batch2.contentHash);

      // 批次 3 携带批次 2 回执的 nextRevision + staged contentHash（未发生外部编辑）→ 必须通过
      const batch3 = executeEditorUdeTransaction(
        relPath,
        {
          expectedRevision: batch2.nextRevision,
          expectedContentHash: batch2.contentHash,
          operations: [
            {
              op: "span.replace",
              blockId: "b_p_F2_ROOT",
              selector: { mode: "quote", exact: "初始段" },
              replacement: "已续写段",
            },
          ],
        },
        mockLiveEditor,
      );
      expect(batch3.ok).toBe(true);
      if (!batch3.ok) return;

      // 模拟真实人工编辑修改正文（未走 UDE）→ 旧哈希仍必须触发 STALE_DOCUMENT 保护
      liveState = liveState.apply(liveState.tr.insertText("人工改动", 1));
      const staleAttempt = executeEditorUdeTransaction(
        relPath,
        {
          expectedRevision: batch3.nextRevision,
          expectedContentHash: batch3.contentHash,
          operations: [
            {
              op: "span.replace",
              blockId: "b_p_F2_ROOT",
              selector: { mode: "quote", exact: "已续写段" },
              replacement: "应被拒",
            },
          ],
        },
        mockLiveEditor,
      );
      expect(staleAttempt.ok).toBe(false);
      if (!staleAttempt.ok) {
        expect(staleAttempt.error.code).toBe("STALE_DOCUMENT");
      }
    } finally {
      clearDocxV2Session(relPath);
    }
  });
});
