import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

const FOLLOW_THRESHOLD_PX = 24;
const JUMP_BUTTON_MIN_OVERFLOW_PX = 96;

/**
 * 手势归因贴底滚动 Hook：
 * - 显式区分用户上滑阅读手势（wheel/touchstart/pointerdown/keydown）与程序增长；
 * - 用户一旦上滑，立即暂停自动跟随，不被高速流式输出或 Mermaid 异步撑高强行拉回底部；
 * - 用户手动滚回距底部 <= 24px 或点击「回到底部」/切换会话时恢复跟随。
 */
/**
 * @GOV
 * codes:    BR-AG-UI-001-RB-AG-AG-TURN-030
 * type:     RB
 * chain:    AG-TURN
 * rules:    BR-AG-UI-001
 * boundary: in=ScrollFollowOptions | out=ScrollFollowHandle | does_not=own_db_truth | consumer=BR-AG-UI-001
 */
export function useChatScrollFollow(
  contentRef: RefObject<HTMLElement | null>,
  endRef: RefObject<HTMLElement | null>,
  sessionId: string,
  followSignal: unknown,
) {
  const followingRef = useRef(true);
  const programmaticRef = useRef(false);
  const [showJumpToBottom, setShowJumpToBottom] = useState(false);

  const getScroller = useCallback((): HTMLElement | null => {
    return (endRef.current?.closest(".chatpanel-scroll") as HTMLElement | null) ?? null;
  }, [endRef]);

  const applyScrollToBottom = useCallback((el: HTMLElement) => {
    programmaticRef.current = true;
    el.scrollTop = el.scrollHeight;
    queueMicrotask(() => {
      programmaticRef.current = false;
    });
  }, []);

  const scrollToBottom = useCallback(() => {
    const el = getScroller();
    if (!el) return;
    followingRef.current = true;
    setShowJumpToBottom(false);
    applyScrollToBottom(el);
  }, [applyScrollToBottom, getScroller]);

  useEffect(() => {
    const el = getScroller();
    if (!el) return;

    const pauseFollowIfAway = () => {
      const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
      if (dist > FOLLOW_THRESHOLD_PX) {
        followingRef.current = false;
        setShowJumpToBottom(el.scrollHeight > el.clientHeight + JUMP_BUTTON_MIN_OVERFLOW_PX);
      }
    };

    const onWheel = (event: WheelEvent) => {
      if (event.deltaY < 0) {
        followingRef.current = false;
        if (el.scrollHeight > el.clientHeight + JUMP_BUTTON_MIN_OVERFLOW_PX) {
          setShowJumpToBottom(true);
        }
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "ArrowUp" || event.key === "PageUp" || event.key === "Home") {
        followingRef.current = false;
        if (el.scrollHeight > el.clientHeight + JUMP_BUTTON_MIN_OVERFLOW_PX) {
          setShowJumpToBottom(true);
        }
      }
    };

    const onScroll = () => {
      if (programmaticRef.current) return;
      const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
      const atBottom = dist <= FOLLOW_THRESHOLD_PX;
      if (atBottom) {
        followingRef.current = true;
        setShowJumpToBottom(false);
      } else {
        followingRef.current = false;
        setShowJumpToBottom(el.scrollHeight > el.clientHeight + JUMP_BUTTON_MIN_OVERFLOW_PX);
      }
    };

    el.addEventListener("wheel", onWheel, { passive: true });
    el.addEventListener("touchstart", pauseFollowIfAway, { passive: true });
    el.addEventListener("pointerdown", pauseFollowIfAway, { passive: true });
    el.addEventListener("keydown", onKeyDown);
    el.addEventListener("scroll", onScroll, { passive: true });
    onScroll();

    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("touchstart", pauseFollowIfAway);
      el.removeEventListener("pointerdown", pauseFollowIfAway);
      el.removeEventListener("keydown", onKeyDown);
      el.removeEventListener("scroll", onScroll);
    };
  }, [getScroller]);

  useEffect(() => {
    const node = contentRef.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (!followingRef.current) return;
      const el = getScroller();
      if (el) applyScrollToBottom(el);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [applyScrollToBottom, contentRef, getScroller]);

  useEffect(() => {
    followingRef.current = true;
    setShowJumpToBottom(false);
  }, [sessionId]);

  useEffect(() => {
    if (!followingRef.current) return;
    const el = getScroller();
    if (el) applyScrollToBottom(el);
  }, [applyScrollToBottom, followSignal, getScroller, sessionId]);

  return { showJumpToBottom, scrollToBottom };
}
