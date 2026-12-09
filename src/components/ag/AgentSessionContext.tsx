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

/**
 * @GOV
 * codes:    BR-AG-STATE-001-RB-AG-AG-TURN-017
 * type:     RB
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-001
 * boundary: in=ProviderProps | out=AgentSessionContextValue | does_not=own_db_truth | consumer=BR-AG-STATE-001
 */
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

/**
 * @GOV
 * codes:    BR-AG-STATE-001-RB-AG-AG-TURN-018
 * type:     RB
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-001
 * boundary: in=NoInput | out=AgentWindowMode | does_not=own_db_truth | consumer=BR-AG-STATE-001
 */
export function useAgentWindowMode(): AgentWindowMode {
  return useContext(AgentSessionContext).windowMode;
}

/**
 * @GOV
 * codes:    BR-AG-STATE-001-RB-AG-AG-TURN-019
 * type:     RB
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-001
 * boundary: in=NoInput | out=BoundSessionIdOrUndefined | does_not=own_db_truth | consumer=BR-AG-STATE-001
 */
export function useBoundSessionIdOverride(): string | undefined {
  return useContext(AgentSessionContext).sessionId;
}

/** 按绑定会话 ID 或当前停靠会话 ID 解析对应 AgSession。 */
/**
 * @GOV
 * codes:    UTIL-AG-AG-TURN-022
 * type:     UTIL
 * chain:    AG-TURN
 * rules:    []
 * boundary: in=AgStateAndBoundSessionId | out=BoundAgSession | does_not=own_decision
 */
export function selectBoundSession(state: AgState, boundSessionId?: string): AgSession {
  if (boundSessionId) {
    const matched = state.sessions.find((s) => s.id === boundSessionId);
    if (matched) return matched;
  }
  return activeSession(state);
}

/** 返回当前 AgentPanel 绑定的会话 ID（悬浮窗返回固定 sessionId，停靠窗返回 activeSessionId）。 */
/**
 * @GOV
 * codes:    BR-AG-STATE-001-RB-AG-AG-TURN-020
 * type:     RB
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-001
 * boundary: in=NoInput | out=ActiveAgentSessionId | does_not=own_db_truth | consumer=BR-AG-STATE-001
 */
export function useAgentSessionId(): string {
  const override = useBoundSessionIdOverride();
  return useAgStoreSelector((s) => selectBoundSession(s, override).id);
}
