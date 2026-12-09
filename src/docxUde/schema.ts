import { getSchema, type JSONContent } from "@tiptap/core";
import type { Node as PMNode, Schema } from "@tiptap/pm/model";
import { EditorState } from "@tiptap/pm/state";
import { buildEditorExtensions } from "../components/ed/extensions";

/**
 * @GOV
 * codes:    BR-ED-DATA-001-DATA-ED-ED-EDIT-144, BR-ED-DATA-003-DATA-ED-ED-EDIT-144
 * type:     DATA
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-001, BR-ED-DATA-003
 * boundary: in=DocxPmJsonContent | out=ZeroDomProseMirrorSchemaAndEditorState | does_not=mount_dom_or_require_webview
 */

let cachedUniversalSchema: Schema | null = null;

/**
 * 构建与活跃 TipTap 编辑器 100% 同构的零 DOM ProseMirror Schema。
 * `@tiptap/core` 的 `getSchema` 只抽取 Node/Mark/GlobalAttributes 规格，不挂载 DOM，不触发插件副作用。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-071
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=NoInput | out=UniversalDocxSchema | does_not=own_decision
 */
export function createUniversalDocxSchema(): Schema {
  if (!cachedUniversalSchema) {
    cachedUniversalSchema = getSchema(buildEditorExtensions("full"));
  }
  return cachedUniversalSchema;
}

/** 使用统一 Schema 将 PM JSON 解析为真实 ProseMirror `Node` 实例。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-070
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PmJsonContentAndSchema | out=ProseMirrorDocumentNode | does_not=own_decision
 */
export function parsePmDocFromJson(pmJson: JSONContent, schema: Schema = createUniversalDocxSchema()): PMNode {
  return schema.nodeFromJSON(pmJson);
}

/** 创建无 DOM 的纯 ProseMirror `EditorState`（UDE Headless 运行时底座）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-069
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PmJsonContentAndSchema | out=HeadlessEditorState | does_not=own_decision
 */
export function createHeadlessEditorState(
  pmJson: JSONContent,
  schema: Schema = createUniversalDocxSchema(),
): EditorState {
  const doc = parsePmDocFromJson(pmJson, schema);
  return EditorState.create({ schema, doc });
}
