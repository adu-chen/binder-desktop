/**
 * AST 记忆库前端 Service 层（X-SEQ-002 / BR-SYS-DATA-007）：
 * 承接 `MemoryPanel` 只读列表查询，避免 UI 组件直调 `invoke("dispatch")`。
 */

import { callCommand } from "./ipcClient";

export interface MemoryEntryDto {
  entryId: string;
  memoryKind: string;
  content: string;
  status: string;
  originTurn: string;
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-007-API-AST-AST-MEMORY-002
 * type:     API
 * chain:    AST-MEMORY
 * rules:    BR-SYS-DATA-007
 * term_ref: TERM-AST-002
 * boundary: in=ActiveWorkspaceContext | out=ReadOnlyMemoryEntryDtoList | does_not=auto_write_or_auto_inject_memory_into_agent_turn
 */
export async function listMemoryEntries(): Promise<MemoryEntryDto[]> {
  return callCommand<MemoryEntryDto[]>("ast.list_entries", {}, "ast");
}
