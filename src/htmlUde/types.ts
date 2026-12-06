/**
 * @GOV
 * codes:    BR-ED-DATA-010-DATA-ED-ED-EDIT-160, BR-CORE-STATE-001-DATA-ED-ED-EDIT-160
 * type:     DATA
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-010, BR-CORE-STATE-001
 * boundary: in=HtmlUdeContractsAndCanvasSpec | out=TypedHtmlUdeParseMapVaultAndTransactionContracts | does_not=mutate_dom_or_touch_disk
 */

export type HtmlCanvasWidthPreset = 840 | 1120 | 1280 | "full";

export type HtmlCanvasInteractionMode = "inspect" | "browse";

export type HtmlTrustState = "trusted" | "untrusted";

export interface HtmlRuntimeProbeError {
  kind: "error" | "unhandledrejection" | "console_error";
  message: string;
  line?: number;
  col?: number;
}

export interface HtmlRuntimeProbeAssertion {
  name: string;
  passed: boolean;
  detail?: string;
}

export interface HtmlRuntimeProbeReport {
  ok: boolean;
  mode: "runtime" | "static";
  timestamp: number;
  errors: HtmlRuntimeProbeError[];
  overflowSids: number[];
  assertions: HtmlRuntimeProbeAssertion[];
  viewportWidth: number;
  scrollHeight: number;
  elementCount: number;
}

export type HtmlHotPatchCommand =
  | { kind: "set_text"; sid: number; text: string }
  | { kind: "set_style"; sid: number; styles: Record<string, string | null> }
  | { kind: "set_css_token"; name: string; value: string }
  | { kind: "patch_json_island"; islandId: string; patch: Record<string, unknown> }
  | { kind: "set_mode"; mode: HtmlCanvasInteractionMode }
  | { kind: "set_canvas_width"; width: HtmlCanvasWidthPreset }
  | { kind: "select_sid"; sid: number | null }
  | { kind: "run_probe" }
  | { kind: "capture_frozen_snapshot" };

export type HtmlProbeIncomingMessage =
  | { type: "binder-html:ready"; v: number }
  | { type: "binder-html:select"; v: number; sid: number; tag: string; text: string }
  | { type: "binder-html:commit_text"; v: number; sid: number; text: string }
  | { type: "binder-html:resize"; v: number; height: number }
  | { type: "binder-html:probe_report"; v: number; report: HtmlRuntimeProbeReport }
  | { type: "binder-html:frozen_snapshot"; v: number; html: string };

export interface HtmlIntegrityDiagnosis {
  ok: boolean;
  truncated: boolean;
  digestMismatch: boolean;
  diskSha256?: string;
}

export interface HtmlEnvelope {
  bom: boolean;
  eol: "\n" | "\r\n";
  trailingNewline: boolean;
}

export type VaultEntryKind = "data_uri" | "json_island";

export interface VaultEntry {
  id: string;
  kind: VaultEntryKind;
  label: string;
  byteLength: number;
  token: string;
  rawValue: string;
}

export interface VaultProjection {
  foldedSource: string;
  entries: Map<string, VaultEntry>;
  list: VaultEntry[];
}

export interface HtmlElementEntry {
  /** 跨重建稳定保留的节点编号（1-based）。 */
  sid: number;
  /** 若标签自带 `data-block-id`，保留其稳定值。 */
  blockId: string | null;
  tag: string;
  idAttr: string | null;
  className: string;
  /** `data-binder-bind` 或 `data-binder-data` 声明的数据绑定标识。 */
  bindTarget: string | null;
  parentSid: number | null;
  depth: number;
  /** 形如 `html > body > main > section:nth-of-type(2) > h2` 的结构路径。 */
  path: string;
  /** 完整元素源码区间 `[start, end)`。 */
  range: [number, number];
  /** 起始标签源码区间 `[start, end)`。 */
  startTag: [number, number];
  /** 闭合标签源码区间；自闭合或省略闭合时为 `null`。 */
  endTag: [number, number] | null;
  /** 内部内容区间 `[innerStart, innerEnd)`。 */
  inner: [number, number];
  /** 直接子文本节点源码区间列表。 */
  textNodes: Array<[number, number]>;
  /** 起始标签所在 1-based 行号。 */
  line: number;
}

export interface HtmlParseMap {
  version: number;
  elements: HtmlElementEntry[];
  bySid: Map<number, HtmlElementEntry>;
  errorCount: number;
}

export type HtmlUdeOp =
  | { op: "str_replace"; oldText: string; newText: string; sid?: number; replaceAll?: boolean }
  | { op: "replace_element"; sid: number; html: string }
  | { op: "set_inner_html"; sid: number; html: string }
  | { op: "set_text"; sid: number; text: string }
  | { op: "set_text_node"; sid: number; index: number; text: string }
  | {
      op: "wrap_text";
      sid: number;
      index: number;
      start: number;
      end: number;
      tag: string;
      attrs?: Record<string, string>;
    }
  | {
      op: "insert_html";
      sid: number;
      position: "before" | "after" | "prepend" | "append";
      html: string;
    }
  | { op: "remove"; sid: number }
  | { op: "move"; sid: number; position: "before" | "after"; refSid: number }
  | {
      op: "embed_image";
      sid: number;
      position: "before" | "after" | "prepend" | "append";
      sourceRelPath: string;
      alt?: string;
      width?: number | string;
      height?: number | string;
    }
  | {
      op: "embed_html_asset";
      sid: number;
      position: "before" | "after" | "prepend" | "append";
      sourceRelPath: string;
    }
  | { op: "set_attr"; sid: number; name: string; value: string | null }
  | { op: "set_style"; sid: number; styles: Record<string, string | null> }
  | { op: "set_css_token"; name: string; value: string }
  | { op: "patch_json_island"; islandId: string; patch: Record<string, unknown> };

export type HtmlUdeErrorCode =
  | "STALE_REVISION"
  | "HASH_MISMATCH"
  | "SID_NOT_FOUND"
  | "VOID_ELEMENT"
  | "TEXT_NOT_FOUND"
  | "TEXT_AMBIGUOUS"
  | "ISLAND_NOT_FOUND"
  | "INVALID_JSON_ISLAND"
  | "OVERLAPPING_PATCHES"
  | "UNRESOLVED_VAULT_TOKEN"
  | "INVALID_OPERATION";

export interface HtmlUdeDiagnosticError {
  index: number;
  code: HtmlUdeErrorCode;
  message: string;
  sid?: number;
}

export interface HtmlTextPatch {
  from: number;
  to: number;
  text: string;
}

export interface HtmlUdeTransactionRequest {
  operations: HtmlUdeOp[];
  expectedRevision?: number;
  expectedContentHash?: string;
  dryRun?: boolean;
}

export interface HtmlUdeCommitResult {
  ok: boolean;
  nextSource: string;
  appliedPatches: HtmlTextPatch[];
  nextRevision: number;
  nextContentHash: string;
  errors: HtmlUdeDiagnosticError[];
}
