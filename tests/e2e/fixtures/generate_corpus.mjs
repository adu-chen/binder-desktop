#!/usr/bin/env node
/**
 * QA-E2E-PREP-01 -- deterministic multi-format E2E fixture corpus generator.
 *
 * Generates nine real, openable fixtures with zero external heavy dependencies:
 *
 *   standard.docx            OOXML WordprocessingML (styles, heading, table, PNG)
 *   standard.pptx            PresentationML (2 slides, shapes, PNG)
 *   standard.xlsx            SpreadsheetML (3 sheets, formulas + cached values)
 *   self-contained.html      HTML5 with inline CSS/SVG/base64 PNG
 *   mermaid-latex-code.md    Markdown with Mermaid, LaTeX, fenced code, table
 *   large.txt                deterministic plain text, > 1 MiB
 *   minimal.pdf              PDF 1.4 with computed xref offsets, Helvetica text
 *   image.png                96x64 RGB PNG built with zlib + CRC32 chunks
 *   standard.epub            EPUB 3 with STORE'd first `mimetype` entry
 *
 * Determinism contract
 * --------------------
 * No wall clock, randomness, UUID generation, locale formatting, environment
 * values, or filesystem ordering is used in generated content. Every ZIP entry
 * gets the fixed timestamp 2026-01-01T00:00:00Z. XML attribute/entry order is
 * fixed. JSZip 3.10.2 + fixed dates produces deterministic archives.
 *
 * CLI
 * ---
 *   node tests/e2e/fixtures/generate_corpus.mjs [outDir] [--clean] \
 *        [--determinism-check] [--quiet]
 *
 * Default outDir: path.join(os.tmpdir(), 'binder-e2e-corpus').
 *
 * API
 * ---
 *   generateCorpus(outDir, options = {}) ->
 *     { outDir, files: [{ name, size, sha256 }], verification: { ok, checks } }
 *   verifyCorpus(outDir) -> { ok, files, errors }
 *   FIXTURE_NAMES -> frozen array of the nine fixture names
 */

import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const MODULE_PATH = fileURLToPath(import.meta.url);
const MODULE_DIR = path.dirname(MODULE_PATH);
const REPO_ROOT = path.resolve(MODULE_DIR, "..", "..", "..");

const FIXED_ZIP_DATE = new Date("2026-01-01T00:00:00Z");
const FIXED_TIMESTAMP = "2026-01-01T00:00:00Z";
const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const XML_HEADER_PLAIN = '<?xml version="1.0" encoding="UTF-8"?>';

export const FIXTURE_NAMES = Object.freeze([
  "standard.docx",
  "standard.pptx",
  "standard.xlsx",
  "self-contained.html",
  "mermaid-latex-code.md",
  "large.txt",
  "minimal.pdf",
  "image.png",
  "standard.epub",
]);

const MINIMUM_BYTES = Object.freeze({
  "standard.docx": 2 * 1024,
  "standard.pptx": 2 * 1024,
  "standard.xlsx": 2 * 1024,
  "self-contained.html": 500,
  "mermaid-latex-code.md": 500,
  "large.txt": 1024 * 1024,
  "minimal.pdf": 500,
  "image.png": 500,
  "standard.epub": 2 * 1024,
});

const LARGE_TEXT_END_MARKER =
  "=== END OF BINDER E2E CORPUS: large.txt ===";
const LARGE_TEXT_TARGET_BYTES = 1_150_000;

const DOCX_REQUIRED = Object.freeze([
  "[Content_Types].xml",
  "_rels/.rels",
  "word/document.xml",
  "word/styles.xml",
  "word/_rels/document.xml.rels",
  "word/media/image1.png",
  "docProps/core.xml",
  "docProps/app.xml",
]);

const PPTX_REQUIRED = Object.freeze([
  "[Content_Types].xml",
  "_rels/.rels",
  "ppt/presentation.xml",
  "ppt/_rels/presentation.xml.rels",
  "ppt/slides/slide1.xml",
  "ppt/slides/slide2.xml",
  "ppt/slides/_rels/slide1.xml.rels",
  "ppt/slides/_rels/slide2.xml.rels",
  "ppt/slideMasters/slideMaster1.xml",
  "ppt/slideMasters/_rels/slideMaster1.xml.rels",
  "ppt/slideLayouts/slideLayout1.xml",
  "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
  "ppt/theme/theme1.xml",
  "ppt/media/image1.png",
  "docProps/core.xml",
  "docProps/app.xml",
]);

const XLSX_REQUIRED = Object.freeze([
  "[Content_Types].xml",
  "_rels/.rels",
  "xl/workbook.xml",
  "xl/_rels/workbook.xml.rels",
  "xl/worksheets/sheet1.xml",
  "xl/worksheets/sheet2.xml",
  "xl/worksheets/sheet3.xml",
  "xl/styles.xml",
  "xl/sharedStrings.xml",
  "docProps/core.xml",
  "docProps/app.xml",
]);

const EPUB_REQUIRED = Object.freeze([
  "mimetype",
  "META-INF/container.xml",
  "OEBPS/content.opf",
  "OEBPS/nav.xhtml",
  "OEBPS/text/chapter1.xhtml",
  "OEBPS/text/chapter2.xhtml",
  "OEBPS/styles/style.css",
  "OEBPS/images/cover.png",
]);

const ZIP_GENERATE_OPTIONS = Object.freeze({
  type: "nodebuffer",
  compression: "DEFLATE",
  compressionOptions: { level: 6 },
  platform: "UNIX",
});

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------

const XML_ESCAPES = Object.freeze({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
});

/** Escape text for use in XML text nodes and double-quoted attributes. */
function escapeXml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => XML_ESCAPES[ch]);
}

/** SHA-256 hex digest of a Buffer. */
function sha256(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

/** Standard CRC-32 (used by PNG and ZIP). */
function crc32(buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    c = CRC32_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function isMainModule() {
  if (!process.argv[1]) return false;
  return path.resolve(process.argv[1]) === path.resolve(MODULE_PATH);
}

// ---------------------------------------------------------------------------
// PNG generation (zlib deflate + real CRC32 chunks)
// ---------------------------------------------------------------------------

const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);
const PNG_WIDTH = 96;
const PNG_HEIGHT = 64;

function pngChunk(type, data) {
  const typeBuffer = Buffer.from(type, "ascii");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

/** Create one deterministic 96x64 RGB image (gradient + checker blocks). */
function createPngBuffer(width = PNG_WIDTH, height = PNG_HEIGHT) {
  const stride = width * 3 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // filter type 0 (None) for every scanline
    for (let x = 0; x < width; x += 1) {
      const checker = ((x >> 3) + (y >> 3)) % 2 === 0 ? 24 : 0;
      const r = 28 + Math.floor((x * 196) / (width - 1));
      const g = 44 + Math.floor((y * 168) / (height - 1));
      const b = 88 + checker + Math.floor((x * 64) / (width - 1));
      const offset = rowStart + 1 + x * 3;
      raw[offset] = Math.min(255, r);
      raw[offset + 1] = Math.min(255, g);
      raw[offset + 2] = Math.min(255, b);
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: truecolor RGB
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const idat = zlib.deflateSync(raw, {
    level: 9,
    memLevel: 9,
    strategy: zlib.constants.Z_DEFAULT_STRATEGY,
  });

  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

let pngCache = null;
function getPngBuffer() {
  if (pngCache === null) pngCache = createPngBuffer();
  return pngCache;
}

// ---------------------------------------------------------------------------
// ZIP helper
// ---------------------------------------------------------------------------

/**
 * Build a ZIP with fixed dates and stable insertion order.
 * `entries` is [{ name, data, compression? }]; `compression` overrides the
 * archive default for a single entry (used by EPUB's `mimetype`).
 */
async function buildZip(entries) {
  const zip = new JSZip();
  for (const entry of entries) {
    const options = { date: FIXED_ZIP_DATE, createFolders: false };
    if (entry.compression) options.compression = entry.compression;
    zip.file(entry.name, entry.data, options);
  }
  return zip.generateAsync(ZIP_GENERATE_OPTIONS);
}

// ---------------------------------------------------------------------------
// Shared OOXML metadata
// ---------------------------------------------------------------------------

function corePropertiesXml(title) {
  return `${XML_HEADER}
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<dc:title>${escapeXml(title)}</dc:title>
<dc:subject>Binder end-to-end fixture corpus</dc:subject>
<dc:creator>Binder E2E Corpus</dc:creator>
<cp:keywords>binder; e2e; deterministic; fixture</cp:keywords>
<dc:description>Deterministic OOXML fixture generated by tests/e2e/fixtures/generate_corpus.mjs.</dc:description>
<cp:lastModifiedBy>Binder E2E Corpus</cp:lastModifiedBy>
<cp:revision>1</cp:revision>
<dcterms:created xsi:type="dcterms:W3CDTF">${FIXED_TIMESTAMP}</dcterms:created>
<dcterms:modified xsi:type="dcterms:W3CDTF">${FIXED_TIMESTAMP}</dcterms:modified>
</cp:coreProperties>`;
}

const PACKAGE_RELS = `${XML_HEADER}
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`;

const PPTX_PACKAGE_RELS = `${XML_HEADER}
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`;

const XLSX_PACKAGE_RELS = `${XML_HEADER}
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`;

// ---------------------------------------------------------------------------
// DOCX
// ---------------------------------------------------------------------------

const DOCX_CONTENT_TYPES = `${XML_HEADER}
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Default Extension="png" ContentType="image/png"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>`;

const DOCX_APP = `${XML_HEADER}
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">
<Template>Normal.dotm</Template>
<TotalTime>0</TotalTime>
<Pages>1</Pages>
<Words>0</Words>
<Characters>0</Characters>
<Application>Binder E2E Corpus</Application>
<DocSecurity>0</DocSecurity>
<Lines>0</Lines>
<Paragraphs>0</Paragraphs>
<ScaleCrop>false</ScaleCrop>
<Company>Binder</Company>
<LinksUpToDate>false</LinksUpToDate>
<CharactersWithSpaces>0</CharactersWithSpaces>
<SharedDoc>false</SharedDoc>
<HyperlinksChanged>false</HyperlinksChanged>
<AppVersion>16.0000</AppVersion>
</Properties>`;

const DOCX_DOCUMENT_RELS = `${XML_HEADER}
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>
</Relationships>`;

const DOCX_STYLES = `${XML_HEADER}
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults>
<w:rPrDefault>
<w:rPr>
<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/>
<w:sz w:val="22"/>
<w:szCs w:val="22"/>
<w:lang w:val="en-US" w:eastAsia="en-US" w:bidi="ar-SA"/>
</w:rPr>
</w:rPrDefault>
<w:pPrDefault>
<w:pPr>
<w:spacing w:after="120" w:line="276" w:lineRule="auto"/>
</w:pPr>
</w:pPrDefault>
</w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal">
<w:name w:val="Normal"/>
<w:qFormat/>
</w:style>
<w:style w:type="paragraph" w:styleId="Heading1">
<w:name w:val="heading 1"/>
<w:basedOn w:val="Normal"/>
<w:next w:val="Normal"/>
<w:uiPriority w:val="9"/>
<w:qFormat/>
<w:pPr>
<w:keepNext/>
<w:keepLines/>
<w:spacing w:before="480" w:after="120"/>
<w:outlineLvl w:val="0"/>
</w:pPr>
<w:rPr>
<w:rFonts w:ascii="Calibri Light" w:hAnsi="Calibri Light"/>
<w:b/>
<w:color w:val="2F5496"/>
<w:sz w:val="36"/>
<w:szCs w:val="36"/>
</w:rPr>
</w:style>
<w:style w:type="paragraph" w:styleId="Heading2">
<w:name w:val="heading 2"/>
<w:basedOn w:val="Normal"/>
<w:next w:val="Normal"/>
<w:uiPriority w:val="9"/>
<w:qFormat/>
<w:pPr>
<w:keepNext/>
<w:keepLines/>
<w:spacing w:before="320" w:after="100"/>
<w:outlineLvl w:val="1"/>
</w:pPr>
<w:rPr>
<w:rFonts w:ascii="Calibri Light" w:hAnsi="Calibri Light"/>
<w:b/>
<w:color w:val="2F5496"/>
<w:sz w:val="28"/>
<w:szCs w:val="28"/>
</w:rPr>
</w:style>
<w:style w:type="table" w:default="1" w:styleId="TableNormal">
<w:name w:val="Normal Table"/>
<w:uiPriority w:val="99"/>
<w:semiHidden/>
<w:unhideWhenUsed/>
<w:tblPr>
<w:tblInd w:w="0" w:type="dxa"/>
<w:tblCellMar>
<w:top w:w="0" w:type="dxa"/>
<w:left w:w="108" w:type="dxa"/>
<w:bottom w:w="0" w:type="dxa"/>
<w:right w:w="108" w:type="dxa"/>
</w:tblCellMar>
</w:tblPr>
</w:style>
<w:style w:type="table" w:styleId="TableGrid">
<w:name w:val="Table Grid"/>
<w:basedOn w:val="TableNormal"/>
<w:uiPriority w:val="59"/>
<w:tblPr>
<w:tblBorders>
<w:top w:val="single" w:sz="8" w:space="0" w:color="4472C4"/>
<w:left w:val="single" w:sz="8" w:space="0" w:color="4472C4"/>
<w:bottom w:val="single" w:sz="8" w:space="0" w:color="4472C4"/>
<w:right w:val="single" w:sz="8" w:space="0" w:color="4472C4"/>
<w:insideH w:val="single" w:sz="6" w:space="0" w:color="8EAADB"/>
<w:insideV w:val="single" w:sz="6" w:space="0" w:color="8EAADB"/>
</w:tblBorders>
</w:tblPr>
</w:style>
</w:styles>`;

function docxRun(text, options = {}) {
  const properties = [];
  if (options.bold) properties.push("<w:b/>");
  if (options.italic) properties.push("<w:i/>");
  if (options.size) {
    properties.push(`<w:sz w:val="${options.size}"/><w:szCs w:val="${options.size}"/>`);
  }
  const runProperties = properties.length
    ? `<w:rPr>${properties.join("")}</w:rPr>`
    : "";
  return `<w:r>${runProperties}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;
}

function docxParagraph(text, options = {}) {
  const paragraphProperties = [];
  if (options.style) {
    paragraphProperties.push(`<w:pStyle w:val="${escapeXml(options.style)}"/>`);
  }
  if (options.spacing) paragraphProperties.push(options.spacing);
  if (options.align) {
    paragraphProperties.push(`<w:jc w:val="${escapeXml(options.align)}"/>`);
  }
  const pPr = paragraphProperties.length
    ? `<w:pPr>${paragraphProperties.join("")}</w:pPr>`
    : "";
  return `<w:p>${pPr}${docxRun(text, options)}</w:p>`;
}

function docxTableCell(text, isHeader) {
  const shading = isHeader
    ? '<w:shd w:val="clear" w:color="auto" w:fill="D9E2F3"/>'
    : "";
  const runProperties = isHeader ? "<w:rPr><w:b/></w:rPr>" : "";
  return `<w:tc><w:tcPr><w:tcW w:w="2400" w:type="dxa"/>${shading}<w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:spacing w:before="40" w:after="40"/></w:pPr><w:r>${runProperties}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p></w:tc>`;
}

function docxTableRow(cells, isHeader) {
  const rowProperties = isHeader ? "<w:trPr><w:tblHeader/></w:trPr>" : "";
  return `<w:tr>${rowProperties}${cells
    .map((cell) => docxTableCell(cell, isHeader))
    .join("")}</w:tr>`;
}

function docxTable() {
  const rows = [
    ["Quarter", "Revenue (USD)", "Cost (USD)", "Margin"],
    ["Q1", "120,000", "84,000", "30.0%"],
    ["Q2", "135,500", "91,200", "32.7%"],
    ["Q3", "151,250", "99,800", "34.0%"],
    ["Year to date", "406,750", "275,000", "32.4%"],
  ];
  const header = docxTableRow(rows[0], true);
  const body = rows
    .slice(1)
    .map((row) => docxTableRow(row, false))
    .join("");
  return `<w:tbl>
<w:tblPr>
<w:tblStyle w:val="TableGrid"/>
<w:tblW w:w="0" w:type="auto"/>
<w:tblBorders>
<w:top w:val="single" w:sz="8" w:space="0" w:color="4472C4"/>
<w:left w:val="single" w:sz="8" w:space="0" w:color="4472C4"/>
<w:bottom w:val="single" w:sz="8" w:space="0" w:color="4472C4"/>
<w:right w:val="single" w:sz="8" w:space="0" w:color="4472C4"/>
<w:insideH w:val="single" w:sz="6" w:space="0" w:color="8EAADB"/>
<w:insideV w:val="single" w:sz="6" w:space="0" w:color="8EAADB"/>
</w:tblBorders>
<w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="1" w:firstColumn="1" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/>
</w:tblPr>
<w:tblGrid>
<w:gridCol w:w="2400"/>
<w:gridCol w:w="2400"/>
<w:gridCol w:w="2400"/>
<w:gridCol w:w="2400"/>
</w:tblGrid>
${header}
${body}
</w:tbl>`;
}

function docxImageParagraph() {
  // 96x64 px at 9525 EMU/px.
  const cx = 914400;
  const cy = 609600;
  return `<w:p>
<w:pPr><w:jc w:val="center"/><w:spacing w:before="120" w:after="60"/></w:pPr>
<w:r>
<w:drawing>
<wp:inline distT="0" distB="0" distL="0" distR="0">
<wp:extent cx="${cx}" cy="${cy}"/>
<wp:effectExtent l="0" t="0" r="0" b="0"/>
<wp:docPr id="1" name="Binder E2E Image" descr="Deterministic 96x64 RGB PNG"/>
<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>
<a:graphic>
<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
<pic:pic>
<pic:nvPicPr>
<pic:cNvPr id="0" name="image1.png"/>
<pic:cNvPicPr/>
</pic:nvPicPr>
<pic:blipFill>
<a:blip r:embed="rId2"/>
<a:stretch><a:fillRect/></a:stretch>
</pic:blipFill>
<pic:spPr>
<a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>
<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
</pic:spPr>
</pic:pic>
</a:graphicData>
</a:graphic>
</wp:inline>
</w:drawing>
</w:r>
</w:p>`;
}

function buildDocxDocumentXml() {
  return `${XML_HEADER}
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
<w:body>
${docxParagraph("Binder E2E Standard Document", { style: "Heading1" })}
${docxParagraph(
  "This document is a deterministic fixture used by Binder end-to-end tests. It exercises named styles, a heading, body paragraphs, a bordered table, and an embedded PNG image.",
)}
${docxParagraph(
  "Every byte is derived from fixed inputs; no wall clock, random value, or environment-specific path is read while generating this content.",
)}
${docxParagraph("Quarterly summary", { style: "Heading2" })}
${docxParagraph(
  "The table below exercises a header row, explicit cell borders, and several columns of text and numeric content.",
)}
${docxTable()}
${docxParagraph("Embedded image", { style: "Heading2" })}
${docxImageParagraph()}
${docxParagraph(
  "Figure 1: a deterministic 96x64 RGB PNG generated with zlib deflate and CRC32 chunks.",
  { italic: true, size: 18, align: "center", spacing: '<w:spacing w:before="0" w:after="240"/>' },
)}
${docxParagraph("End of document.")}
<w:sectPr>
<w:pgSz w:w="12240" w:h="15840"/>
<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>
<w:cols w:space="720"/>
<w:docGrid w:linePitch="360"/>
</w:sectPr>
</w:body>
</w:document>`;
}

async function buildDocx(png) {
  return buildZip([
    { name: "[Content_Types].xml", data: DOCX_CONTENT_TYPES },
    { name: "_rels/.rels", data: PACKAGE_RELS },
    { name: "word/document.xml", data: buildDocxDocumentXml() },
    { name: "word/styles.xml", data: DOCX_STYLES },
    { name: "word/_rels/document.xml.rels", data: DOCX_DOCUMENT_RELS },
    { name: "word/media/image1.png", data: png },
    { name: "docProps/core.xml", data: corePropertiesXml("Binder E2E Standard Document") },
    { name: "docProps/app.xml", data: DOCX_APP },
  ]);
}

// ---------------------------------------------------------------------------
// PPTX
// ---------------------------------------------------------------------------

const PPTX_CONTENT_TYPES = `${XML_HEADER}
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Default Extension="png" ContentType="image/png"/>
<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
<Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
<Override PartName="/ppt/slides/slide2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>
<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>
<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>`;

const PPTX_APP = `${XML_HEADER}
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">
<TotalTime>0</TotalTime>
<Words>0</Words>
<Application>Binder E2E Corpus</Application>
<PresentationFormat>Widescreen</PresentationFormat>
<Paragraphs>0</Paragraphs>
<Slides>2</Slides>
<Notes>0</Notes>
<HiddenSlides>0</HiddenSlides>
<MMClips>0</MMClips>
<ScaleCrop>false</ScaleCrop>
<Company>Binder</Company>
<LinksUpToDate>false</LinksUpToDate>
<SharedDoc>false</SharedDoc>
<HyperlinksChanged>false</HyperlinksChanged>
<AppVersion>16.0000</AppVersion>
</Properties>`;

const PPTX_PRESENTATION = `${XML_HEADER}
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" saveSubsetFonts="1">
<p:sldMasterIdLst>
<p:sldMasterId id="2147483648" r:id="rId1"/>
</p:sldMasterIdLst>
<p:sldIdLst>
<p:sldId id="256" r:id="rId2"/>
<p:sldId id="257" r:id="rId3"/>
</p:sldIdLst>
<p:sldSz cx="12192000" cy="6858000" type="screen16x9"/>
<p:notesSz cx="6858000" cy="9144000"/>
</p:presentation>`;

const PPTX_PRESENTATION_RELS = `${XML_HEADER}
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide2.xml"/>
</Relationships>`;

const PPTX_THEME = `${XML_HEADER}
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Binder E2E Theme">
<a:themeElements>
<a:clrScheme name="Binder E2E">
<a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1>
<a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>
<a:dk2><a:srgbClr val="44546A"/></a:dk2>
<a:lt2><a:srgbClr val="E7E6E6"/></a:lt2>
<a:accent1><a:srgbClr val="4472C4"/></a:accent1>
<a:accent2><a:srgbClr val="ED7D31"/></a:accent2>
<a:accent3><a:srgbClr val="A5A5A5"/></a:accent3>
<a:accent4><a:srgbClr val="FFC000"/></a:accent4>
<a:accent5><a:srgbClr val="5B9BD5"/></a:accent5>
<a:accent6><a:srgbClr val="70AD47"/></a:accent6>
<a:hlink><a:srgbClr val="0563C1"/></a:hlink>
<a:folHlink><a:srgbClr val="954F72"/></a:folHlink>
</a:clrScheme>
<a:fontScheme name="Binder E2E">
<a:majorFont>
<a:latin typeface="Calibri Light"/>
<a:ea typeface=""/>
<a:cs typeface=""/>
</a:majorFont>
<a:minorFont>
<a:latin typeface="Calibri"/>
<a:ea typeface=""/>
<a:cs typeface=""/>
</a:minorFont>
</a:fontScheme>
<a:fmtScheme name="Binder E2E">
<a:fillStyleLst>
<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
<a:solidFill><a:schemeClr val="phClr"><a:tint val="50000"/><a:satMod val="300000"/></a:schemeClr></a:solidFill>
<a:solidFill><a:schemeClr val="phClr"><a:shade val="50000"/><a:satMod val="200000"/></a:schemeClr></a:solidFill>
</a:fillStyleLst>
<a:lnStyleLst>
<a:ln w="6350" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/><a:miter lim="800000"/></a:ln>
<a:ln w="12700" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/><a:miter lim="800000"/></a:ln>
<a:ln w="19050" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/><a:miter lim="800000"/></a:ln>
</a:lnStyleLst>
<a:effectStyleLst>
<a:effectStyle><a:effectLst/></a:effectStyle>
<a:effectStyle><a:effectLst/></a:effectStyle>
<a:effectStyle><a:effectLst/></a:effectStyle>
</a:effectStyleLst>
<a:bgFillStyleLst>
<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>
<a:solidFill><a:schemeClr val="phClr"><a:tint val="95000"/><a:satMod val="170000"/></a:schemeClr></a:solidFill>
<a:solidFill><a:schemeClr val="phClr"><a:shade val="63000"/><a:satMod val="120000"/></a:schemeClr></a:solidFill>
</a:bgFillStyleLst>
</a:fmtScheme>
</a:themeElements>
<a:objectDefaults/>
<a:extraClrSchemeLst/>
</a:theme>`;

const PPTX_MASTER = `${XML_HEADER}
<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
<p:cSld>
<p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>
<p:spTree>
<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
<p:sp>
<p:nvSpPr><p:cNvPr id="2" name="Title Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
<p:spPr><a:xfrm><a:off x="838200" y="365125"/><a:ext cx="10515600" cy="1325563"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US" dirty="0"/></a:p></p:txBody>
</p:sp>
<p:sp>
<p:nvSpPr><p:cNvPr id="3" name="Body Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr>
<p:spPr><a:xfrm><a:off x="838200" y="1825625"/><a:ext cx="10515600" cy="4351338"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US" dirty="0"/></a:p></p:txBody>
</p:sp>
</p:spTree>
</p:cSld>
<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
<p:sldLayoutIdLst>
<p:sldLayoutId id="2147483649" r:id="rId1"/>
</p:sldLayoutIdLst>
<p:txStyles>
<p:titleStyle><a:lvl1pPr><a:defRPr sz="3200" b="1"/></a:lvl1pPr></p:titleStyle>
<p:bodyStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:bodyStyle>
<p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:otherStyle>
</p:txStyles>
</p:sldMaster>`;

const PPTX_MASTER_RELS = `${XML_HEADER}
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>
</Relationships>`;

const PPTX_LAYOUT = `${XML_HEADER}
<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="obj" preserve="1">
<p:cSld name="Title and Content">
<p:spTree>
<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
<p:sp>
<p:nvSpPr><p:cNvPr id="2" name="Title 1"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
<p:spPr><a:xfrm><a:off x="838200" y="365125"/><a:ext cx="10515600" cy="1325563"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US" dirty="0"/></a:p></p:txBody>
</p:sp>
<p:sp>
<p:nvSpPr><p:cNvPr id="3" name="Content Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr>
<p:spPr><a:xfrm><a:off x="838200" y="1825625"/><a:ext cx="10515600" cy="4351338"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US" dirty="0"/></a:p></p:txBody>
</p:sp>
</p:spTree>
</p:cSld>
<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:sldLayout>`;

const PPTX_LAYOUT_RELS = `${XML_HEADER}
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>
</Relationships>`;

const PPTX_SLIDE1 = `${XML_HEADER}
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
<p:cSld>
<p:spTree>
<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
<p:sp>
<p:nvSpPr><p:cNvPr id="2" name="Title 1"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
<p:spPr><a:xfrm><a:off x="838200" y="365125"/><a:ext cx="10515600" cy="1325563"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" dirty="0"/><a:t>Binder E2E Presentation</a:t></a:r></a:p></p:txBody>
</p:sp>
<p:sp>
<p:nvSpPr><p:cNvPr id="3" name="Content Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr>
<p:spPr><a:xfrm><a:off x="838200" y="1825625"/><a:ext cx="5000000" cy="2600000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:pPr lvl="0"/><a:r><a:rPr lang="en-US" dirty="0"/><a:t>Deterministic PresentationML fixture.</a:t></a:r></a:p><a:p><a:pPr lvl="0"/><a:r><a:rPr lang="en-US" dirty="0"/><a:t>Slide 1 combines a title, body text, a rounded rectangle, and an embedded PNG image.</a:t></a:r></a:p></p:txBody>
</p:sp>
<p:sp>
<p:nvSpPr><p:cNvPr id="4" name="Rounded Rectangle 1"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
<p:spPr><a:xfrm><a:off x="838200" y="5100000"/><a:ext cx="4800000" cy="900000"/></a:xfrm><a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="4472C4"/></a:solidFill><a:ln w="12700"><a:solidFill><a:srgbClr val="2F5597"/></a:solidFill></a:ln></p:spPr>
<p:txBody><a:bodyPr anchor="ctr"/><a:lstStyle/><a:p><a:pPr algn="ctr"/><a:r><a:rPr lang="en-US" sz="1800" b="1" dirty="0"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:latin typeface="Calibri"/></a:rPr><a:t>Rounded Rectangle</a:t></a:r></a:p></p:txBody>
</p:sp>
<p:pic>
<p:nvPicPr><p:cNvPr id="5" name="Picture 1"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>
<p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>
<p:spPr><a:xfrm><a:off x="6500000" y="2100000"/><a:ext cx="4200000" cy="2800000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
</p:pic>
</p:spTree>
</p:cSld>
<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:sld>`;

const PPTX_SLIDE1_RELS = `${XML_HEADER}
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/>
</Relationships>`;

const PPTX_SLIDE2 = `${XML_HEADER}
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
<p:cSld>
<p:spTree>
<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
<p:sp>
<p:nvSpPr><p:cNvPr id="2" name="Title 1"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
<p:spPr><a:xfrm><a:off x="838200" y="365125"/><a:ext cx="10515600" cy="1325563"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" dirty="0"/><a:t>Second Slide</a:t></a:r></a:p></p:txBody>
</p:sp>
<p:sp>
<p:nvSpPr><p:cNvPr id="3" name="Content Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr>
<p:spPr><a:xfrm><a:off x="838200" y="1825625"/><a:ext cx="5000000" cy="2600000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:pPr lvl="0"/><a:r><a:rPr lang="en-US" dirty="0"/><a:t>This slide has a title, body text, and an ellipse shape.</a:t></a:r></a:p><a:p><a:pPr lvl="0"/><a:r><a:rPr lang="en-US" dirty="0"/><a:t>The presentation contains exactly two slides.</a:t></a:r></a:p></p:txBody>
</p:sp>
<p:sp>
<p:nvSpPr><p:cNvPr id="4" name="Ellipse 1"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
<p:spPr><a:xfrm><a:off x="7000000" y="2100000"/><a:ext cx="3500000" cy="2500000"/></a:xfrm><a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="ED7D31"/></a:solidFill><a:ln w="12700"><a:solidFill><a:srgbClr val="C55A11"/></a:solidFill></a:ln></p:spPr>
<p:txBody><a:bodyPr anchor="ctr"/><a:lstStyle/><a:p><a:pPr algn="ctr"/><a:r><a:rPr lang="en-US" sz="1600" b="1" dirty="0"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:latin typeface="Calibri"/></a:rPr><a:t>Ellipse Shape</a:t></a:r></a:p></p:txBody>
</p:sp>
</p:spTree>
</p:cSld>
<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:sld>`;

const PPTX_SLIDE2_RELS = `${XML_HEADER}
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
</Relationships>`;

async function buildPptx(png) {
  return buildZip([
    { name: "[Content_Types].xml", data: PPTX_CONTENT_TYPES },
    { name: "_rels/.rels", data: PPTX_PACKAGE_RELS },
    { name: "ppt/presentation.xml", data: PPTX_PRESENTATION },
    { name: "ppt/_rels/presentation.xml.rels", data: PPTX_PRESENTATION_RELS },
    { name: "ppt/slides/slide1.xml", data: PPTX_SLIDE1 },
    { name: "ppt/slides/slide2.xml", data: PPTX_SLIDE2 },
    { name: "ppt/slides/_rels/slide1.xml.rels", data: PPTX_SLIDE1_RELS },
    { name: "ppt/slides/_rels/slide2.xml.rels", data: PPTX_SLIDE2_RELS },
    { name: "ppt/slideMasters/slideMaster1.xml", data: PPTX_MASTER },
    { name: "ppt/slideMasters/_rels/slideMaster1.xml.rels", data: PPTX_MASTER_RELS },
    { name: "ppt/slideLayouts/slideLayout1.xml", data: PPTX_LAYOUT },
    { name: "ppt/slideLayouts/_rels/slideLayout1.xml.rels", data: PPTX_LAYOUT_RELS },
    { name: "ppt/theme/theme1.xml", data: PPTX_THEME },
    { name: "ppt/media/image1.png", data: png },
    { name: "docProps/core.xml", data: corePropertiesXml("Binder E2E Standard Presentation") },
    { name: "docProps/app.xml", data: PPTX_APP },
  ]);
}

// ---------------------------------------------------------------------------
// XLSX
// ---------------------------------------------------------------------------

const XLSX_CONTENT_TYPES = `${XML_HEADER}
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>
<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>`;

const XLSX_APP = `${XML_HEADER}
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">
<Application>Binder E2E Corpus</Application>
<DocSecurity>0</DocSecurity>
<ScaleCrop>false</ScaleCrop>
<HeadingPairs>
<vt:vector size="2" baseType="variant">
<vt:variant><vt:lpstr>Worksheets</vt:lpstr></vt:variant>
<vt:variant><vt:i4>3</vt:i4></vt:variant>
</vt:vector>
</HeadingPairs>
<TitlesOfParts>
<vt:vector size="3" baseType="lpstr">
<vt:lpstr>Sheet1</vt:lpstr>
<vt:lpstr>Sheet2</vt:lpstr>
<vt:lpstr>Sheet3</vt:lpstr>
</vt:vector>
</TitlesOfParts>
<Company>Binder</Company>
<LinksUpToDate>false</LinksUpToDate>
<SharedDoc>false</SharedDoc>
<HyperlinksChanged>false</HyperlinksChanged>
<AppVersion>16.0300</AppVersion>
</Properties>`;

const XLSX_WORKBOOK_RELS = `${XML_HEADER}
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/>
<Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
<Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>
</Relationships>`;

const XLSX_WORKBOOK = `${XML_HEADER}
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<fileVersion appName="xl" lastEdited="7" lowestEdited="7" rupBuild="191029"/>
<workbookPr defaultThemeVersion="166925"/>
<bookViews>
<workbookView xWindow="0" yWindow="0" windowWidth="24000" windowHeight="12000"/>
</bookViews>
<sheets>
<sheet name="Sheet1" sheetId="1" r:id="rId1"/>
<sheet name="Sheet2" sheetId="2" r:id="rId2"/>
<sheet name="Sheet3" sheetId="3" r:id="rId3"/>
</sheets>
<calcPr calcId="191029"/>
</workbook>`;

const XLSX_STYLES = `${XML_HEADER}
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="0"/>
<fonts count="2">
<font><sz val="11"/><color rgb="FF000000"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="11"/><color rgb="FF000000"/><name val="Calibri"/><family val="2"/></font>
</fonts>
<fills count="3">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFD9E2F3"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="1">
<border><left/><right/><top/><bottom/><diagonal/></border>
</borders>
<cellStyleXfs count="1">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
</cellStyleXfs>
<cellXfs count="3">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
</cellXfs>
<cellStyles count="1">
<cellStyle name="Normal" xfId="0" builtinId="0"/>
</cellStyles>
<dxfs count="0"/>
<tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"/>
</styleSheet>`;

function createSharedStringTable() {
  const values = [];
  const index = new Map();
  let references = 0;
  return {
    add(text) {
      references += 1;
      const key = String(text);
      if (!index.has(key)) {
        index.set(key, values.length);
        values.push(key);
      }
      return index.get(key);
    },
    get references() {
      return references;
    },
    get uniqueCount() {
      return values.length;
    },
    toXml() {
      const items = values
        .map((value) => `<si><t xml:space="preserve">${escapeXml(value)}</t></si>`)
        .join("\n");
      return `${XML_HEADER}
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${references}" uniqueCount="${values.length}">
${items}
</sst>`;
    },
  };
}

function xlsxTextCell(ref, text, sst, style = 0) {
  const index = sst.add(text);
  return `<c r="${ref}" s="${style}" t="s"><v>${index}</v></c>`;
}

function xlsxNumberCell(ref, value, style = 0) {
  return `<c r="${ref}" s="${style}"><v>${value}</v></c>`;
}

function xlsxFormulaCell(ref, formula, cachedValue, style = 0) {
  return `<c r="${ref}" s="${style}"><f>${escapeXml(formula)}</f><v>${cachedValue}</v></c>`;
}

function xlsxRow(rowNumber, cells, spans) {
  const spanAttribute = spans ? ` spans="${spans}"` : "";
  return `<row r="${rowNumber}"${spanAttribute}>${cells.join("")}</row>`;
}

function xlsxWorksheet({ dimension, selected, columns, rows }) {
  const sheetViews = selected
    ? `<sheetViews><sheetView tabSelected="1" workbookViewId="0"><selection activeCell="A1" sqref="A1"/></sheetView></sheetViews>`
    : `<sheetViews><sheetView workbookViewId="0"/></sheetViews>`;
  const cols = columns
    ? `<cols>${columns
        .map(
          (column) =>
            `<col min="${column.min}" max="${column.max}" width="${column.width}" customWidth="1"/>`,
        )
        .join("")}</cols>`
    : "";
  return `${XML_HEADER}
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<dimension ref="${dimension}"/>
${sheetViews}
<sheetFormatPr defaultRowHeight="15"/>
${cols}
<sheetData>
${rows.join("\n")}
</sheetData>
<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>
</worksheet>`;
}

function buildSheet1(sst) {
  return xlsxWorksheet({
    dimension: "A1:D6",
    selected: true,
    columns: [
      { min: 1, max: 1, width: 18 },
      { min: 2, max: 2, width: 10 },
      { min: 3, max: 3, width: 12 },
      { min: 4, max: 4, width: 14 },
    ],
    rows: [
      xlsxRow(
        1,
        [
          xlsxTextCell("A1", "Region", sst, 1),
          xlsxTextCell("B1", "Units", sst, 1),
          xlsxTextCell("C1", "Unit Price", sst, 1),
          xlsxTextCell("D1", "Revenue", sst, 1),
        ],
        "1:4",
      ),
      xlsxRow(
        2,
        [
          xlsxTextCell("A2", "North", sst),
          xlsxNumberCell("B2", 12),
          xlsxNumberCell("C2", "4.5", 2),
          xlsxFormulaCell("D2", "B2*C2", "54", 2),
        ],
        "1:4",
      ),
      xlsxRow(
        3,
        [
          xlsxTextCell("A3", "South", sst),
          xlsxNumberCell("B3", 8),
          xlsxNumberCell("C3", "4.5", 2),
          xlsxFormulaCell("D3", "B3*C3", "36", 2),
        ],
        "1:4",
      ),
      xlsxRow(
        4,
        [
          xlsxTextCell("A4", "East", sst),
          xlsxNumberCell("B4", 20),
          xlsxNumberCell("C4", "3.25", 2),
          xlsxFormulaCell("D4", "B4*C4", "65", 2),
        ],
        "1:4",
      ),
      xlsxRow(
        5,
        [
          xlsxTextCell("A5", "West", sst),
          xlsxNumberCell("B5", 16),
          xlsxNumberCell("C5", "3.25", 2),
          xlsxFormulaCell("D5", "B5*C5", "52", 2),
        ],
        "1:4",
      ),
      xlsxRow(
        6,
        [
          xlsxTextCell("A6", "Total", sst, 1),
          xlsxFormulaCell("B6", "SUM(B2:B5)", "56", 1),
          xlsxTextCell("C6", "", sst),
          xlsxFormulaCell("D6", "SUM(D2:D5)", "207", 1),
        ],
        "1:4",
      ),
    ],
  });
}

function buildSheet2(sst) {
  return xlsxWorksheet({
    dimension: "A1:B7",
    selected: false,
    columns: [
      { min: 1, max: 1, width: 28 },
      { min: 2, max: 2, width: 14 },
    ],
    rows: [
      xlsxRow(
        1,
        [xlsxTextCell("A1", "Metric", sst, 1), xlsxTextCell("B1", "Value", sst, 1)],
        "1:2",
      ),
      xlsxRow(
        2,
        [
          xlsxTextCell("A2", "Sheet1 units", sst),
          xlsxFormulaCell("B2", "SUM(Sheet1!B2:B5)", "56"),
        ],
        "1:2",
      ),
      xlsxRow(
        3,
        [
          xlsxTextCell("A3", "Sheet1 revenue", sst),
          xlsxFormulaCell("B3", "SUM(Sheet1!D2:D5)", "207", 2),
        ],
        "1:2",
      ),
      xlsxRow(
        4,
        [
          xlsxTextCell("A4", "Sheet1 unit price (North)", sst),
          xlsxFormulaCell("B4", "Sheet1!C2", "4.5", 2),
        ],
        "1:2",
      ),
      xlsxRow(
        5,
        [
          xlsxTextCell("A5", "Sheet1 region count", sst),
          xlsxFormulaCell("B5", "COUNTA(Sheet1!A2:A5)", "4"),
        ],
        "1:2",
      ),
      xlsxRow(7, [xlsxTextCell("A7", "Cross-sheet formulas reference Sheet1 by name.", sst)], "1:2"),
    ],
  });
}

function buildSheet3(sst) {
  return xlsxWorksheet({
    dimension: "A1:D7",
    selected: false,
    columns: [
      { min: 1, max: 1, width: 22 },
      { min: 2, max: 2, width: 14 },
      { min: 3, max: 3, width: 14 },
      { min: 4, max: 4, width: 10 },
    ],
    rows: [
      xlsxRow(
        1,
        [
          xlsxTextCell("A1", "Task", sst, 1),
          xlsxTextCell("B1", "Owner", sst, 1),
          xlsxTextCell("C1", "Status", sst, 1),
          xlsxTextCell("D1", "Hours", sst, 1),
        ],
        "1:4",
      ),
      xlsxRow(
        2,
        [
          xlsxTextCell("A2", "Corpus design", sst),
          xlsxTextCell("B2", "Ada", sst),
          xlsxTextCell("C2", "Done", sst),
          xlsxNumberCell("D2", 6),
        ],
        "1:4",
      ),
      xlsxRow(
        3,
        [
          xlsxTextCell("A3", "OOXML fixtures", sst),
          xlsxTextCell("B3", "Grace", sst),
          xlsxTextCell("C3", "Done", sst),
          xlsxNumberCell("D3", 4),
        ],
        "1:4",
      ),
      xlsxRow(
        4,
        [
          xlsxTextCell("A4", "Markdown fixtures", sst),
          xlsxTextCell("B4", "Linus", sst),
          xlsxTextCell("C4", "Done", sst),
          xlsxNumberCell("D4", 5),
        ],
        "1:4",
      ),
      xlsxRow(
        5,
        [
          xlsxTextCell("A5", "Validation harness", sst),
          xlsxTextCell("B5", "Margaret", sst),
          xlsxTextCell("C5", "In progress", sst),
          xlsxNumberCell("D5", 3),
        ],
        "1:4",
      ),
      xlsxRow(
        6,
        [
          xlsxTextCell("A6", "Documentation", sst),
          xlsxTextCell("B6", "Barbara", sst),
          xlsxTextCell("C6", "Done", sst),
          xlsxNumberCell("D6", 8),
        ],
        "1:4",
      ),
      xlsxRow(
        7,
        [
          xlsxTextCell("A7", "Total", sst, 1),
          xlsxTextCell("B7", "", sst),
          xlsxTextCell("C7", "", sst),
          xlsxFormulaCell("D7", "SUM(D2:D6)", "26", 1),
        ],
        "1:4",
      ),
    ],
  });
}

async function buildXlsx() {
  const sst = createSharedStringTable();
  const sheet1 = buildSheet1(sst);
  const sheet2 = buildSheet2(sst);
  const sheet3 = buildSheet3(sst);
  const sharedStrings = sst.toXml();
  return buildZip([
    { name: "[Content_Types].xml", data: XLSX_CONTENT_TYPES },
    { name: "_rels/.rels", data: XLSX_PACKAGE_RELS },
    { name: "xl/workbook.xml", data: XLSX_WORKBOOK },
    { name: "xl/_rels/workbook.xml.rels", data: XLSX_WORKBOOK_RELS },
    { name: "xl/worksheets/sheet1.xml", data: sheet1 },
    { name: "xl/worksheets/sheet2.xml", data: sheet2 },
    { name: "xl/worksheets/sheet3.xml", data: sheet3 },
    { name: "xl/styles.xml", data: XLSX_STYLES },
    { name: "xl/sharedStrings.xml", data: sharedStrings },
    { name: "docProps/core.xml", data: corePropertiesXml("Binder E2E Standard Workbook") },
    { name: "docProps/app.xml", data: XLSX_APP },
  ]);
}

// ---------------------------------------------------------------------------
// Self-contained HTML
// ---------------------------------------------------------------------------

function buildHtml(png) {
  const pngBase64 = png.toString("base64");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Binder E2E Corpus (fixed 2026-01-01)">
<title>Binder E2E Self-Contained Document</title>
<style>
:root {
  color-scheme: light;
  --ink: #172033;
  --muted: #52617a;
  --accent: #2f5597;
  --line: #c7d2e4;
  --surface: #f6f8fc;
}
* { box-sizing: border-box; }
body {
  margin: 0;
  padding: 2.5rem 1.25rem;
  background: var(--surface);
  color: var(--ink);
  font: 16px/1.6 Georgia, "Times New Roman", serif;
}
main {
  max-width: 56rem;
  margin: 0 auto;
  padding: 2rem;
  background: #ffffff;
  border: 1px solid var(--line);
  border-radius: 0.75rem;
}
h1, h2 { font-family: "Helvetica Neue", Arial, sans-serif; color: var(--accent); line-height: 1.2; }
h1 { margin-top: 0; font-size: 2rem; }
h2 { margin-top: 2rem; font-size: 1.3rem; border-bottom: 1px solid var(--line); padding-bottom: 0.35rem; }
p { margin: 0.75rem 0; }
figure { margin: 1.25rem 0; padding: 1rem; background: var(--surface); border: 1px solid var(--line); text-align: center; }
figure img { image-rendering: pixelated; max-width: 100%; height: auto; }
figcaption { margin-top: 0.5rem; color: var(--muted); font-size: 0.9rem; }
svg { display: block; margin: 1rem auto; max-width: 100%; height: auto; }
table { width: 100%; border-collapse: collapse; margin: 1rem 0; font-family: "Helvetica Neue", Arial, sans-serif; font-size: 0.95rem; }
caption { caption-side: top; text-align: left; font-weight: 700; padding-bottom: 0.5rem; }
th, td { border: 1px solid var(--line); padding: 0.5rem 0.65rem; text-align: left; }
thead th { background: #d9e2f3; }
tbody tr:nth-child(even) { background: #f9fbff; }
.note { color: var(--muted); font-size: 0.9rem; }
</style>
</head>
<body>
<main>
<h1>Binder E2E Self-Contained Document</h1>
<p>This file is a deterministic HTML5 fixture. All styling lives in the inline <code>&lt;style&gt;</code> block, the illustration is inline SVG, and the bitmap below is a base64 data URI. The document makes no external requests.</p>
<h2>Inline SVG illustration</h2>
<svg width="420" height="120" viewBox="0 0 420 120" role="img" aria-labelledby="svg-title svg-desc">
<title id="svg-title">Binder pipeline diagram</title>
<desc id="svg-desc">A deterministic diagram with three rounded rectangles and two arrows.</desc>
<rect x="0" y="0" width="420" height="120" rx="12" fill="#eef3fb"/>
<rect x="24" y="36" width="100" height="48" rx="10" fill="#2f5597"/>
<text x="74" y="65" fill="#ffffff" font-family="Helvetica, Arial, sans-serif" font-size="15" text-anchor="middle">Source</text>
<rect x="160" y="36" width="100" height="48" rx="10" fill="#4472c4"/>
<text x="210" y="65" fill="#ffffff" font-family="Helvetica, Arial, sans-serif" font-size="15" text-anchor="middle">Render</text>
<rect x="296" y="36" width="100" height="48" rx="10" fill="#2f5597"/>
<text x="346" y="65" fill="#ffffff" font-family="Helvetica, Arial, sans-serif" font-size="15" text-anchor="middle">Export</text>
<path d="M128 60 H152" stroke="#172033" stroke-width="2" marker-end="url(#arrow)"/>
<path d="M264 60 H288" stroke="#172033" stroke-width="2" marker-end="url(#arrow)"/>
<defs>
<marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
<path d="M 0 0 L 10 5 L 0 10 z" fill="#172033"/>
</marker>
</defs>
</svg>
<h2>Embedded PNG</h2>
<figure>
<img src="data:image/png;base64,${pngBase64}" width="96" height="64" alt="Deterministic 96 by 64 RGB gradient with checker blocks">
<figcaption>Generated with zlib deflate and hand-computed CRC32 chunks. The same bytes are embedded in the DOCX, PPTX, and EPUB fixtures.</figcaption>
</figure>
<h2>Fixture matrix</h2>
<table>
<caption>Formats covered by the deterministic corpus</caption>
<thead>
<tr><th scope="col">Fixture</th><th scope="col">Family</th><th scope="col">Key feature</th></tr>
</thead>
<tbody>
<tr><td>standard.docx</td><td>OOXML</td><td>Styles, table, embedded image</td></tr>
<tr><td>standard.pptx</td><td>OOXML</td><td>Two slides, shapes, embedded image</td></tr>
<tr><td>standard.xlsx</td><td>OOXML</td><td>Three sheets, formulas with cached values</td></tr>
<tr><td>standard.epub</td><td>EPUB 3</td><td>Stored mimetype, nav document, cover image</td></tr>
</tbody>
</table>
<p class="note">Fixed content: no timestamps beyond 2026-01-01, no random identifiers, no external URLs.</p>
</main>
</body>
</html>
`;
}

// ---------------------------------------------------------------------------
// Markdown (Mermaid + LaTeX + fenced code + table)
// ---------------------------------------------------------------------------

function buildMarkdown() {
  const lines = [
    "# Binder E2E Markdown Fixture",
    "",
    "This deterministic Markdown document exercises Mermaid, inline and display LaTeX, fenced code blocks in two languages, and a GFM table.",
    "",
    "## Mermaid diagram",
    "",
    "```mermaid",
    "flowchart TD",
    "    A[Markdown source] --> B[Parse fenced blocks]",
    "    B --> C[Mermaid diagram]",
    "    B --> D[LaTeX math]",
    "    B --> E[Code highlighting]",
    "    C --> F[Deterministic corpus]",
    "    D --> F",
    "    E --> F",
    "```",
    "",
    "## Inline and display math",
    "",
    "Mass-energy equivalence is written inline as $E = mc^2$, and the identity $\\alpha + \\beta = \\gamma$ stays inside a sentence.",
    "",
    "A display block checks that delimiters spanning multiple lines are preserved:",
    "",
    "$$",
    "\\int_0^1 x^2 \\, dx = \\frac{1}{3}",
    "$$",
    "",
    "## JavaScript sample",
    "",
    "```javascript",
    "// Deterministic line hashing for fixture manifests.",
    "import { createHash } from \"node:crypto\";",
    "",
    "export function digest(buffer) {",
    "  return createHash(\"sha256\").update(buffer).digest(\"hex\");",
    "}",
    "```",
    "",
    "## Python sample",
    "",
    "```python",
    "from pathlib import Path",
    "",
    "def fixture_sizes(directory: str) -> dict[str, int]:",
    "    root = Path(directory)",
    "    return {p.name: p.stat().st_size for p in sorted(root.iterdir()) if p.is_file()}",
    "```",
    "",
    "## Fixture table",
    "",
    "| Fixture | Format | Deterministic |",
    "| --- | --- | --- |",
    "| standard.docx | WordprocessingML | yes |",
    "| standard.pptx | PresentationML | yes |",
    "| standard.xlsx | SpreadsheetML | yes |",
    "| standard.epub | EPUB 3 | yes |",
    "",
    "## Closing",
    "",
    "Every fenced block above is part of one fixed source string. The fixture ends with this sentence.",
    "",
  ];
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Large deterministic text
// ---------------------------------------------------------------------------

function buildLargeText() {
  const topics = [
    "deterministic output and stable hashes",
    "zip entry ordering and fixed timestamps",
    "OOXML relationship identifiers",
    "cross-sheet formula cached values",
    "PNG scanline filtering and CRC32 chunks",
    "EPUB stored mimetype requirements",
    "PDF xref offsets computed from bytes",
    "Markdown fenced blocks and math delimiters",
  ];
  const lines = [
    "BINDER E2E CORPUS -- LARGE TEXT FIXTURE",
    "Fixture id: binder-e2e-large-v1",
    "Encoding: UTF-8, LF line endings",
    "Fixed generation timestamp: 2026-01-01T00:00:00Z",
    `Documented minimum size: strictly greater than ${1024 * 1024} bytes (1 MiB)`,
    "",
    "This file is generated from fixed loops only. It contains no random content,",
    "no locale-dependent formatting, and no timestamps beyond the fixed value above.",
    "",
  ];

  let lineNumber = 0;
  for (let section = 1; section <= 12; section += 1) {
    const topic = topics[(section - 1) % topics.length];
    lines.push(
      `=== SECTION ${String(section).padStart(2, "0")}: ${topic.toUpperCase()} ===`,
    );
    lines.push("");
    for (let lineInSection = 1; lineInSection <= 1000; lineInSection += 1) {
      lineNumber += 1;
      const subject = topics[(section + lineInSection) % topics.length];
      lines.push(
        `[${String(lineNumber).padStart(6, "0")}] Section ${String(section).padStart(2, "0")}, line ${String(lineInSection).padStart(4, "0")}: the corpus remains deterministic while covering ${subject}.`,
      );
    }
    lines.push("");
  }

  let paddingLine = 0;
  while (Buffer.byteLength(`${lines.join("\n")}\n`, "utf8") <= LARGE_TEXT_TARGET_BYTES) {
    paddingLine += 1;
    lines.push(
      `[PAD ${String(paddingLine).padStart(6, "0")}] Deterministic padding keeps large.txt comfortably above one mebibyte.`,
    );
  }
  lines.push("");
  lines.push(LARGE_TEXT_END_MARKER);
  return `${lines.join("\n")}\n`;
}

// ---------------------------------------------------------------------------
// PDF 1.4 with computed xref offsets
// ---------------------------------------------------------------------------

function buildPdf() {
  const content = [
    "q",
    "0.10 0.25 0.50 RG",
    "2.5 w",
    "72 500 468 180 re",
    "S",
    "Q",
    "BT",
    "/F1 26 Tf",
    "1 0 0 1 90 720 Tm",
    "(Binder E2E Minimal PDF) Tj",
    "ET",
    "BT",
    "/F2 14 Tf",
    "1 0 0 1 90 640 Tm",
    "(PDF 1.4 fixture with Helvetica text and a vector rectangle.) Tj",
    "0 -24 Td",
    "(All xref offsets are computed from actual byte positions.) Tj",
    "0 -24 Td",
    "(Fixed metadata date: 2026-01-01T00:00:00Z) Tj",
    "ET",
    "BT",
    "/F1 10 Tf",
    "1 0 0 1 72 90 Tm",
    "(Generated by tests/e2e/fixtures/generate_corpus.mjs) Tj",
    "ET",
    "",
  ].join("\n");

  const objects = new Map();
  objects.set(1, "<< /Type /Catalog /Pages 2 0 R >>");
  objects.set(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  objects.set(
    3,
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>",
  );
  objects.set(
    4,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
  );
  objects.set(
    5,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
  );
  objects.set(
    6,
    `<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}endstream`,
  );
  objects.set(
    7,
    "<< /Title (Binder E2E Minimal PDF) /Author (Binder E2E Corpus) /Subject (Deterministic PDF fixture) /Creator (Binder E2E Corpus Generator) /Producer (Binder E2E Corpus Generator) /CreationDate (D:20260101000000Z) /ModDate (D:20260101000000Z) >>",
  );

  let pdf = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
  const offsets = new Map();

  for (let objectNumber = 1; objectNumber <= 7; objectNumber += 1) {
    offsets.set(objectNumber, Buffer.byteLength(pdf, "latin1"));
    pdf += `${objectNumber} 0 obj\n${objects.get(objectNumber)}\nendobj\n`;
  }

  const xrefOffset = Buffer.byteLength(pdf, "latin1");
  pdf += "xref\n0 8\n";
  pdf += "0000000000 65535 f \n";
  for (let objectNumber = 1; objectNumber <= 7; objectNumber += 1) {
    pdf += `${String(offsets.get(objectNumber)).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size 8 /Root 1 0 R /Info 7 0 R /ID [<8f14e45fceea4e3f9a672b7f7e3f6d21><8f14e45fceea4e3f9a672b7f7e3f6d21>] >>\n`;
  pdf += `startxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(pdf, "latin1");
}

// ---------------------------------------------------------------------------
// EPUB 3
// ---------------------------------------------------------------------------

const EPUB_CONTAINER = `${XML_HEADER_PLAIN}
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles>
<rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
</rootfiles>
</container>`;

const EPUB_CONTENT_OPF = `${XML_HEADER_PLAIN}
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id" xml:lang="en">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="pub-id">urn:uuid:8f14e45f-ceea-4e3f-9a67-2b7f7e3f6d21</dc:identifier>
<dc:title>Binder E2E Standard EPUB</dc:title>
<dc:language>en</dc:language>
<dc:creator>Binder E2E Corpus</dc:creator>
<dc:description>A deterministic EPUB 3 fixture with two chapters and a cover image.</dc:description>
<dc:publisher>Binder</dc:publisher>
<meta property="dcterms:modified">${FIXED_TIMESTAMP}</meta>
</metadata>
<manifest>
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
<item id="chapter1" href="text/chapter1.xhtml" media-type="application/xhtml+xml"/>
<item id="chapter2" href="text/chapter2.xhtml" media-type="application/xhtml+xml"/>
<item id="style" href="styles/style.css" media-type="text/css"/>
<item id="cover-image" href="images/cover.png" media-type="image/png" properties="cover-image"/>
</manifest>
<spine>
<itemref idref="chapter1"/>
<itemref idref="chapter2"/>
</spine>
</package>`;

const EPUB_NAV = `${XML_HEADER_PLAIN}
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="en" lang="en">
<head>
<meta charset="utf-8"/>
<title>Contents</title>
<link rel="stylesheet" type="text/css" href="styles/style.css"/>
</head>
<body>
<nav epub:type="toc" id="toc">
<h1>Contents</h1>
<ol>
<li><a href="text/chapter1.xhtml">Chapter 1: Deterministic Documents</a></li>
<li><a href="text/chapter2.xhtml">Chapter 2: Validation and Evidence</a></li>
</ol>
</nav>
<nav epub:type="landmarks" id="landmarks" hidden="hidden">
<ol>
<li><a epub:type="bodymatter" href="text/chapter1.xhtml">Start of content</a></li>
</ol>
</nav>
</body>
</html>`;

const EPUB_CHAPTER1 = `${XML_HEADER_PLAIN}
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="en" lang="en">
<head>
<meta charset="utf-8"/>
<title>Chapter 1: Deterministic Documents</title>
<link rel="stylesheet" type="text/css" href="../styles/style.css"/>
</head>
<body>
<section epub:type="chapter" id="chapter1">
<h1>Chapter 1: Deterministic Documents</h1>
<p>This EPUB is generated from fixed strings. Its identifier, modification date, manifest order, and cover image are constants, so two runs produce byte-identical archives.</p>
<figure>
<img src="../images/cover.png" alt="Deterministic 96 by 64 RGB gradient with checker blocks" width="96" height="64"/>
<figcaption>The cover image is the same PNG bytes embedded in the DOCX and PPTX fixtures.</figcaption>
</figure>
<h2>Why fixed bytes matter</h2>
<p>A byte-identical fixture lets end-to-end tests compare exported documents without hiding real regressions behind tolerated diffs. The corpus exposes structure: XHTML chapters, a navigation document, a CSS stylesheet, and a raster cover.</p>
<blockquote>
<p>The archive must place <code>mimetype</code> first and store it without compression.</p>
</blockquote>
</section>
</body>
</html>`;

const EPUB_CHAPTER2 = `${XML_HEADER_PLAIN}
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="en" lang="en">
<head>
<meta charset="utf-8"/>
<title>Chapter 2: Validation and Evidence</title>
<link rel="stylesheet" type="text/css" href="../styles/style.css"/>
</head>
<body>
<section epub:type="chapter" id="chapter2">
<h1>Chapter 2: Validation and Evidence</h1>
<p>Verification inspects the raw ZIP bytes, loads entries through JSZip with CRC checking, and asserts that every XML part is well formed at the declaration level.</p>
<table>
<caption>Checks applied to this fixture</caption>
<thead>
<tr><th scope="col">Check</th><th scope="col">Expectation</th></tr>
</thead>
<tbody>
<tr><td>Container</td><td><code>META-INF/container.xml</code> points at the package document</td></tr>
<tr><td>Mimetype</td><td>First local header, compression method 0, exact payload</td></tr>
<tr><td>Package</td><td>Identifier, title, language, modified date, manifest, spine</td></tr>
<tr><td>Navigation</td><td>EPUB 3 nav document links both chapters</td></tr>
</tbody>
</table>
<h2>Closing note</h2>
<p>The fixture ends here and contains no external references.</p>
</section>
</body>
</html>`;

const EPUB_STYLE = `@charset "UTF-8";

:root {
  color-scheme: light;
}

body {
  margin: 0 auto;
  max-width: 38rem;
  padding: 2rem 1.25rem;
  color: #172033;
  background: #ffffff;
  font-family: Georgia, "Times New Roman", serif;
  line-height: 1.65;
}

h1,
h2 {
  color: #2f5597;
  font-family: "Helvetica Neue", Arial, sans-serif;
  line-height: 1.2;
}

h1 {
  font-size: 1.8rem;
}

h2 {
  margin-top: 2rem;
  font-size: 1.2rem;
}

figure {
  margin: 1.5rem 0;
  padding: 1rem;
  border: 1px solid #c7d2e4;
  text-align: center;
}

figure img {
  max-width: 100%;
  height: auto;
}

figcaption {
  margin-top: 0.5rem;
  color: #52617a;
  font-size: 0.85rem;
}

table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.95rem;
}

caption {
  text-align: left;
  font-weight: 700;
  padding-bottom: 0.5rem;
}

th,
td {
  border: 1px solid #c7d2e4;
  padding: 0.5rem;
  text-align: left;
}

blockquote {
  margin-left: 0;
  padding-left: 1rem;
  border-left: 3px solid #4472c4;
  color: #52617a;
}

code {
  font-family: "SFMono-Regular", Consolas, monospace;
  font-size: 0.9em;
}
`;

async function buildEpub(png) {
  return buildZip([
    {
      name: "mimetype",
      data: "application/epub+zip",
      compression: "STORE",
    },
    { name: "META-INF/container.xml", data: EPUB_CONTAINER },
    { name: "OEBPS/content.opf", data: EPUB_CONTENT_OPF },
    { name: "OEBPS/nav.xhtml", data: EPUB_NAV },
    { name: "OEBPS/text/chapter1.xhtml", data: EPUB_CHAPTER1 },
    { name: "OEBPS/text/chapter2.xhtml", data: EPUB_CHAPTER2 },
    { name: "OEBPS/styles/style.css", data: EPUB_STYLE },
    { name: "OEBPS/images/cover.png", data: png },
  ]);
}

// ---------------------------------------------------------------------------
// Artifact assembly
// ---------------------------------------------------------------------------

async function buildArtifacts() {
  const png = getPngBuffer();
  const docx = await buildDocx(png);
  const pptx = await buildPptx(png);
  const xlsx = await buildXlsx();
  const epub = await buildEpub(png);
  const artifacts = new Map([
    ["standard.docx", docx],
    ["standard.pptx", pptx],
    ["standard.xlsx", xlsx],
    ["self-contained.html", Buffer.from(buildHtml(png), "utf8")],
    ["mermaid-latex-code.md", Buffer.from(buildMarkdown(), "utf8")],
    ["large.txt", Buffer.from(buildLargeText(), "utf8")],
    ["minimal.pdf", buildPdf()],
    ["image.png", png],
    ["standard.epub", epub],
  ]);
  return FIXTURE_NAMES.map((name) => ({ name, data: artifacts.get(name) }));
}

async function writeCorpusFiles(outDir) {
  const artifacts = await buildArtifacts();
  await fs.mkdir(outDir, { recursive: true });
  for (const artifact of artifacts) {
    await fs.writeFile(path.join(outDir, artifact.name), artifact.data);
  }
  return artifacts;
}

async function collectFileInfos(outDir) {
  const files = [];
  for (const name of FIXTURE_NAMES) {
    const data = await fs.readFile(path.join(outDir, name));
    files.push({ name, size: data.length, sha256: sha256(data) });
  }
  return files;
}

// ---------------------------------------------------------------------------
// Verification helpers
// ---------------------------------------------------------------------------

function parsePng(buffer) {
  if (buffer.length < 20) throw new Error("PNG is too short");
  if (!buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error("PNG signature mismatch");
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let sawIhdr = false;
  let sawIend = false;
  const chunks = [];
  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    if (offset + 12 + length > buffer.length) {
      throw new Error("PNG chunk overruns the buffer");
    }
    const type = buffer.toString("ascii", offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    const storedCrc = buffer.readUInt32BE(offset + 8 + length);
    const computedCrc = crc32(buffer.subarray(offset + 4, offset + 8 + length));
    if (storedCrc !== computedCrc) {
      throw new Error(`PNG ${type} chunk CRC mismatch`);
    }
    chunks.push(type);
    if (type === "IHDR") {
      if (length !== 13) throw new Error("PNG IHDR has an invalid length");
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      sawIhdr = true;
    }
    offset += 12 + length;
    if (type === "IEND") {
      if (length !== 0) throw new Error("PNG IEND must be empty");
      sawIend = true;
      break;
    }
  }
  if (!sawIhdr) throw new Error("PNG is missing IHDR");
  if (width <= 0 || height <= 0) throw new Error("PNG dimensions must be positive");
  if (!sawIend) throw new Error("PNG is missing IEND");
  if (offset !== buffer.length) throw new Error("PNG has trailing bytes after IEND");
  return { width, height, chunks };
}

function inspectEpubMimetype(buffer) {
  if (buffer.length < 30) throw new Error("EPUB is too short");
  if (buffer.readUInt32BE(0) !== 0x504b0304) {
    throw new Error("EPUB does not start with a ZIP local file header");
  }
  const method = buffer.readUInt16LE(8);
  const storedCrc = buffer.readUInt32LE(14);
  const compressedSize = buffer.readUInt32LE(18);
  const uncompressedSize = buffer.readUInt32LE(22);
  const nameLength = buffer.readUInt16LE(26);
  const extraLength = buffer.readUInt16LE(28);
  const name = buffer.toString("utf8", 30, 30 + nameLength);
  if (name !== "mimetype") {
    throw new Error(`first ZIP entry is ${JSON.stringify(name)}, expected "mimetype"`);
  }
  if (method !== 0) {
    throw new Error(`mimetype compression method is ${method}, expected 0 (STORE)`);
  }
  const dataStart = 30 + nameLength + extraLength;
  const data = buffer.subarray(dataStart, dataStart + compressedSize);
  if (data.length !== compressedSize) throw new Error("mimetype payload is truncated");
  if (uncompressedSize !== data.length) {
    throw new Error("mimetype sizes differ between header fields");
  }
  if (data.toString("utf8") !== "application/epub+zip") {
    throw new Error(`mimetype payload is ${JSON.stringify(data.toString("utf8"))}`);
  }
  if (crc32(data) !== storedCrc) throw new Error("mimetype CRC mismatch");
  return { name, method, payload: data.toString("utf8"), bytes: data.length };
}

function inspectPdf(buffer) {
  const text = buffer.toString("latin1");
  if (!text.startsWith("%PDF-1.4")) throw new Error("PDF header is not %PDF-1.4");
  if (!text.includes("/Type /Catalog")) throw new Error("PDF is missing a catalog");
  if (!text.includes("/Type /Pages")) throw new Error("PDF is missing a page tree");
  if (!/\/BaseFont\s+\/Helvetica\b/.test(text)) {
    throw new Error("PDF is missing Helvetica text");
  }
  if (!/\/CreationDate\s+\(D:20260101000000Z\)/.test(text)) {
    throw new Error("PDF Info dictionary lacks the fixed creation date");
  }
  if (!/\bBT\b[\s\S]*?\bTj\b/.test(text)) throw new Error("PDF has no text-showing operator");
  if (!/\bre\b[\s\S]*?\bS\b/.test(text)) throw new Error("PDF has no stroked rectangle");

  const eofIndex = text.lastIndexOf("%%EOF");
  if (eofIndex < 0) throw new Error("PDF is missing %%EOF");
  if (text.slice(eofIndex + 5).trim() !== "") {
    throw new Error("PDF has bytes after %%EOF");
  }

  const startxrefIndex = text.lastIndexOf("startxref");
  if (startxrefIndex < 0) throw new Error("PDF is missing startxref");
  const match = /startxref\s+(\d+)\s/.exec(text.slice(startxrefIndex));
  if (!match) throw new Error("PDF startxref value is missing");
  const xrefOffset = Number(match[1]);
  if (!(xrefOffset > 0 && xrefOffset < buffer.length)) {
    throw new Error(`PDF startxref ${xrefOffset} is out of range`);
  }
  if (text.slice(xrefOffset, xrefOffset + 4) !== "xref") {
    throw new Error(`PDF startxref ${xrefOffset} does not point at an xref table`);
  }

  const trailerIndex = text.indexOf("trailer", xrefOffset);
  if (trailerIndex < 0) throw new Error("PDF is missing a trailer");
  const xrefSection = text.slice(xrefOffset, trailerIndex);
  const lines = xrefSection.split("\n");
  const subsection = /^0\s+(\d+)$/.exec(lines[1] || "");
  if (!subsection) throw new Error("PDF xref subsection header is malformed");
  const entryCount = Number(subsection[1]);
  const entries = lines
    .slice(2)
    .map((line) => /^(\d{10}) (\d{5}) ([nf]) $/.exec(line))
    .filter(Boolean);
  if (entries.length !== entryCount) {
    throw new Error(`PDF xref has ${entries.length} entries, expected ${entryCount}`);
  }
  for (let objectNumber = 1; objectNumber < entryCount; objectNumber += 1) {
    const entry = entries[objectNumber];
    if (!entry) throw new Error(`PDF xref is missing object ${objectNumber}`);
    const objectOffset = Number(entry[1]);
    if (!(objectOffset > 0 && objectOffset < xrefOffset)) {
      throw new Error(`PDF object ${objectNumber} offset is out of range`);
    }
    if (!text.startsWith(`${objectNumber} 0 obj`, objectOffset)) {
      throw new Error(`PDF object ${objectNumber} is not at xref offset ${objectOffset}`);
    }
  }
  if (!text.includes("/Size 8")) throw new Error("PDF trailer lacks /Size 8");
  if (!text.includes("/Root 1 0 R")) throw new Error("PDF trailer lacks /Root");
  if (!text.includes("/Info 7 0 R")) throw new Error("PDF trailer lacks /Info");
  return { xrefOffset, entries: entries.length };
}

async function verifyZipEntries(buffer, { required, xmlEntries, binaryEntries }) {
  const zip = await JSZip.loadAsync(buffer, { checkCRC32: true });
  const problems = [];
  for (const name of required) {
    const entry = zip.file(name);
    if (!entry) {
      problems.push(`missing ${name}`);
      continue;
    }
    const data = await entry.async("nodebuffer");
    if (data.length === 0) {
      problems.push(`empty ${name}`);
      continue;
    }
    if (xmlEntries.includes(name) && !data.toString("utf8").startsWith("<?xml")) {
      problems.push(`missing XML declaration in ${name}`);
    }
    if (binaryEntries.includes(name) && !data.subarray(0, 8).equals(PNG_SIGNATURE)) {
      problems.push(`invalid PNG signature in ${name}`);
    }
  }
  if (problems.length > 0) throw new Error(problems.join("; "));
  return `${required.length} required entries, CRC32 OK`;
}

async function verifyDocx(buffer, png) {
  const zip = await JSZip.loadAsync(buffer, { checkCRC32: true });
  const documentXml = await zip.file("word/document.xml").async("string");
  const stylesXml = await zip.file("word/styles.xml").async("string");
  const documentRels = await zip.file("word/_rels/document.xml.rels").async("string");
  const contentTypes = await zip.file("[Content_Types].xml").async("string");
  const media = await zip.file("word/media/image1.png").async("nodebuffer");

  if (!documentXml.includes("<w:tbl>")) throw new Error("document.xml lacks a table");
  if (!documentXml.includes("<w:drawing>")) throw new Error("document.xml lacks a drawing");
  if (!documentXml.includes('w:pStyle w:val="Heading1"')) {
    throw new Error("document.xml lacks a Heading1-styled paragraph");
  }
  if ((documentXml.match(/<w:tr>/g) || []).length < 2) {
    throw new Error("table has fewer than two rows");
  }
  if (!stylesXml.includes('w:styleId="Normal"')) throw new Error("styles lack Normal");
  if (!stylesXml.includes('w:styleId="Heading1"')) throw new Error("styles lack Heading1");
  if (!documentRels.includes('Target="media/image1.png"')) {
    throw new Error("document relationships lack the image target");
  }
  if (!documentRels.includes('Target="styles.xml"')) {
    throw new Error("document relationships lack the styles target");
  }
  if (!contentTypes.includes('PartName="/docProps/core.xml"')) {
    throw new Error("[Content_Types].xml lacks the core-properties override");
  }
  if (!contentTypes.includes('PartName="/docProps/app.xml"')) {
    throw new Error("[Content_Types].xml lacks the app-properties override");
  }
  if (Buffer.compare(media, png) !== 0) {
    throw new Error("embedded DOCX image differs from image.png");
  }
  return {
    tableRows: (documentXml.match(/<w:tr>/g) || []).length,
    imageBytes: media.length,
  };
}

async function verifyPptx(buffer, png) {
  const zip = await JSZip.loadAsync(buffer, { checkCRC32: true });
  const presentation = await zip.file("ppt/presentation.xml").async("string");
  const slide1 = await zip.file("ppt/slides/slide1.xml").async("string");
  const slide2 = await zip.file("ppt/slides/slide2.xml").async("string");
  const slide1Rels = await zip.file("ppt/slides/_rels/slide1.xml.rels").async("string");
  const media = await zip.file("ppt/media/image1.png").async("nodebuffer");

  if ((presentation.match(/<p:sldId\b/g) || []).length !== 2) {
    throw new Error("presentation does not list exactly two slides");
  }
  if (!slide1.includes('<p:ph type="title"/>')) throw new Error("slide 1 lacks a title placeholder");
  if (!slide1.includes('<p:ph type="body" idx="1"/>')) throw new Error("slide 1 lacks a body placeholder");
  if (!slide1.includes('prst="roundRect"')) throw new Error("slide 1 lacks a rounded rectangle");
  if (!slide1.includes("<p:pic>")) throw new Error("slide 1 lacks a picture");
  if (!slide1.includes('r:embed="rId2"')) throw new Error("slide 1 picture is not linked");
  if (!slide2.includes('<p:ph type="title"/>')) throw new Error("slide 2 lacks a title placeholder");
  if (!slide2.includes('<p:ph type="body" idx="1"/>')) throw new Error("slide 2 lacks a body placeholder");
  if (!slide2.includes('prst="ellipse"')) throw new Error("slide 2 lacks an ellipse shape");
  if (!slide1Rels.includes('Target="../media/image1.png"')) {
    throw new Error("slide 1 relationships lack the image target");
  }
  if (Buffer.compare(media, png) !== 0) {
    throw new Error("embedded PPTX image differs from image.png");
  }
  return { slides: 2, imageBytes: media.length };
}

async function verifyXlsx(buffer) {
  const zip = await JSZip.loadAsync(buffer, { checkCRC32: true });
  const workbook = await zip.file("xl/workbook.xml").async("string");
  const sheet1 = await zip.file("xl/worksheets/sheet1.xml").async("string");
  const sheet2 = await zip.file("xl/worksheets/sheet2.xml").async("string");
  const sheet3 = await zip.file("xl/worksheets/sheet3.xml").async("string");
  const sharedStrings = await zip.file("xl/sharedStrings.xml").async("string");

  if ((workbook.match(/<sheet\b/g) || []).length !== 3) {
    throw new Error("workbook does not declare exactly three sheets");
  }
  if (!sheet1.includes("<f>SUM(B2:B5)</f><v>56</v>")) {
    throw new Error("sheet1 lacks the SUM formula with a cached value");
  }
  const productFormulas = sheet1.match(/<f>[^<]*\*[^<]*<\/f><v>[^<]+<\/v>/g) || [];
  if (productFormulas.length < 3) {
    throw new Error("sheet1 lacks multiplication formulas with cached values");
  }
  if (!sheet2.includes("<f>SUM(Sheet1!B2:B5)</f><v>56</v>")) {
    throw new Error("sheet2 lacks the cross-sheet SUM formula");
  }
  if ((sheet3.match(/<row\b/g) || []).length < 4) {
    throw new Error("sheet3 lacks tabular rows");
  }
  const countMatch = /<sst[^>]*\bcount="(\d+)"/.exec(sharedStrings);
  if (!countMatch) throw new Error("sharedStrings is missing its count attribute");
  const referenceCount = [sheet1, sheet2, sheet3]
    .join("")
    .match(/t="s"/g)?.length ?? 0;
  if (Number(countMatch[1]) !== referenceCount) {
    throw new Error(
      `sharedStrings count ${countMatch[1]} does not match ${referenceCount} string cells`,
    );
  }
  return {
    sheets: 3,
    formulas: (sheet1.match(/<f>/g) || []).length + (sheet2.match(/<f>/g) || []).length,
    sharedStrings: referenceCount,
  };
}

async function verifyEpub(buffer, png) {
  const zip = await JSZip.loadAsync(buffer, { checkCRC32: true });
  const container = await zip.file("META-INF/container.xml").async("string");
  const opf = await zip.file("OEBPS/content.opf").async("string");
  const nav = await zip.file("OEBPS/nav.xhtml").async("string");
  const chapter1 = await zip.file("OEBPS/text/chapter1.xhtml").async("string");
  const chapter2 = await zip.file("OEBPS/text/chapter2.xhtml").async("string");
  const cover = await zip.file("OEBPS/images/cover.png").async("nodebuffer");

  if (!container.includes('full-path="OEBPS/content.opf"')) {
    throw new Error("container.xml does not point at OEBPS/content.opf");
  }
  for (const needle of [
    'unique-identifier="pub-id"',
    "<dc:identifier id=\"pub-id\">",
    "<dc:title>Binder E2E Standard EPUB</dc:title>",
    "<dc:language>en</dc:language>",
    'property="dcterms:modified"',
    FIXED_TIMESTAMP,
    'properties="nav"',
    'properties="cover-image"',
    '<itemref idref="chapter1"/>',
    '<itemref idref="chapter2"/>',
  ]) {
    if (!opf.includes(needle)) throw new Error(`content.opf lacks ${needle}`);
  }
  if (!nav.includes('href="text/chapter1.xhtml"')) throw new Error("nav lacks chapter 1");
  if (!nav.includes('href="text/chapter2.xhtml"')) throw new Error("nav lacks chapter 2");
  if (!chapter1.includes('src="../images/cover.png"')) {
    throw new Error("chapter1 lacks the cover image");
  }
  if (!chapter2.includes("<table>")) throw new Error("chapter2 lacks a table");
  if (Buffer.compare(cover, png) !== 0) {
    throw new Error("EPUB cover differs from image.png");
  }
  return { chapters: 2, coverBytes: cover.length };
}

async function runVerification(outDir) {
  const checks = [];
  const errors = [];
  const files = [];
  const buffers = new Map();

  const record = (id, ok, detail = "") => {
    checks.push({ id, ok: Boolean(ok), detail: String(detail) });
    if (!ok) errors.push(`${id}: ${detail}`);
  };

  const attempt = async (id, fn) => {
    try {
      const detail = await fn();
      record(id, true, detail ?? "");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      record(id, false, message);
    }
  };

  for (const name of FIXTURE_NAMES) {
    const filePath = path.join(outDir, name);
    let stats = null;
    try {
      stats = await fs.stat(filePath);
    } catch {
      stats = null;
    }
    if (!stats || !stats.isFile()) {
      files.push({ name, size: 0, sha256: null });
      record(`${name}:file`, false, `missing ${filePath}`);
      continue;
    }
    files.push({ name, size: stats.size, sha256: null });
    record(`${name}:file`, true, `${stats.size} bytes`);
    record(`${name}:non-empty`, stats.size > 0, stats.size > 0 ? `${stats.size} bytes` : "empty file");

    let buffer = null;
    try {
      buffer = await fs.readFile(filePath);
    } catch (error) {
      record(`${name}:read`, false, error instanceof Error ? error.message : String(error));
      continue;
    }
    buffers.set(name, buffer);
    files[files.length - 1].sha256 = sha256(buffer);
    record(`${name}:sha256`, true, files[files.length - 1].sha256);

    const minimum = MINIMUM_BYTES[name];
    const minimumLabel = name === "large.txt" ? "> 1 MiB" : `> ${minimum} bytes`;
    record(
      `${name}:size`,
      buffer.length > minimum,
      `${buffer.length} bytes (${minimumLabel})`,
    );
  }

  const docx = buffers.get("standard.docx");
  if (docx) {
    await attempt("standard.docx:zip-structure", () =>
      verifyZipEntries(docx, {
        required: DOCX_REQUIRED,
        xmlEntries: DOCX_REQUIRED.filter((name) => !name.endsWith(".png")),
        binaryEntries: ["word/media/image1.png"],
      }),
    );
    await attempt("standard.docx:document", () => verifyDocx(docx, getPngBuffer()));
  }

  const pptx = buffers.get("standard.pptx");
  if (pptx) {
    await attempt("standard.pptx:zip-structure", () =>
      verifyZipEntries(pptx, {
        required: PPTX_REQUIRED,
        xmlEntries: PPTX_REQUIRED.filter((name) => !name.endsWith(".png")),
        binaryEntries: ["ppt/media/image1.png"],
      }),
    );
    await attempt("standard.pptx:slides", () => verifyPptx(pptx, getPngBuffer()));
  }

  const xlsx = buffers.get("standard.xlsx");
  if (xlsx) {
    await attempt("standard.xlsx:zip-structure", () =>
      verifyZipEntries(xlsx, {
        required: XLSX_REQUIRED,
        xmlEntries: XLSX_REQUIRED,
        binaryEntries: [],
      }),
    );
    await attempt("standard.xlsx:workbook", () => verifyXlsx(xlsx));
  }

  const epub = buffers.get("standard.epub");
  if (epub) {
    await attempt("standard.epub:zip-structure", () =>
      verifyZipEntries(epub, {
        required: EPUB_REQUIRED,
        xmlEntries: [
          "META-INF/container.xml",
          "OEBPS/content.opf",
          "OEBPS/nav.xhtml",
          "OEBPS/text/chapter1.xhtml",
          "OEBPS/text/chapter2.xhtml",
        ],
        binaryEntries: ["OEBPS/images/cover.png"],
      }),
    );
    await attempt("standard.epub:mimetype-first", () => {
      const info = inspectEpubMimetype(epub);
      return `first entry ${info.name}, method ${info.method}, ${info.bytes} bytes`;
    });
    await attempt("standard.epub:package", () => verifyEpub(epub, getPngBuffer()));
  }

  const pdf = buffers.get("minimal.pdf");
  if (pdf) {
    await attempt("minimal.pdf:xref", () => {
      const info = inspectPdf(pdf);
      return `startxref ${info.xrefOffset}, ${info.entries} entries`;
    });
  }

  const png = buffers.get("image.png");
  if (png) {
    await attempt("image.png:chunks", () => {
      const info = parsePng(png);
      return `${info.width}x${info.height}, chunks ${info.chunks.join("/")}`;
    });
  }

  const html = buffers.get("self-contained.html");
  if (html) {
    await attempt("self-contained.html:content", () => {
      const text = html.toString("utf8");
      if (!text.startsWith("<!DOCTYPE html>")) throw new Error("missing HTML5 doctype");
      for (const needle of ["<style>", "</style>", "<svg", "<table", "<h1", "<h2"]) {
        if (!text.includes(needle)) throw new Error(`HTML lacks ${needle}`);
      }
      if (/<(?:img|script|link|iframe)\b[^>]*(?:src|href)\s*=\s*["']https?:/i.test(text)) {
        throw new Error("HTML contains an external resource reference");
      }
      if (/url\(\s*["']?https?:/i.test(text)) throw new Error("CSS contains an external URL");
      const dataUri = /data:image\/png;base64,([A-Za-z0-9+/=]+)/.exec(text);
      if (!dataUri) throw new Error("HTML lacks a base64 PNG data URI");
      const decoded = Buffer.from(dataUri[1], "base64");
      if (Buffer.compare(decoded, getPngBuffer()) !== 0) {
        throw new Error("HTML data URI does not match image.png");
      }
      return "doctype, inline CSS/SVG, table, base64 PNG";
    });
  }

  const markdown = buffers.get("mermaid-latex-code.md");
  if (markdown) {
    await attempt("mermaid-latex-code.md:content", () => {
      const text = markdown.toString("utf8");
      if (!/```mermaid\s*\n/.test(text)) throw new Error("missing Mermaid fence");
      if (!/```(?:javascript|js)\s*\n/.test(text)) throw new Error("missing JavaScript fence");
      if (!/```python\s*\n/.test(text)) throw new Error("missing Python fence");
      if (!/\$[^$\n]+\$/.test(text)) throw new Error("missing inline LaTeX");
      if (!/\$\$[\s\S]*?\$\$/.test(text)) throw new Error("missing display LaTeX");
      if (!/^\|.*\|$/m.test(text) || !/^\| ---/m.test(text)) {
        throw new Error("missing Markdown table");
      }
      return "Mermaid, LaTeX, 2 code languages, table";
    });
  }

  const largeText = buffers.get("large.txt");
  if (largeText) {
    await attempt("large.txt:content", () => {
      if (largeText.length <= 1024 * 1024) {
        throw new Error(`large.txt is ${largeText.length} bytes, expected > 1 MiB`);
      }
      const text = largeText.toString("utf8");
      if (!text.includes(LARGE_TEXT_END_MARKER)) throw new Error("end marker is missing");
      const sections = text.match(/^=== SECTION \d{2}: /gm) || [];
      if (sections.length < 10) throw new Error("fewer than 10 sections");
      if (text.includes("\uFFFD")) throw new Error("large.txt is not valid UTF-8");
      return `${largeText.length} bytes, ${sections.length} sections, end marker present`;
    });
  }

  return { checks, errors, files };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

function isPathAncestorOf(candidate, descendant) {
  const relative = path.relative(candidate, descendant);
  return (
    relative !== "" &&
    relative !== ".." &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

async function canonicalizeForSafety(input) {
  let current = path.resolve(input);
  const suffix = [];
  for (;;) {
    try {
      const real = await fs.realpath(current);
      return suffix.length > 0 ? path.join(real, ...suffix.reverse()) : real;
    } catch (error) {
      if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
      const parent = path.dirname(current);
      if (parent === current) return path.resolve(input);
      suffix.push(path.basename(current));
      current = parent;
    }
  }
}

async function assertSafeCleanTarget(target) {
  const canonicalTarget = await canonicalizeForSafety(target);
  const canonicalRepo = await canonicalizeForSafety(REPO_ROOT);
  const canonicalHome = await canonicalizeForSafety(os.homedir());
  const root = path.parse(canonicalTarget).root;

  if (canonicalTarget === root) {
    throw new Error(`refusing --clean: ${target} resolves to the filesystem root`);
  }
  for (const [label, protectedPath] of [
    ["repository root", canonicalRepo],
    ["home directory", canonicalHome],
  ]) {
    if (canonicalTarget === protectedPath) {
      throw new Error(`refusing --clean: ${target} resolves to the ${label} (${protectedPath})`);
    }
    if (isPathAncestorOf(canonicalTarget, protectedPath)) {
      throw new Error(
        `refusing --clean: ${target} is a parent of the ${label} (${protectedPath})`,
      );
    }
  }
  if (isPathAncestorOf(canonicalRepo, canonicalTarget)) {
    throw new Error(
      `refusing --clean: ${target} is inside the repository root (${canonicalRepo}); use a temporary directory outside the repo`,
    );
  }
}

async function prepareOutputDirectory(target, clean) {
  if (clean) {
    await assertSafeCleanTarget(target);
    let stats = null;
    try {
      stats = await fs.lstat(target);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    if (stats && !stats.isDirectory()) {
      throw new Error(`refusing --clean: ${target} exists and is not a directory`);
    }
    if (stats) await fs.rm(target, { recursive: true, force: true });
  }

  let stats = null;
  try {
    stats = await fs.stat(target);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (stats && !stats.isDirectory()) {
    throw new Error(`output path exists and is not a directory: ${target}`);
  }
  await fs.mkdir(target, { recursive: true });
}

async function runDeterminismCheck(outDir, firstFiles) {
  const parent = path.dirname(outDir);
  const prefix = path.join(parent, `.${path.basename(outDir).slice(0, 40)}.detcheck-`);
  let tempDir = null;
  let cleanupError = null;
  const checks = [];
  try {
    tempDir = await fs.mkdtemp(prefix);
    await writeCorpusFiles(tempDir);
    const secondFiles = await collectFileInfos(tempDir);
    const mismatches = [];
    for (let index = 0; index < FIXTURE_NAMES.length; index += 1) {
      const name = FIXTURE_NAMES[index];
      const first = firstFiles[index];
      const second = secondFiles[index];
      if (first.size !== second.size || first.sha256 !== second.sha256) {
        mismatches.push(
          `${name} (${first.size}/${first.sha256.slice(0, 12)} vs ${second.size}/${second.sha256.slice(0, 12)})`,
        );
      }
    }
    if (mismatches.length > 0) {
      checks.push({
        id: "determinism:sha256",
        ok: false,
        detail: `hash mismatch: ${mismatches.join(", ")}`,
      });
    } else {
      checks.push({
        id: "determinism:sha256",
        ok: true,
        detail: "9/9 fixtures byte-identical across two independent runs",
      });
    }
  } catch (error) {
    checks.push({
      id: "determinism:run",
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
    });
  } finally {
    if (tempDir) {
      try {
        await fs.rm(tempDir, { recursive: true, force: true });
      } catch (error) {
        cleanupError = error instanceof Error ? error.message : String(error);
      }
    }
  }
  checks.push({
    id: "determinism:cleanup",
    ok: cleanupError === null,
    detail: cleanupError ?? "temporary comparison directory removed",
  });
  return checks;
}

/**
 * Generate the complete corpus into `outDir`.
 *
 * options: { clean = false, determinismCheck = false }
 * Returns { outDir, files: [{ name, size, sha256 }], verification: { ok, checks } }.
 */
export async function generateCorpus(outDir, options = {}) {
  if (typeof outDir !== "string" || outDir.length === 0) {
    throw new TypeError("generateCorpus(outDir) requires a non-empty output directory path");
  }
  const target = path.resolve(outDir);
  await prepareOutputDirectory(target, options.clean === true);
  await writeCorpusFiles(target);
  const files = await collectFileInfos(target);
  const { checks } = await runVerification(target);

  if (options.determinismCheck === true) {
    const determinismChecks = await runDeterminismCheck(target, files);
    checks.push(...determinismChecks);
  }

  return {
    outDir: target,
    files,
    verification: {
      ok: checks.every((check) => check.ok),
      checks,
    },
  };
}

/**
 * Verify an existing corpus directory without modifying it.
 * Returns { ok, files, errors }.
 */
export async function verifyCorpus(outDir) {
  const target = path.resolve(outDir);
  const { checks, errors, files } = await runVerification(target);
  return {
    ok: checks.every((check) => check.ok),
    files,
    errors,
  };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

const USAGE = `Usage: node tests/e2e/fixtures/generate_corpus.mjs [outDir] [options]

Generates the deterministic 9-file E2E fixture corpus.

Arguments:
  outDir                  output directory (default: os.tmpdir()/binder-e2e-corpus)

Options:
  --clean                 remove outDir first (with safety refusals)
  --determinism-check     generate twice and compare SHA-256 of all 9 files
  --quiet                 suppress the per-file table
  --help, -h              show this help

Exit codes:
  0  everything generated and verified
  1  any generation, verification, cleanup, or determinism failure`;

function parseCliArgs(argv) {
  const options = {
    outDir: null,
    clean: false,
    determinismCheck: false,
    quiet: false,
    help: false,
  };
  for (const arg of argv) {
    switch (arg) {
      case "--clean":
        options.clean = true;
        break;
      case "--determinism-check":
        options.determinismCheck = true;
        break;
      case "--quiet":
        options.quiet = true;
        break;
      case "--help":
      case "-h":
        options.help = true;
        break;
      default:
        if (arg.startsWith("-")) throw new Error(`unknown option: ${arg}`);
        if (options.outDir !== null) throw new Error(`unexpected extra argument: ${arg}`);
        options.outDir = arg;
        break;
    }
  }
  return options;
}

function printTable(result) {
  const rows = result.files.map((file) => {
    const prefix = `${file.name}:`;
    const fileChecks = result.verification.checks.filter((check) =>
      check.id.startsWith(prefix),
    );
    const status =
      fileChecks.length > 0 && fileChecks.every((check) => check.ok) ? "OK" : "FAIL";
    return {
      name: file.name,
      size: String(file.size),
      sha: file.sha256.slice(0, 12),
      status,
    };
  });
  const nameWidth = Math.max(4, ...rows.map((row) => row.name.length));
  const sizeWidth = Math.max(5, ...rows.map((row) => row.size.length));
  console.log(
    `${"NAME".padEnd(nameWidth)}  ${"BYTES".padStart(sizeWidth)}  ${"SHA-256".padEnd(12)}  VERIFY`,
  );
  for (const row of rows) {
    console.log(
      `${row.name.padEnd(nameWidth)}  ${row.size.padStart(sizeWidth)}  ${row.sha.padEnd(12)}  ${row.status}`,
    );
  }
}

async function main(argv) {
  const cli = parseCliArgs(argv);
  if (cli.help) {
    console.log(USAGE);
    return 0;
  }
  const outDir = cli.outDir ?? path.join(os.tmpdir(), "binder-e2e-corpus");
  const result = await generateCorpus(outDir, {
    clean: cli.clean,
    determinismCheck: cli.determinismCheck,
  });

  if (!cli.quiet) printTable(result);

  const failed = result.verification.checks.filter((check) => !check.ok);
  if (!result.verification.ok) {
    for (const check of failed) {
      console.error(`FAILED CHECK ${check.id}: ${check.detail}`);
    }
    console.error(
      `FAIL: ${failed.length} of ${result.verification.checks.length} checks failed in ${result.outDir}`,
    );
    return 1;
  }

  const determinismSuffix = cli.determinismCheck ? " (determinism-check passed)" : "";
  console.log(
    `OK: ${result.files.length}/${FIXTURE_NAMES.length} fixtures generated and verified${determinismSuffix} in ${result.outDir}`,
  );
  return 0;
}

if (isMainModule()) {
  try {
    const exitCode = await main(process.argv.slice(2));
    process.exitCode = exitCode;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`FAIL: ${message}`);
    process.exitCode = 1;
  }
}
