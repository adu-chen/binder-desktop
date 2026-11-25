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
export function registerWorkspaceCollection<T extends { clear(): void }>(collection: T): T {
  registeredCollections.add(collection);
  return collection;
}

export function currentWorkspaceEpoch(): number {
  return workspaceEpoch;
}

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
export function resetWorkspaceRuntime(): void {
  workspaceEpoch += 1;
  for (const collection of registeredCollections) {
    collection.clear();
  }
}
