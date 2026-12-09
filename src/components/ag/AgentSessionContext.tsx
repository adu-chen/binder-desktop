import { createContext, useContext, type ReactNode } from "react";
import { activeSession, useAgStoreSelector, type AgSession, type AgState } from "../../store/agStore";

export type AgentWindowMode = "docked" | "floating";

export interface AgentSessionContextValue {
  /** 显式绑定的会话 ID；悬浮窗口强制绑定单会话，停靠模式省略则跟随 agStore.activeSessionId。 */
  sessionId?: string;
  windowMode: AgentWindowMode;
}

const AgentSessionContext = createContext<AgentSessionContextValue>({
  windowMode: "docked",
});

export function AgentSessionProvider({
  sessionId,
  windowMode = "docked",
  children,
}: {
  sessionId?: string;
  windowMode?: AgentWindowMode;
  children: ReactNode;
}) {
  return (
    <AgentSessionContext.Provider value={{ sessionId, windowMode }}>
      {children}
    </AgentSessionContext.Provider>
  );
}

export function useAgentWindowMode(): AgentWindowMode {
  return useContext(AgentSessionContext).windowMode;
}

export function useBoundSessionIdOverride(): string | undefined {
  return useContext(AgentSessionContext).sessionId;
}

/** 按绑定会话 ID 或当前停靠会话 ID 解析对应 AgSession。 */
export function selectBoundSession(state: AgState, boundSessionId?: string): AgSession {
  if (boundSessionId) {
    const matched = state.sessions.find((s) => s.id === boundSessionId);
    if (matched) return matched;
  }
  return activeSession(state);
}

/** 返回当前 AgentPanel 绑定的会话 ID（悬浮窗返回固定 sessionId，停靠窗返回 activeSessionId）。 */
export function useAgentSessionId(): string {
  const override = useBoundSessionIdOverride();
  return useAgStoreSelector((s) => selectBoundSession(s, override).id);
}
