//! Phase 2/4 底座 · 运行中轻量纠偏队列（SteerInbox）。
//!
//! 用户在 Agent 多轮工具循环中发出的补充纠偏不强杀当前回合，而是入队并在当前工具批次结算后的
//! `close_round` 尾部作为 `user` 消息追加，零破坏 Append-Only Prefix KV-Cache。

use std::collections::VecDeque;
use std::sync::{Arc, Mutex};

/**
 * @GOV
 * codes:    BR-AG-STATE-001-EFFECT-AG-AG-TURN-097
 * type:     EFFECT
 * chain:    AG-TURN
 * rules:    BR-AG-STATE-001
 * term_ref: TERM-AG-001
 * boundary: in=MidTurnUserSteerNote | out=TailAppendedSteerQueueForCloseRound | effect=memory | does_not=cancelActiveTurnOrMutateFrozenPrefix | consumer=BR-AG-STATE-001
 */
#[derive(Debug, Default, Clone)]
pub struct SteerInbox {
    queue: Arc<Mutex<VecDeque<String>>>,
}

impl SteerInbox {
    pub fn push(&self, note: impl Into<String>) {
        let text = note.into();
        if text.trim().is_empty() {
            return;
        }
        if let Ok(mut guard) = self.queue.lock() {
            guard.push_back(text);
        }
    }

    pub fn drain_all(&self) -> Vec<String> {
        if let Ok(mut guard) = self.queue.lock() {
            guard.drain(..).collect()
        } else {
            Vec::new()
        }
    }

    pub fn is_empty(&self) -> bool {
        self.queue.lock().map(|g| g.is_empty()).unwrap_or(true)
    }
}
