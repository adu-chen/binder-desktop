//! 辅助产出流与取消信号。
use super::*;
use crate::ipc::IpcError;

/// 零外部依赖的异步取消令牌（`Arc<Mutex<(cancelled, waker)>>`），供 AG-ASSIST 在途取消与单飞抢占复用。
#[derive(Clone, Default)]
pub struct AssistCancelSignal {
    inner: std::sync::Arc<std::sync::Mutex<(bool, Option<std::task::Waker>)>>,
}

impl AssistCancelSignal {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn cancel(&self) {
        let waker = if let Ok(mut guard) = self.inner.lock() {
            guard.0 = true;
            guard.1.take()
        } else {
            None
        };
        if let Some(waker) = waker {
            waker.wake();
        }
    }

    pub fn is_cancelled(&self) -> bool {
        self.inner.lock().map(|guard| guard.0).unwrap_or(true)
    }

    pub fn cancelled(&self) -> AssistCancelledFuture {
        AssistCancelledFuture {
            signal: self.clone(),
        }
    }
}

pub struct AssistCancelledFuture {
    signal: AssistCancelSignal,
}

impl std::future::Future for AssistCancelledFuture {
    type Output = ();

    fn poll(
        self: std::pin::Pin<&mut Self>,
        cx: &mut std::task::Context<'_>,
    ) -> std::task::Poll<()> {
        if let Ok(mut guard) = self.signal.inner.lock() {
            if guard.0 {
                return std::task::Poll::Ready(());
            }
            guard.1 = Some(cx.waker().clone());
            std::task::Poll::Pending
        } else {
            std::task::Poll::Ready(())
        }
    }
}

pub(crate) fn assist_cancelled_error() -> IpcError {
    IpcError::new("AG_ASSIST_CANCELLED", "辅助请求已取消", false, false)
}

pub(crate) async fn consume_assist_stream<S, B, E>(
    stream: S,
    cancel: Option<&AssistCancelSignal>,
    mut on_chunk: Option<&mut (dyn FnMut(&str) + Send)>,
) -> Result<String, IpcError>
where
    S: futures_util::Stream<Item = Result<B, E>>,
    B: AsRef<[u8]>,
    E: Into<GatewayStreamFailure>,
{
    use futures_util::future::{select, Either};
    use futures_util::StreamExt;
    futures_util::pin_mut!(stream);
    let mut decoder = GatewaySseDecoder::default();
    let mut out = String::new();
    loop {
        if cancel.is_some_and(AssistCancelSignal::is_cancelled) {
            return Err(assist_cancelled_error());
        }
        let next_item = if let Some(sig) = cancel {
            let cancel_fut = sig.cancelled();
            let next_fut = stream.next();
            futures_util::pin_mut!(cancel_fut);
            futures_util::pin_mut!(next_fut);
            match select(cancel_fut, next_fut).await {
                Either::Left(((), _)) => return Err(assist_cancelled_error()),
                Either::Right((item, _)) => item,
            }
        } else {
            stream.next().await
        };
        let Some(item) = next_item else {
            break;
        };
        let bytes = item.map_err(|error| gateway_stream_error(error.into()))?;
        decoder.push(bytes.as_ref());
        while let Some(parsed) = decoder.next_event() {
            match parsed?.0 {
                GatewaySseEvent::Chunk(text) => {
                    if let Some(cb) = on_chunk.as_deref_mut() {
                        cb(&text);
                    }
                    out.push_str(&text);
                }
                GatewaySseEvent::Progress(_) => {}
                GatewaySseEvent::Done(reason, _, _) => {
                    if reason == "content_filter" {
                        return Err(IpcError::new(
                            "AG_CONTENT_FILTERED",
                            "模型因内容安全策略提前停止，请调整输入后重试。",
                            false,
                            false,
                        ));
                    }
                    if matches!(reason.as_str(), "length" | "max_tokens") {
                        return Err(incomplete_sse_event("模型在完整答复前停止，不能标记为完成"));
                    }
                }
                GatewaySseEvent::ToolCalls(..) => {
                    return Err(invalid_sse_event("辅助产出不接受工具请求"));
                }
                GatewaySseEvent::Error(error, _, _) => return Err(error),
            }
        }
    }
    decoder.finish()?;
    Ok(out)
}

#[cfg(test)]
pub(crate) async fn fixed_assist_stream<S, B, E>(stream: S) -> Result<String, IpcError>
where
    S: futures_util::Stream<Item = Result<B, E>>,
    B: AsRef<[u8]>,
    E: Into<GatewayStreamFailure>,
{
    consume_assist_stream(stream, None, None).await
}

/// 单次辅助产出（SM-AG-03 Requesting · 无工具）：POST dev GW `/invoke/stream`，累积 chunk
/// 文本并可选实时回调 `on_chunk` 流式推送前端；支持 `max_tokens` 封顶、`cancel` 实时中止与流式 idle 看门狗。
pub async fn assist_complete(
    provider: &str,
    model: &str,
    messages: &serde_json::Value,
    max_tokens: Option<usize>,
    cancel: Option<&AssistCancelSignal>,
) -> Result<String, IpcError> {
    assist_complete_stream(provider, model, messages, max_tokens, cancel, None).await
}

pub async fn assist_complete_stream(
    provider: &str,
    model: &str,
    messages: &serde_json::Value,
    max_tokens: Option<usize>,
    cancel: Option<&AssistCancelSignal>,
    on_chunk: Option<&mut (dyn FnMut(&str) + Send)>,
) -> Result<String, IpcError> {
    use futures_util::future::{select, Either};
    if cancel.is_some_and(AssistCancelSignal::is_cancelled) {
        return Err(assist_cancelled_error());
    }
    let url = format!("{}/invoke/stream", resolve_gateway_base_url()?);
    let token = ensure_session_token().await?;
    let mut body = serde_json::json!({
        "provider": provider, "model": model, "messages": messages, "tools": [], "token": token
    });
    if let Some(limit) = max_tokens.filter(|&n| n > 0) {
        body["max_tokens"] = serde_json::json!(limit);
    }
    let send_fut = invocation_client_with_read_timeout(Some(gateway_idle_deadline(
        ASSIST_IDLE_DEADLINE,
    )))?
    .post(&url)
    .json(&body)
    .timeout(gateway_deadline(ASSIST_DEADLINE))
    .send();
    let resp_result = if let Some(sig) = cancel {
        let cancel_fut = sig.cancelled();
        futures_util::pin_mut!(cancel_fut);
        futures_util::pin_mut!(send_fut);
        match select(cancel_fut, send_fut).await {
            Either::Left(((), _)) => return Err(assist_cancelled_error()),
            Either::Right((res, _)) => res,
        }
    } else {
        send_fut.await
    };
    let resp = resp_result.map_err(|e| {
        IpcError::new(
            "AG_GW_UNREACHABLE",
            &format!("dev 网关不可达（{url}）：{e}"),
            true,
            false,
        )
    })?;
    if !resp.status().is_success() {
        let code = resp.status().as_u16();
        let body = resp.text().await.unwrap_or_default();
        return Err(map_gateway_http_error(code, &body));
    }

    consume_assist_stream(resp.bytes_stream(), cancel, on_chunk).await
}
