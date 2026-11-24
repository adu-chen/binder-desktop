//! Phase 2 · 纯内核工具批次调度器（Fail-Closed 6 路只读并发池 + 写工具独占屏障 + 模型原序结算）。

use super::ports::{CoreToolCall, CoreToolOutcome, CoreTurnEvent, ToolHostPort, TurnSinkPort};
use futures_util::stream::{self, StreamExt};
use std::collections::HashMap;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};

pub const MAX_PARALLEL_READ_TOOLS: usize = 6;

/// 参数 JSON 校验失败时的纯内核分块自愈引导（对应 V2 B-3）。
pub const BAD_JSON_SELF_HEAL_HINT: &str = "工具参数不是合法 JSON 对象（常见原因：单次传入正文过长导致引号或转义截断）；本次未执行。请拆小批次（每批 ≤ 2000 字符或 ≤ 4 个块）重新调用，不要一次塞入过多正文。";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ToolBatchSegment {
    ReadRange { start: usize, end: usize },
    Exclusive(usize),
}

/// 将一批工具调用按“连续只读段 + 写/控制独占屏障”切分（生产 `turn_tool_loop` 与纯内核 `execute_tool_batch` 共用单一真相源）。
/// 写屏障之后的只读段绝不在写之前提前预取，保证写后读一致性。
pub fn plan_tool_batch_segments(is_concurrency_safe_flags: &[bool]) -> Vec<ToolBatchSegment> {
    let mut segments = Vec::new();
    let mut idx = 0usize;
    while idx < is_concurrency_safe_flags.len() {
        if is_concurrency_safe_flags[idx] {
            let start = idx;
            while idx < is_concurrency_safe_flags.len() && is_concurrency_safe_flags[idx] {
                idx += 1;
            }
            segments.push(ToolBatchSegment::ReadRange { start, end: idx });
        } else {
            segments.push(ToolBatchSegment::Exclusive(idx));
            idx += 1;
        }
    }
    segments
}

/// 执行一批工具调用：
/// 1. 仅对 JSON 合法且 `host.is_concurrency_safe(name) == true` 的只读调用，按最多 6 路并发预取；
/// 2. 所有写工具严格串行，在前面只读预取结算完成后独占执行；
/// 3. 最终结果严格按模型发出的原始顺序返回并通知 `TurnSinkPort`。
/**
 * @GOV
 * codes:    BR-AG-STATE-002-RB-AG-AG-TOOL-096
 * type:     RB
 * chain:    AG-TOOL
 * rules:    BR-AG-STATE-002
 * term_ref: TERM-AG-002
 * boundary: in=ModelOrderedToolCallBatchAndToolHostPort | out=OriginalOrderToolOutcomesWithReadParallelAndWriteBarrier | effect=memory | does_not=executeWritesConcurrentlyOrReorderReceipts | consumer=BR-AG-STATE-002
 */
pub async fn execute_tool_batch<T: ToolHostPort, K: TurnSinkPort>(
    host: &T,
    sink: &K,
    calls: &[CoreToolCall],
    cancelled: &Arc<AtomicBool>,
) -> Vec<CoreToolOutcome> {
    // 1. 预解析参数 JSON（畸形 JSON 不进入执行，直接产出可执行纠偏提示）
    let mut parsed_args: Vec<Result<serde_json::Value, String>> = Vec::with_capacity(calls.len());
    for call in calls {
        match serde_json::from_str::<serde_json::Value>(&call.arguments) {
            Ok(mut val) if val.is_object() => {
                // 静默剥离遗留 _binderTurn（兼容 V2 B-2）
                if let Some(obj) = val.as_object_mut() {
                    obj.remove("_binderTurn");
                }
                parsed_args.push(Ok(val));
            }
            _ => parsed_args.push(Err(BAD_JSON_SELF_HEAL_HINT.to_string())),
        }
    }

    // 2. 经单一真相源 `plan_tool_batch_segments` 切分“连续只读段 + 独占屏障”，
    //    保证读-写-读顺序下，写后面的读不会提前看到写前旧状态。
    let concurrency_flags: Vec<bool> = calls
        .iter()
        .enumerate()
        .map(|(i, call)| parsed_args[i].is_ok() && host.is_concurrency_safe(&call.name))
        .collect();
    let segments = plan_tool_batch_segments(&concurrency_flags);
    let mut prefetched: HashMap<usize, CoreToolOutcome> = HashMap::new();
    let mut results = Vec::with_capacity(calls.len());

    for segment in segments {
        if cancelled.load(Ordering::Acquire) {
            break;
        }
        match segment {
            ToolBatchSegment::ReadRange { start: seg_start, end: seg_end } => {
                if seg_end - seg_start >= 2 {
                    let tasks: Vec<(usize, &CoreToolCall, &serde_json::Value)> = (seg_start..seg_end)
                        .filter_map(|i| {
                            parsed_args[i].as_ref().ok().map(|v| (i, &calls[i], v))
                        })
                        .collect();
                    for (_, call, _) in &tasks {
                        sink.emit(CoreTurnEvent::ToolStarted {
                            tool_call_id: call.id.clone(),
                            tool_name: call.name.clone(),
                        });
                    }
                    let batch_out: Vec<(usize, CoreToolOutcome)> = stream::iter(tasks.into_iter().map(
                        |(i, call, args)| {
                            let cancel = cancelled.clone();
                            async move { (i, host.execute_tool(call, args, cancel).await) }
                        },
                    ))
                    .buffer_unordered(MAX_PARALLEL_READ_TOOLS)
                    .collect()
                    .await;
                    for (i, out) in batch_out {
                        prefetched.insert(i, out);
                    }
                    // 严格按模型原序结算
                    for i in seg_start..seg_end {
                        if let Some(out) = prefetched.remove(&i) {
                            sink.emit(CoreTurnEvent::ToolFinished {
                                tool_call_id: out.tool_call_id.clone(),
                                tool_name: out.tool_name.clone(),
                                success: out.success,
                            });
                            results.push(out);
                        }
                    }
                } else {
                    let i = seg_start;
                    let call = &calls[i];
                    sink.emit(CoreTurnEvent::ToolStarted {
                        tool_call_id: call.id.clone(),
                        tool_name: call.name.clone(),
                    });
                    let out = host
                        .execute_tool(call, parsed_args[i].as_ref().unwrap(), cancelled.clone())
                        .await;
                    sink.emit(CoreTurnEvent::ToolFinished {
                        tool_call_id: out.tool_call_id.clone(),
                        tool_name: out.tool_name.clone(),
                        success: out.success,
                    });
                    results.push(out);
                }
            }
            ToolBatchSegment::Exclusive(i) => {
                let call = &calls[i];
                sink.emit(CoreTurnEvent::ToolStarted {
                    tool_call_id: call.id.clone(),
                    tool_name: call.name.clone(),
                });
                let out = match &parsed_args[i] {
                    Ok(args) => host.execute_tool(call, args, cancelled.clone()).await,
                    Err(hint) => CoreToolOutcome {
                        tool_call_id: call.id.clone(),
                        tool_name: call.name.clone(),
                        success: false,
                        content: serde_json::json!({
                            "error": {
                                "code": "AG_TOOL_ARGUMENTS_INVALID",
                                "message": hint,
                            }
                        })
                        .to_string(),
                    },
                };
                sink.emit(CoreTurnEvent::ToolFinished {
                    tool_call_id: out.tool_call_id.clone(),
                    tool_name: out.tool_name.clone(),
                    success: out.success,
                });
                results.push(out);
            }
        }
    }

    results
}
