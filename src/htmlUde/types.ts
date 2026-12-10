/**
 * @GOV
 * codes:    BR-ED-DATA-010-DATA-ED-ED-EDIT-160, BR-CORE-STATE-001-DATA-ED-ED-EDIT-160
 * type:     DATA
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-010, BR-CORE-STATE-001
 * boundary: in=HtmlUdeContractsAndCanvasSpec | out=TypedHtmlUdeParseMapVaultAndTransactionContracts | does_not=mutate_dom_or_touch_disk
 */

export type HtmlCanvasWidthPreset = 840 | 1120 | 1280 | "a4" | "full";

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
  /** 报告对应的源码指纹；缺省表示未知（旧探针或静态报告）。 */
  sourceHash?: string;
}

export interface HtmlProbeViewport {
  width: number;
  height: number;
}

export interface HtmlProbeBrokenAsset {
  tag: string;
  url: string;
  sid: number | null;
  reason: "broken_image" | "zero_size_image";
}

export interface HtmlProbeOverflowNode {
  sid: number;
  tag: string;
  right: number;
  viewportWidth: number;
}

export interface HtmlProbeOverlapPair {
  aSid: number;
  bSid: number;
  overlapRatio: number;
}

/**
 * ED-HTML-1-1B：真实运行态体检报告。在旧 `HtmlRuntimeProbeReport` 之上补齐
 * 断图、溢出节点、重叠对、空态与预览纪元，供 `needsSelfHeal` / `hostDiagnostics` 使用。
 */
export interface HtmlProbeReportV2 extends HtmlRuntimeProbeReport {
  runtimeErrors: HtmlRuntimeProbeError[];
  brokenAssets: HtmlProbeBrokenAsset[];
  overflowNodes: HtmlProbeOverflowNode[];
  overlapPairs: HtmlProbeOverlapPair[];
  emptyStateDetected: boolean;
  viewport: HtmlProbeViewport;
  previewEpoch: number;
}

export type HtmlHotPatchCommand =
  | { kind: "set_text"; sid: number; text: string }
  | { kind: "set_text_node"; sid: number; index: number; text: string }
  | { kind: "set_style"; sid: number; styles: Record<string, string | null> }
  | { kind: "set_css_token"; name: string; value: string }
  | { kind: "patch_json_island"; islandId: string; patch: Record<string, unknown> }
  | { kind: "set_mode"; mode: HtmlCanvasInteractionMode }
  | { kind: "set_canvas_width"; width: HtmlCanvasWidthPreset }
  | { kind: "select_sid"; sid: number | null }
  | { kind: "run_probe"; requestId?: string }
  | { kind: "flush_inline_edit"; requestId?: string }
  | { kind: "capture_frozen_snapshot" };

export type HtmlProbeIncomingMessage =
  | { type: "binder-html:ready"; v: number }
  | { type: "binder-html:select"; v: number; sid: number; tag: string; text: string }
  | {
      type: "binder-html:commit_text";
      v: number;
      sid: number;
      text: string;
      /** ED-HTML-1-1B：精准文本节点索引；缺省表示旧探针的整段提交。 */
      textNodeIndex?: number;
    }
  | { type: "binder-html:context_menu"; v: number; sid: number; x: number; y: number }
  | { type: "binder-html:flush_ack"; v: number; requestId?: string }
  | { type: "binder-html:resize"; v: number; height: number }
  | { type: "binder-html:probe_report"; v: number; report: HtmlProbeReportV2; requestId?: string }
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
  | {
      op: "set_text";
      sid: number;
      text: string;
      /** 目标元素含子元素时默认拒绝（FLATTEN_REJECTED）；显式 true 才允许拍平。 */
      allowFlattenChildren?: boolean;
    }
  | {
      op: "set_text_node";
      sid: number;
      text: string;
      /** 精准替换第 N 个直接子文本节点（与 `index` 二选一，优先 textNodeIndex）。 */
      textNodeIndex?: number;
      /** 旧字段别名，等价 textNodeIndex。 */
      index?: number;
    }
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
  | { op: "patch_json_island"; islandId: string; patch: Record<string, unknown> }
  | { op: "create_scaffold"; kind: "report" | "cards" | "dashboard"; title?: string }
  | {
      op: "table_op";
      sid: number;
      action: "addRow" | "delRow" | "addCol" | "delCol" | "setCell";
      row?: number;
      col?: number;
      html?: string;
    }
  | {
      op: "insert_image";
      sid: number;
      position: "before" | "after" | "prepend" | "append";
      sourceRelPath: string;
      alt?: string;
      width?: number | string;
      height?: number | string;
    };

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
  | "INVALID_OPERATION"
  | "UNSUPPORTED_OPERATION"
  | "INVALID_PARAMETER"
  | "FLATTEN_REJECTED"
  | "PROTECTED_REGION";

export type HtmlUdeWarningCode =
  | "STRUCTURE_PARSE_ERROR"
  | "STRUCTURE_TRUNCATED"
  | "ENVELOPE_MIXED_EOL"
  | "PROTECTED_REGION_SKIPPED";

export interface HtmlUdeWarning {
  code: HtmlUdeWarningCode;
  message: string;
}

export interface HtmlUdeDiagnosticError {
  index: number;
  code: HtmlUdeErrorCode;
  message: string;
  sid?: number;
  /** 出错字段名（INVALID_PARAMETER 时必填）。 */
  field?: string;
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
  /** 默认 true：事务后做一次轻量 parse5 结构体检并回传 warnings（不阻断）。 */
  validateStructure?: boolean;
  /** 默认 true：校验 BOM/换行/尾换行并回传 warnings（不阻断）。 */
  validateEnvelope?: boolean;
}

export interface HtmlUdeCommitResult {
  ok: boolean;
  nextSource: string;
  appliedPatches: HtmlTextPatch[];
  nextRevision: number;
  nextContentHash: string;
  errors: HtmlUdeDiagnosticError[];
  /** 非阻断结构/信封告警（ED-HTML-1-2 起）。 */
  warnings?: HtmlUdeWarning[];
}

export type HtmlJournalOrigin = "user" | "agent";

/**
 * ED-HTML-1-3：单条事务日志。`ops` 条目可在新基线上确定性重放；
 * `source` 条目是整篇编辑屏障（源码视图/整文档替换），只能在前置基线未漂移时套用。
 */
export interface HtmlJournalEntry {
  entryId: string;
  origin: HtmlJournalOrigin;
  diffId?: string;
  kind: "ops" | "source";
  ops?: HtmlUdeOp[];
  beforeSource: string;
  afterSource: string;
  tombstoned: boolean;
  accepted?: boolean;
  timestamp: number;
}

export interface HtmlJournalConflict {
  entryId: string;
  reason: string;
}

export interface HtmlJournalReplayResult {
  ok: boolean;
  source: string;
  appliedEntries: number;
  tombstonedEntries: number;
  conflict?: HtmlJournalConflict;
}

export interface HtmlRejectProposalResult {
  ok: boolean;
  nextSource?: string;
  preservedUserOps: number;
  fallbackFullRollback?: boolean;
  conflict?: HtmlJournalConflict;
}
