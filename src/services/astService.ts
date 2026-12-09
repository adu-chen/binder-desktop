/**
 * AST 记忆库前端 Service 层（X-SEQ-002 / BR-SYS-DATA-007 / BR-AST-DATA-003）：
 * 承接 `MemoryPanel` 的列表与增删改查/启停，避免 UI 组件直调 `invoke("dispatch")`。
 */

import { callCommand } from "./ipcClient";

export type MemoryScope = "session" | "workspace" | "user";
export type MemorySourceTier = "manual" | "explicit" | "confirmed" | "auto";

export interface MemoryEntryDto {
  entryId: string;
  memoryKind: string;
  content: string;
  status: string;
  enabled: boolean;
  originTurn: string;
  sourceTier?: MemorySourceTier;
  createdAt: number;
  scope: MemoryScope;
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-007-API-AST-AST-MEMORY-950, BR-AST-DATA-003-API-AST-AST-MEMORY-950
 * type:     API
 * chain:    AST-MEMORY
 * rules:    BR-SYS-DATA-007, BR-AST-DATA-003
 * term_ref: TERM-AST-002, TERM-AST-003
 * boundary: in=ActiveWorkspaceContext | out=ManageableMemoryEntryDtoListWithEntryIdScopeEnabled | does_not=auto_write_or_auto_inject_memory_into_agent_turn
 */
export async function listMemoryEntries(): Promise<MemoryEntryDto[]> {
  return callCommand<MemoryEntryDto[]>("ast.list_entries", {}, "ast");
}

/**
 * @GOV
 * codes:    BR-AST-DATA-001-API-AST-AST-MEMORY-951, BR-AST-DATA-004-API-AST-AST-MEMORY-951
 * type:     API
 * chain:    AST-MEMORY
 * rules:    BR-AST-DATA-001, BR-AST-DATA-004
 * term_ref: TERM-AST-002, TERM-AST-003
 * boundary: in=ScopeKindContent | out=CreatedOrDedupedEntryId | does_not=writeProjectFactsIntoUserScope
 */
export async function createMemoryEntry(input: {
  scope: MemoryScope;
  kind: string;
  content: string;
}): Promise<{ entryId: string; scope: MemoryScope; deduped: boolean }> {
  return callCommand("ast.create_entry", input, "ast");
}

/**
 * @GOV
 * codes:    BR-AST-STATE-001-API-AST-AST-MEMORY-952, BR-AST-DATA-004-API-AST-AST-MEMORY-952
 * type:     API
 * chain:    AST-MEMORY
 * rules:    BR-AST-STATE-001, BR-AST-DATA-004
 * term_ref: TERM-AST-002, TERM-AST-003
 * boundary: in=EntryIdContent | out=UpdatedActiveEntry | does_not=reviveRevokedEntry
 */
export async function updateMemoryEntry(entryId: string, content: string): Promise<void> {
  await callCommand("ast.update_entry", { entryId, content }, "ast");
}

/**
 * @GOV
 * codes:    BR-AST-DATA-002-API-AST-AST-MEMORY-953, BR-AST-DATA-003-API-AST-AST-MEMORY-953
 * type:     API
 * chain:    AST-MEMORY
 * rules:    BR-AST-DATA-002, BR-AST-DATA-003
 * term_ref: TERM-AST-003
 * boundary: in=EntryIdEnabled | out=SupplyToggledActiveEntry | does_not=changeLifecycleStatus
 */
export async function setMemoryEntryEnabled(entryId: string, enabled: boolean): Promise<void> {
  await callCommand("ast.set_entry_enabled", { entryId, enabled }, "ast");
}

/**
 * @GOV
 * codes:    BR-AST-STATE-001-API-AST-AST-MEMORY-954, BR-AST-DATA-003-API-AST-AST-MEMORY-954
 * type:     API
 * chain:    AST-MEMORY
 * rules:    BR-AST-STATE-001, BR-AST-DATA-003
 * term_ref: TERM-AST-002, TERM-AST-003
 * boundary: in=EntryId | out=RevokedEntry(supplyStops,irreversible) | does_not=deletePhysicalRowOrRevive
 */
export async function revokeMemoryEntry(entryId: string, sessionId?: string): Promise<void> {
  await callCommand(
    "ast.revoke_entry",
    sessionId ? { entryId, sessionId } : { entryId },
    "ast",
  );
}

export interface ReclassifyMemoryResult {
  entryId: string;
  oldEntryId: string;
  fromScope: MemoryScope;
  toScope: MemoryScope;
  scope: MemoryScope;
}

/**
 * @GOV
 * codes:    BR-AST-STATE-002-API-AST-AST-MEMORY-955
 * type:     API
 * chain:    AST-MEMORY
 * rules:    BR-AST-STATE-002
 * term_ref: TERM-AST-004
 * boundary: in=EntryIdTargetScopeSessionId | out=ReclassifiedEntry(oldRevokedNewActive) | does_not=mutateOtherScopeEntries
 */
export async function reclassifyMemory(
  entryId: string,
  targetScope: MemoryScope,
  sessionId?: string,
): Promise<ReclassifyMemoryResult> {
  return await callCommand<ReclassifyMemoryResult>(
    "ast.reclassify_memory",
    { entryId, targetScope, ...(sessionId ? { sessionId } : {}) },
    "ast",
  );
}

/**
 * @GOV
 * codes:    BR-AST-DATA-004-API-AST-AST-MEMORY-956
 * type:     API
 * chain:    AST-MEMORY
 * rules:    BR-AST-DATA-004
 * term_ref: TERM-AST-002
 * boundary: in=EntryId | out=ConfirmedHumanAuthorityEntry(autoPromotedToL2) | does_not=reviveRevokedEntry
 */
export async function confirmMemoryEntry(entryId: string): Promise<void> {
  await callCommand("ast.confirm_entry", { entryId }, "ast");
}
