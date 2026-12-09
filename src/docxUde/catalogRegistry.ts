import { invoke } from "@tauri-apps/api/core";
import udeOpCatalogJson from "./ude_op_catalog.json";
import { UDE_IMPLEMENTED_BLOCK_NODE_TYPES, UDE_IMPLEMENTED_VISUAL_KINDS } from "./blockAndObjectOps";
import type { UdeOperation, UdeVisualKind } from "./types";

/**
 * @GOV
 * codes:    BR-ED-DATA-001-DATA-ED-ED-EDIT-152, BR-AG-DATA-018-DATA-ED-ED-EDIT-152
 * type:     DATA
 * chain:    ED-EDIT, AG-TOOL
 * rules:    BR-ED-DATA-001, BR-AG-DATA-018
 * term_ref: TERM-ED-020
 * boundary: in=RegisteredUdeDomainsAndDynamicEditorExtensions | out=CanonicalUdeCatalogSnapshotAndQueryHits | does_not=mutate_document_or_bloat_system_prompt
 */

export interface UdeCatalogOpEntry {
  op: UdeOperation["op"] | string;
  required?: string[];
  optional?: string[];
  note?: string;
}

export interface UdeCatalogDomainEntry {
  summary: string;
  keywords?: string[];
  supportedNodeTypes?: string[];
  supportedVisualKinds?: string[];
  selectorSchema?: Record<string, unknown>;
  specExamples?: Record<string, unknown>;
  specNotes?: Record<string, string>;
  visualExamples?: Record<string, unknown>;
  patchExample?: Record<string, unknown>;
  ops: UdeCatalogOpEntry[];
}

export interface UdeCatalogManifest {
  version: string;
  domains: Record<string, UdeCatalogDomainEntry>;
}

/** 引擎真实执行层支持的全部算子集合（供 1:1 双向同源对齐单测锁死，新增算子未声明或虚假声明立即红灯）。 */
export const UDE_IMPLEMENTED_ALL_OPS: ReadonlyArray<UdeOperation["op"]> = [
  // span
  "span.replace",
  "span.insert",
  "span.delete",
  "span.format",
  "span.annotate",
  "span.split_block",
  "block.merge",
  // block
  "block.replace",
  "block.insert",
  "block.delete",
  "block.convert",
  "block.format",
  "block.move",
  // table
  "table.set_cell",
  "table.insert_row",
  "table.delete_row",
  "table.insert_column",
  "table.delete_column",
  "table.set_header_row",
  "table.format",
  // object & protected
  "object.insert_visual",
  "object.update",
  "protected.edit_slot",
  // D1-D8 side domains
  "section.update",
  "section.insert",
  "section.delete",
  "headerFooter.set",
  "headerFooter.mutate",
  "style.upsert",
  "style.delete",
  "theme.update",
  "numbering.upsert",
  "numbering.delete",
  "note.insert",
  "note.mutate",
  "note.delete",
  "note.update_config",
  "bookmark.upsert",
  "bookmark.delete",
  "comment.create",
  "comment.reply",
  "comment.resolve",
  "comment.delete",
  "revision.decide",
  "watermark.set",
  "watermark.clear",
  "toc.refresh",
  "meta.update",
  "asset.register",
  "asset.gc",
] as const;

const dynamicDomainExtensions = new Map<string, Partial<UdeCatalogDomainEntry>>();

/** 允许新增编辑器插件在运行时动态扩展或覆盖算子声明，随后自动热同步至后端 `docx_op_catalog`。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-014-EFFECT-ED-ED-EDIT-473
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-014
 * boundary: in=DomainAndExtension | out=RegisteredCatalogDomain | effect=memory | does_not=own_db_truth
 */
export function registerDynamicUdeDomainSpec(
  domain: string,
  extension: Partial<UdeCatalogDomainEntry>,
): void {
  dynamicDomainExtensions.set(domain, extension);
  void syncUdeOpCatalogNow();
}

/** 汇聚静态单源清单 + 运行时动态扩展，生成当前编辑器真实能力目录快照。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-014-QUERY-ED-ED-EDIT-439
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-014
 * boundary: in=NoInput | out=UdeCatalogManifest | does_not=own_decision
 */
export function collectUdeCatalogManifest(): UdeCatalogManifest {
  const base = udeOpCatalogJson as UdeCatalogManifest;
  const domains: Record<string, UdeCatalogDomainEntry> = {};
  for (const [domain, entry] of Object.entries(base.domains)) {
    const ext = dynamicDomainExtensions.get(domain);
    if (!ext) {
      domains[domain] = entry;
      continue;
    }
    domains[domain] = {
      ...entry,
      ...ext,
      keywords: ext.keywords ? Array.from(new Set([...(entry.keywords ?? []), ...ext.keywords])) : entry.keywords,
      ops: ext.ops ? [...entry.ops, ...ext.ops] : entry.ops,
    };
  }
  for (const [domain, ext] of dynamicDomainExtensions.entries()) {
    if (!(domain in domains) && ext.summary && ext.ops) {
      domains[domain] = {
        summary: ext.summary,
        keywords: ext.keywords ?? [],
        ops: ext.ops,
      };
    }
  }
  return {
    version: base.version,
    domains,
  };
}

/** 提取目录中声明的全部算子名（供单测与完备性自检）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-014-QUERY-ED-ED-EDIT-440
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-014
 * boundary: in=OptionalManifest | out=DeclaredCatalogOpList | does_not=own_decision
 */
export function listDeclaredCatalogOps(manifest: UdeCatalogManifest = collectUdeCatalogManifest()): string[] {
  const ops: string[] = [];
  for (const domain of Object.values(manifest.domains)) {
    for (const item of domain.ops) {
      ops.push(item.op);
    }
  }
  return ops;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-014-QUERY-ED-ED-EDIT-441
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-014
 * boundary: in=NoInput | out=DeclaredNodeTypeList | does_not=own_decision
 */
export function getDeclaredBlockNodeTypes(): readonly string[] {
  const manifest = collectUdeCatalogManifest();
  return manifest.domains.block?.supportedNodeTypes ?? [];
}

/**
 * @GOV
 * codes:    BR-ED-DATA-014-QUERY-ED-ED-EDIT-442
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-014
 * boundary: in=NoInput | out=DeclaredVisualKindList | does_not=own_decision
 */
export function getDeclaredVisualKinds(): readonly string[] {
  const manifest = collectUdeCatalogManifest();
  return manifest.domains.object?.supportedVisualKinds ?? [];
}

/**
 * @GOV
 * codes:    BR-ED-DATA-014-QUERY-ED-ED-EDIT-443
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-014
 * boundary: in=NoInput | out=CatalogVerificationResult | does_not=own_decision
 */
export function verifyCatalogMatchesImplementation(): {
  missingInCatalog: string[];
  extraInCatalog: string[];
  missingNodeTypes: string[];
  missingVisualKinds: UdeVisualKind[];
} {
  const declaredOps = new Set(listDeclaredCatalogOps());
  const implOps = new Set<string>(UDE_IMPLEMENTED_ALL_OPS);
  const missingInCatalog = Array.from(implOps).filter((op) => !declaredOps.has(op));
  const extraInCatalog = Array.from(declaredOps).filter((op) => !implOps.has(op));

  const declaredNodeTypes = new Set(getDeclaredBlockNodeTypes());
  const missingNodeTypes = UDE_IMPLEMENTED_BLOCK_NODE_TYPES.filter((t) => !declaredNodeTypes.has(t));

  const declaredVisuals = new Set(getDeclaredVisualKinds());
  const missingVisualKinds = UDE_IMPLEMENTED_VISUAL_KINDS.filter((k) => !declaredVisuals.has(k));

  return { missingInCatalog, extraInCatalog, missingNodeTypes, missingVisualKinds };
}

/** 前端挂载时将编辑器真实能力目录热同步至后端 `docx_op_catalog` 内存缓存。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-014-API-ED-ED-EDIT-362
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-014
 * boundary: in=NoInput | out=SyncedCatalogManifest | does_not=own_decision
 */
export async function syncUdeOpCatalogNow(): Promise<UdeCatalogManifest> {
  const manifest = collectUdeCatalogManifest();
  try {
    await invoke("sys_sync_ude_op_catalog", { catalog: manifest });
  } catch {
    /* 非 Tauri 环境（纯浏览器/单测）静默忽略，后端回落至同源编译期内嵌 ude_op_catalog.json */
  }
  return manifest;
}
