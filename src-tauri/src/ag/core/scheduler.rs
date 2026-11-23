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

    // 2. 筛选可并发预取的只读任务（Fail-Closed：遇第一个写工具前或整批只读均只预取连续只读段，
    //    保证读-写-读顺序下，写后面的读不会提前看到写前旧状态！）
    let mut prefetched: HashMap<usize, CoreToolOutcome> = HashMap::new();
    let mut idx = 0usize;
    let mut results = Vec::with_capacity(calls.len());

    while idx < calls.len() {
        if cancelled.load(Ordering::Acquire) {
            break;
        }
        // 收集当前连续只读段（至少 2 个才并发，1 个直接顺序执行省去开销）
        let seg_start = idx;
        while idx < calls.len()
            && parsed_args[idx].is_ok()
            && host.is_concurrency_safe(&calls[idx].name)
        {
            idx += 1;
        }
        let seg_end = idx;
        if seg_end > seg_start {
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

        // 处理紧随其后的写工具或坏 JSON 调用（严格独占屏障、顺序执行）
        if idx < calls.len() && !cancelled.load(Ordering::Acquire) {
            let i = idx;
            idx += 1;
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

    results
}
