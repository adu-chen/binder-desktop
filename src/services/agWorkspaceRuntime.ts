import { workspaceShell } from "../store/workspaceShell";

export interface WorkspaceScope {
  readonly epoch: number;
  readonly workspaceId: string | undefined;
  isCurrent(): boolean;
}

let workspaceEpoch = 0;
const registeredCollections = new Set<{ clear(): void }>();

/**
 * 注册工作区级内存集合（结构不变量）：
 * 任何注册过的 Map/Set 在切换或关闭工作区时由 resetWorkspaceRuntime() 自动清空，
 * 杜绝新增模块级缓存后遗漏 resetAgServiceState() 清理。
 */
/**
 * @GOV
 * codes:    BR-AG-STATE-001-EFFECT-AG-AG-TURN-112
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-001
 * boundary: in=WorkspaceCollection | out=WorkspaceUnsubscribe | effect=memory | does_not=own_db_truth | consumer=BR-AG-STATE-001
 */
export function registerWorkspaceCollection<T extends { clear(): void }>(collection: T): T {
  registeredCollections.add(collection);
  return collection;
}

/**
 * @GOV
 * codes:    BR-AG-STATE-001-QUERY-AG-AG-TURN-070
 * type:     QUERY
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-001
 * boundary: in=NoInput | out=WorkspaceEpochNumber | does_not=own_decision | consumer=BR-AG-STATE-001
 */
export function currentWorkspaceEpoch(): number {
  return workspaceEpoch;
}

/**
 * @GOV
 * codes:    BR-AG-STATE-001-QUERY-AG-AG-TURN-071
 * type:     QUERY
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-001
 * boundary: in=WorkspaceOriginScope | out=ScopeCurrentBoolean | does_not=own_decision | consumer=BR-AG-STATE-001
 */
export function isWorkspaceScopeCurrent(
  originWorkspaceId: string | undefined,
  originEpoch: number,
): boolean {
  return (
    workspaceEpoch === originEpoch
    && workspaceShell.getSnapshot().activeWorkspace?.workspaceId === originWorkspaceId
  );
}

/** 捕获当前工作区作用域快照，供异步链路统一复核。 */
/**
 * @GOV
 * codes:    BR-AG-STATE-001-EFFECT-AG-AG-TURN-113
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-001
 * boundary: in=OptionalWorkspaceId | out=WorkspaceScope | effect=memory | does_not=own_db_truth | consumer=BR-AG-STATE-001
 */
export function captureWorkspaceScope(
  workspaceId: string | undefined = workspaceShell.getSnapshot().activeWorkspace?.workspaceId,
): WorkspaceScope {
  const epoch = workspaceEpoch;
  return {
    epoch,
    workspaceId,
    isCurrent: () => isWorkspaceScopeCurrent(workspaceId, epoch),
  };
}

/** 原子推进工作区 epoch 并清空全部已注册的工作区级集合。 */
/**
 * @GOV
 * codes:    BR-AG-STATE-001-EFFECT-AG-AG-TURN-114
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-001
 * boundary: in=NoInput | out=WorkspaceRuntimeReset | effect=memory | does_not=own_db_truth | consumer=BR-AG-STATE-001
 */
export function resetWorkspaceRuntime(): void {
  workspaceEpoch += 1;
  for (const collection of registeredCollections) {
    collection.clear();
  }
}
