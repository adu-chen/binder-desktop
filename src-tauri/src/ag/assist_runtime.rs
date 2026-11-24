//! AG-ASSIST command、终态去重与状态事件编排。

use super::assist_prompt::{build_assist_messages, AssistPromptInput};
use crate::ipc::IpcError;
use crate::{ag, ent, sm_events, AppState};
use std::collections::{HashMap, VecDeque};
use std::sync::{Mutex, OnceLock};
use tauri::State;

/// 单进程内终态去重表容量上限，避免长写作会话下 `assist_terminals` 无界增长。
const MAX_ASSIST_TERMINALS: usize = 256;
/// `autocomplete` 3 条 50–100 字续写的输出 token 封顶。
const ASSIST_AUTOCOMPLETE_MAX_TOKENS: usize = 512;
/// `inline` 局部改写/插入的输出 token 封顶。
const ASSIST_INLINE_MAX_TOKENS: usize = 2_048;

fn assist_inflight_map() -> &'static Mutex<HashMap<String, ent::gateway::AssistCancelSignal>> {
    static MAP: OnceLock<Mutex<HashMap<String, ent::gateway::AssistCancelSignal>>> =
        OnceLock::new();
    MAP.get_or_init(|| Mutex::new(HashMap::new()))
}

fn assist_terminal_order() -> &'static Mutex<VecDeque<String>> {
    static ORDER: OnceLock<Mutex<VecDeque<String>>> = OnceLock::new();
    ORDER.get_or_init(|| Mutex::new(VecDeque::new()))
}

struct InflightAssistGuard {
    assist_id: String,
}

impl Drop for InflightAssistGuard {
    fn drop(&mut self) {
        if let Ok(mut map) = assist_inflight_map().lock() {
            map.remove(&self.assist_id);
        }
    }
}

/// 注册当前在途辅助请求并抢占取消先前未结束的旧请求（单飞 latest-wins）。
fn register_assist_inflight(
    assist_id: &str,
) -> (ent::gateway::AssistCancelSignal, InflightAssistGuard) {
    let signal = ent::gateway::AssistCancelSignal::new();
    let old_signals: Vec<ent::gateway::AssistCancelSignal> =
        if let Ok(mut map) = assist_inflight_map().lock() {
            let prev = map
                .iter()
                .filter(|(old_id, _)| old_id.as_str() != assist_id)
                .map(|(_, sig)| sig.clone())
                .collect();
            map.insert(assist_id.to_string(), signal.clone());
            prev
        } else {
            Vec::new()
        };
    for old_sig in old_signals {
        old_sig.cancel();
    }
    (
        signal,
        InflightAssistGuard {
            assist_id: assist_id.to_string(),
        },
    )
}

/// 立即取消指定 `assist_id` 的在途 HTTP/SSE 流（`ag_finish_assist` 调用，幂等）。
fn cancel_assist_inflight(assist_id: &str) {
    let removed = if let Ok(mut map) = assist_inflight_map().lock() {
        map.remove(assist_id)
    } else {
        None
    };
    if let Some(sig) = removed {
        sig.cancel();
    }
}

fn emit_ag03(app: &tauri::AppHandle, assist_id: &str, st: ag::assist::AssistState) {
    sm_events::emit_sm_state(
        app,
        sm_events::SmStatePayload::new(
            "SM-AG-03",
            assist_id,
            &format!("{st:?}"),
            ag::assist::is_terminal(st),
        ),
    );
}

fn mark_assist_terminal_in(
    terminals: &mut HashMap<String, ag::assist::AssistState>,
    assist_id: &str,
    st: ag::assist::AssistState,
) {
    if !ag::assist::is_terminal(st) {
        return;
    }
    let inserted = terminals.insert(assist_id.to_string(), st).is_none();
    if let Ok(mut order) = assist_terminal_order().lock() {
        if inserted {
            order.push_back(assist_id.to_string());
        }
        while terminals.len() > MAX_ASSIST_TERMINALS {
            if let Some(oldest) = order.pop_front() {
                terminals.remove(&oldest);
            } else {
                break;
            }
        }
    }
}

fn mark_assist_terminal(state: &AppState, assist_id: &str, st: ag::assist::AssistState) {
    if ag::assist::is_terminal(st) {
        if let Ok(mut terminals) = state.assist_terminals.lock() {
            mark_assist_terminal_in(&mut terminals, assist_id, st);
        }
    }
}

fn assist_is_terminal(state: &AppState, assist_id: &str) -> bool {
    state
        .assist_terminals
        .lock()
        .map(|terminals| terminals.contains_key(assist_id))
        .unwrap_or(false)
}

/// 辅助产出（A-AG-I-P-01 `ag.request_assist`）：候选或空。
#[derive(serde::Serialize)]
pub(crate) struct AssistResult {
    /// 前端 requestId；用于 latest-wins，旧响应由前端丢弃。
    request_id: String,
    /// 候选文本；门禁不可用 / 失败 / 空产出 → None（前端静默不提供，不打断编辑）。
    candidate: Option<String>,
    /// 辅助续写候选列表；autocomplete 期望最多 3 个。
    candidates: Vec<String>,
    /// 内部诊断原因；前端不直接暴露给普通用户。
    failure_reason: Option<String>,
}

/**
 * @GOV
 * codes:    BR-AG-STATE-003-EFFECT-AG-AG-ASSIST-010
 * type:     EFFECT
 * chain:    AG-ASSIST
 * rules:    BR-AG-STATE-003
 * boundary: in=AssistTerminalEvent(acceptOrDismissOrAnchorLost) | out=DeduplicatedAssistTerminalState | does_not=callProviderOrToolOrWriteEditorOrCreateSecondTerminal | consumer=BR-AG-STATE-003
 */
#[tauri::command]
pub(crate) fn ag_finish_assist(
    assist_id: String,
    event: String,
    state: State<'_, AppState>,
    app: tauri::AppHandle,
) -> Result<(), IpcError> {
    use ag::assist::{transition, AssistEvent, AssistState};

    cancel_assist_inflight(&assist_id);
    if assist_is_terminal(&state, &assist_id) {
        return Ok(());
    }

    let event = match event.as_str() {
        "accept" => AssistEvent::Accept,
        "dismiss" => AssistEvent::Dismiss,
        "anchor_lost" => AssistEvent::AnchorLost,
        _ => {
            return Err(IpcError::new(
                "AG_ASSIST_FINISH_EVENT_INVALID",
                "未知辅助终态事件：仅支持 accept/dismiss/anchor_lost",
                false,
                false,
            ))
        }
    };
    let st = transition(AssistState::Presenting, event).ok_or_else(|| {
        IpcError::new("AG_ASSIST_FINISH_INVALID", "辅助终态转移无效", false, false)
    })?;
    mark_assist_terminal(&state, &assist_id, st);
    emit_ag03(&app, &assist_id, st);
    Ok(())
}

/**
 * @GOV
 * codes:    BR-AG-STATE-003-EFFECT-AG-AG-ASSIST-001, BR-AG-VERIFY-001-EFFECT-AG-AG-ASSIST-001
 * type:     EFFECT
 * chain:    AG-ASSIST
 * rules:    BR-AG-STATE-003, BR-AG-VERIFY-001
 * boundary: in=AssistRequest | out=AssistCandidate(gateGatedSilentOnDenyOrFailNeverInterruptsEditing) | delegate=ent::gateway::check_gate | does_not=mutateDocumentLogicalState | consumer=BR-AG-STATE-003,BR-AG-VERIFY-001
 */
/// 命令 `ag_request_assist`（A-AG-I-P-01 request_assist · SM-AG-03 · 独立 async，不走 dispatch 信封）：
/// 前端经 SM-AG-03 节流（Idle→Throttling）后调本命令承接 throttlePass 之后。**门禁前置**（BR-AG-VERIFY-001）：
/// 门禁不可用 → ThrottlePass{false}→Idle，静默返回空候选（不报错、不打断编辑）；可用 → Requesting → 经网关
/// 单次产出 → CandidateOk→Presenting（回候选）/ RequestFail→Idle（静默）。采纳=用户编辑（前端经 ED，非本命令）。
/// 节流参数/成本策略延实现期标定（AG-03，A-AG-M-S-01 §4）。
#[tauri::command]
pub(crate) async fn ag_request_assist(
    assist_id: String,
    kind: String, // "inline"（⌘K 改写）/ "autocomplete"（⌘J 续写）
    doc_path: Option<String>,
    load_seq: Option<i64>,
    block_id: Option<String>,
    start: Option<i64>,
    end: Option<i64>,
    instruction: Option<String>, // inline：改写指令
    selection: Option<String>,   // inline：选区原文
    prefix: Option<String>,      // autocomplete：光标前文本
    before: Option<String>,      // 触发锚点前文指纹
    after: Option<String>,       // 触发锚点后文指纹
    base_text: Option<String>,   // inline refine：上一轮候选
    provider: Option<String>,
    model: Option<String>,
    state: State<'_, AppState>,
    app: tauri::AppHandle,
) -> Result<AssistResult, IpcError> {
    use ag::assist::{transition, AssistEvent, AssistState};
    use ent::gateway::GateOutcome;
    let _ = (&load_seq, &block_id, &start, &end);

    let empty = |failure_reason: Option<&'static str>| AssistResult {
        request_id: assist_id.clone(),
        candidate: None,
        candidates: Vec::new(),
        failure_reason: failure_reason.map(str::to_string),
    };

    if assist_is_terminal(&state, &assist_id) {
        ag::dev_log::emit(
            "AG_ASSIST",
            "WARN",
            Some(&assist_id),
            None,
            None,
            "assist.skipped",
            &format!("kind={kind} reason=stale_request"),
            None,
            None,
        );
        return Ok(empty(Some("stale_request")));
    }

    if kind != "inline" && kind != "autocomplete" {
        return Err(IpcError::new(
            "AG_ASSIST_KIND_INVALID",
            "未知辅助类型：仅支持 inline 或 autocomplete",
            false,
            false,
        ));
    }

    let (cancel_signal, _inflight_guard) = register_assist_inflight(&assist_id);

    // 门禁前置（BR-AG-VERIFY-001 / X-SEQ-001）：每次辅助调用均先提交令牌给服务端/GW 裁决；
    // 注册在门禁之前，使新请求或取消能立即中断在途 check_gate，避免陈旧请求继续占用后续生成。
    let gate_result = {
        let gate_fut = ent::gateway::check_gate();
        let cancel_fut = cancel_signal.cancelled();
        futures_util::pin_mut!(gate_fut, cancel_fut);
        match futures_util::future::select(gate_fut, cancel_fut).await {
            futures_util::future::Either::Left((result, _)) => Some(result),
            futures_util::future::Either::Right(((), _)) => None,
        }
    };
    let Some(gate_result) = gate_result else {
        return Ok(empty(Some("stale_request")));
    };
    let gate_state = match gate_result {
        Ok(GateOutcome::Pass) => {
            ag::dev_log::emit(
                "AG_ASSIST",
                "INFO",
                Some(&assist_id),
                None,
                None,
                "assist.gate",
                &format!("kind={kind} gate=pass"),
                None,
                None,
            );
            ag::turn::GateState::Passed
        }
        Ok(GateOutcome::Deny) => {
            ag::dev_log::emit(
                "AG_ASSIST",
                "WARN",
                Some(&assist_id),
                None,
                None,
                "assist.gate",
                &format!("kind={kind} gate=deny"),
                None,
                None,
            );
            ag::turn::GateState::Denied
        }
        Err(e) => {
            ag::dev_log::emit(
                "AG_ASSIST",
                "ERROR",
                Some(&assist_id),
                None,
                None,
                "assist.gate",
                &format!("kind={kind} gate=offline code={}", e.code),
                None,
                None,
            );
            ag::turn::GateState::Offline
        }
    };
    let gate_ok = ag::turn::ensure_gate_passed(gate_state).is_ok();
    // 前端已 debounce 至 Throttling；本命令承接 throttlePass{gate_available}。
    let after_throttle = transition(
        AssistState::Throttling,
        AssistEvent::ThrottlePass {
            gate_available: gate_ok,
        },
    )
    .unwrap_or(AssistState::Idle);
    emit_ag03(&app, &assist_id, after_throttle);
    if after_throttle != AssistState::Requesting {
        // 门禁不可用：静默不提供（SM-AG-03 ThrottlePass{false}→Idle）。
        let reason = match gate_state {
            ag::turn::GateState::Denied => "gate_denied",
            ag::turn::GateState::Offline => "gate_offline",
            _ => "gate_unavailable",
        };
        return Ok(empty(Some(reason)));
    }

    // 组装轻量辅助消息（无对话历史；按 assist kind 选择专用 system prompt，避免 JSON/单正文契约混用）。
    let provider = provider.unwrap_or_else(|| "deepseek".to_string());
    let model = model.unwrap_or_else(|| ent::gateway::default_model(&provider));
    let messages = build_assist_messages(AssistPromptInput {
        kind: &kind,
        doc_path: doc_path.as_deref(),
        instruction: instruction.as_deref(),
        selection: selection.as_deref(),
        prefix: prefix.as_deref(),
        before: before.as_deref(),
        after: after.as_deref(),
        base_text: base_text.as_deref(),
    });

    if cancel_signal.is_cancelled() || assist_is_terminal(&state, &assist_id) {
        return Ok(empty(Some("stale_request")));
    }
    let max_tokens = Some(if kind == "autocomplete" {
        ASSIST_AUTOCOMPLETE_MAX_TOKENS
    } else {
        ASSIST_INLINE_MAX_TOKENS
    });

    use tauri::Emitter;
    let stream_app = app.clone();
    let stream_assist_id = assist_id.clone();
    let mut stream_forwarder = move |delta: &str| {
        if !delta.is_empty() {
            let _ = stream_app.emit(
                "ag-assist-chunk",
                serde_json::json!({
                    "requestId": stream_assist_id,
                    "chunk": delta,
                }),
            );
        }
    };
    let chunk_cb: Option<&mut (dyn FnMut(&str) + Send)> = if kind == "inline" {
        Some(&mut stream_forwarder)
    } else {
        None
    };
    match ent::gateway::assist_complete_stream(
        &provider,
        &model,
        &messages,
        max_tokens,
        Some(&cancel_signal),
        chunk_cb,
    )
    .await
    {
        Ok(text) if !text.trim().is_empty() => {
            if assist_is_terminal(&state, &assist_id) {
                ag::dev_log::emit(
                    "AG_ASSIST",
                    "WARN",
                    Some(&assist_id),
                    None,
                    None,
                    "assist.skipped",
                    &format!("kind={kind} reason=stale_request_after_response"),
                    None,
                    None,
                );
                return Ok(empty(Some("stale_request")));
            }
            if kind == "autocomplete" {
                let candidates = ag::assist::parse_autocomplete_candidates(&text);
                if candidates.len() != 3 {
                    ag::dev_log::emit(
                        "AG_ASSIST",
                        "WARN",
                        Some(&assist_id),
                        None,
                        None,
                        "assist.failed",
                        &format!(
                            "kind={kind} failure=parse_underflow raw_chars={} parsed_count={}",
                            text.chars().count(),
                            candidates.len()
                        ),
                        None,
                        None,
                    );
                    let st = transition(AssistState::Requesting, AssistEvent::CandidateUnderflow)
                        .expect("Requesting+CandidateUnderflow→Presenting");
                    emit_ag03(&app, &assist_id, st);
                    return Ok(empty(Some("parse_underflow")));
                }
                ag::dev_log::emit(
                    "AG_ASSIST",
                    "INFO",
                    Some(&assist_id),
                    None,
                    None,
                    "assist.completed",
                    &format!("kind={kind} raw_chars={} parsed_count=3", text.chars().count()),
                    None,
                    None,
                );
                let st = transition(AssistState::Requesting, AssistEvent::CandidateOk)
                    .expect("Requesting+CandidateOk→Presenting");
                emit_ag03(&app, &assist_id, st);
                return Ok(AssistResult {
                    request_id: assist_id,
                    candidate: candidates.first().cloned(),
                    candidates,
                    failure_reason: None,
                });
            }
            ag::dev_log::emit(
                "AG_ASSIST",
                "INFO",
                Some(&assist_id),
                None,
                None,
                "assist.completed",
                &format!("kind={kind} raw_chars={}", text.chars().count()),
                None,
                None,
            );
            let st = transition(AssistState::Requesting, AssistEvent::CandidateOk)
                .expect("Requesting+CandidateOk→Presenting");
            emit_ag03(&app, &assist_id, st);
            Ok(AssistResult {
                request_id: assist_id,
                candidate: Some(text.trim().to_string()),
                candidates: Vec::new(),
                failure_reason: None,
            })
        }
        Ok(_) => {
            ag::dev_log::emit(
                "AG_ASSIST",
                "WARN",
                Some(&assist_id),
                None,
                None,
                "assist.failed",
                &format!("kind={kind} failure=empty_output"),
                None,
                None,
            );
            // 失败 / 空产出：静默回 Idle（不弹错误、不打断编辑，SM-AG-03 RequestFail）。
            if !assist_is_terminal(&state, &assist_id) {
                let st = transition(AssistState::Requesting, AssistEvent::RequestFail)
                    .expect("Requesting+RequestFail→Idle");
                emit_ag03(&app, &assist_id, st);
            }
            Ok(empty(Some("empty_output")))
        }
        Err(e) if e.code == "AG_ASSIST_CANCELLED" => {
            ag::dev_log::emit(
                "AG_ASSIST",
                "WARN",
                Some(&assist_id),
                None,
                None,
                "assist.skipped",
                &format!("kind={kind} reason=cancelled_inflight"),
                None,
                None,
            );
            Ok(empty(Some("stale_request")))
        }
        Err(e) => {
            ag::dev_log::emit(
                "AG_ASSIST",
                "ERROR",
                Some(&assist_id),
                None,
                None,
                "assist.failed",
                &format!("kind={kind} failure=gateway_error code={}", e.code),
                None,
                None,
            );
            if !assist_is_terminal(&state, &assist_id) {
                let st = transition(AssistState::Requesting, AssistEvent::RequestFail)
                    .expect("Requesting+RequestFail→Idle");
                emit_ag03(&app, &assist_id, st);
            }
            Ok(empty(Some("gateway_error")))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ag::assist::AssistState;

    #[test]
    fn register_assist_inflight_supersedes_previous_and_cancel_notifies_immediately() {
        let (sig1, _g1) = register_assist_inflight("m6-test-1");
        assert!(!sig1.is_cancelled());
        let (sig2, _g2) = register_assist_inflight("m6-test-2");
        assert!(sig1.is_cancelled(), "newer assist must immediately cancel previous inflight");
        assert!(!sig2.is_cancelled());
        cancel_assist_inflight("m6-test-2");
        assert!(sig2.is_cancelled(), "explicit cancel must signal inflight receiver");
    }

    #[test]
    fn mark_assist_terminal_bounds_map_to_max_capacity() {
        let mut terminals = HashMap::new();
        for i in 0..(MAX_ASSIST_TERMINALS + 20) {
            mark_assist_terminal_in(&mut terminals, &format!("m6-term-{i}"), AssistState::Dismissed);
        }
        assert!(terminals.len() <= MAX_ASSIST_TERMINALS);
        assert!(terminals.contains_key(&format!("m6-term-{}", MAX_ASSIST_TERMINALS + 19)));
    }
}
