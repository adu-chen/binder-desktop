export {
  collectRichBlockAnchorIds,
  deriveDiffAnchor,
  hasLocatableAnchor,
  type DiffAnchor,
  type DiffHostAdapter,
  type DiffHostKind,
  type DiffPreviewMode,
  type HostRollbackResult,
  type LocateOutcome,
} from "./types";

export {
  getDiffHostAdapter,
  notifyDiffHostReady,
  registerDiffHostAdapter,
  resetDiffHostRegistryForTest,
  resolveDiffHostKindForDiff,
  subscribeDiffHostReady,
  unregisterDiffHostAdapter,
  waitForDiffHostReady,
} from "./hostRegistry";

export { locateDiff, needsDocumentSwitchForLocate, tryLocateDiffSync } from "./navigator";

export {
  checkActiveWholeDocLifoGuard,
  computeDiffOverlapDescriptor,
  doDiffsOverlap,
  extractDiffTargetBlockIds,
  resolveReadyHostAdapterForDiff,
  type DiffOverlapDescriptor,
} from "./coordinator";

export {
  buildPendingDiffTargetIndex,
  collectAffectedTargetsForAwareness,
  collectCreatedBlockIdsForAwareness,
  projectAgentDiffAwareness,
  projectSupersededDiffLinks,
  summarizeDiffPairForAgent,
  summarizeDiffTextForAgent,
  type AgentDiffAwarenessItem,
  type ProjectAgentDiffAwarenessOptions,
  type SupersededDiffLink,
} from "./awareness";

export {
  summarizeUdeBatch,
  type UdeBatchSummary,
  type UdeOpCategory,
  type UdeOpSummaryItem,
} from "./udeSummary";
