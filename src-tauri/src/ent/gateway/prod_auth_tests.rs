use super::*;
use crate::ipc::IpcError;

static AUTH_TEST_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());


    // covers: BR-AG-OBS-003
    #[test]
    fn gateway_sends_correlation_headers_and_observes_request_id() {
        use std::io::{Read, Write};
        use std::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let url = format!("http://{addr}");
        let server = std::thread::spawn(move || {
            let (mut auth, _) = listener.accept().unwrap();
            let mut buf = [0u8; 4096];
            let _ = auth.read(&mut buf);
            let token = r#"{"token":"obs-m0-test-token"}"#;
            write!(
                auth,
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{token}",
                token.len()
            )
            .unwrap();
            drop(auth);

            let (mut invoke, _) = listener.accept().unwrap();
            let mut received = Vec::new();
            let (header_end, content_length) = loop {
                let n = invoke.read(&mut buf).unwrap();
                assert!(n > 0, "gateway request ended before headers");
                received.extend_from_slice(&buf[..n]);
                if let Some(end) = received.windows(4).position(|b| b == b"\r\n\r\n") {
                    let header = String::from_utf8_lossy(&received[..end]).to_ascii_lowercase();
                    let length = header
                        .lines()
                        .find_map(|line| line.strip_prefix("content-length: "))
                        .unwrap_or("0")
                        .parse::<usize>()
                        .unwrap();
                    break (end + 4, length);
                }
            };
            while received.len() - header_end < content_length {
                let n = invoke.read(&mut buf).unwrap();
                assert!(n > 0, "gateway request body ended early");
                received.extend_from_slice(&buf[..n]);
            }
            let headers = String::from_utf8_lossy(&received[..header_end]).to_ascii_lowercase();
            assert!(headers.contains("x-binder-turn-id: obs-turn-1"));
            assert!(headers.contains("x-binder-round-index: 2"));
            assert!(headers.contains("x-binder-attempt: 1"));
            assert!(headers.contains("x-binder-purpose: compaction"));
            let sse = "event: done\ndata: {\"stop_reason\":\"stop\"}\n\n";
            write!(
                invoke,
                "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nX-Binder-Request-Id: gw-req-obs-001\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                sse.len(),
                sse
            )
            .unwrap();
        });

        let mut observed_req_id: Option<String> = None;
        let mut observed_purpose: Option<String> = None;
        let compaction_msgs = serde_json::json!([
            {"role": "system", "content": "你是文档写作 Agent 的上下文压缩器。"}
        ]);
        let outcome = tauri::async_runtime::block_on(with_test_gateway(url, async {
            stream_round_with_session_and_budget(
                Some("sess-obs-1"),
                "obs-turn-1",
                2,
                "deepseek",
                "deepseek-chat",
                &compaction_msgs,
                &serde_json::json!([]),
                None,
                |_| Ok(()),
                |kind, payload| {
                    if kind == "gateway_build_observed" {
                        observed_req_id = payload["gwRequestId"].as_str().map(str::to_string);
                        observed_purpose = payload["purpose"].as_str().map(str::to_string);
                    }
                    Ok(())
                },
            )
            .await
        }));
        if let Err(err) = outcome {
            panic!("gateway round should succeed: {err:?}");
        }
        server.join().unwrap();
        assert_eq!(observed_req_id.as_deref(), Some("gw-req-obs-001"));
        assert_eq!(observed_purpose.as_deref(), Some("compaction"));
    }

    // covers: BR-AG-OBS-003
    #[test]
    fn gateway_http_response_received_records_uuid_gw_request_id_on_sse_and_error() {
        use std::io::{Read, Write};
        use std::net::TcpListener;

        let _guard = AUTH_TEST_LOCK.lock().unwrap();
        hold_token("obs-gw-reqid-token");

        let expected_ok_req_id = "cbfffc83-c50e-4271-a5ff-0f3f975368c5";
        let expected_err_req_id = "730d503a-cedc-421e-a523-5851b5223583";
        let turn_ok = format!("obs-gw-reqid-ok-{}", uuid::Uuid::new_v4());
        let turn_err = format!("obs-gw-reqid-err-{}", uuid::Uuid::new_v4());

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let url = format!("http://{addr}");
        let server = std::thread::spawn(move || {
            let read_http_path = |stream: &mut std::net::TcpStream| -> String {
                let mut buf = [0u8; 4096];
                let mut received = Vec::new();
                let (header_end, content_length) = loop {
                    let n = stream.read(&mut buf).unwrap();
                    assert!(n > 0);
                    received.extend_from_slice(&buf[..n]);
                    if let Some(end) = received.windows(4).position(|b| b == b"\r\n\r\n") {
                        let header = String::from_utf8_lossy(&received[..end]).to_ascii_lowercase();
                        let length = header
                            .lines()
                            .find_map(|line| line.strip_prefix("content-length: "))
                            .unwrap_or("0")
                            .parse::<usize>()
                            .unwrap();
                        break (end + 4, length);
                    }
                };
                while received.len() - header_end < content_length {
                    let n = stream.read(&mut buf).unwrap();
                    assert!(n > 0);
                    received.extend_from_slice(&buf[..n]);
                }
                let first_line = String::from_utf8_lossy(&received[..header_end])
                    .lines()
                    .next()
                    .unwrap_or("")
                    .to_string();
                first_line
            };

            let mut invoke_count = 0usize;
            while invoke_count < 2 {
                let (mut conn, _) = listener.accept().unwrap();
                let req_line = read_http_path(&mut conn);
                if req_line.contains("/auth/login") {
                    let token = r#"{"token":"obs-gw-reqid-token"}"#;
                    write!(
                        conn,
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{token}",
                        token.len()
                    )
                    .unwrap();
                } else if invoke_count == 0 {
                    invoke_count += 1;
                    let sse = "event: done\ndata: {\"stop_reason\":\"stop\"}\n\n";
                    write!(
                        conn,
                        "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nX-Binder-Request-Id: {expected_ok_req_id}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{sse}",
                        sse.len()
                    )
                    .unwrap();
                } else {
                    invoke_count += 1;
                    let err_body = r#"{"code":"GW_PROVIDER_KEY_MISSING","error":"missing key"}"#;
                    write!(
                        conn,
                        "HTTP/1.1 503 Service Unavailable\r\nContent-Type: application/json\r\nX-Binder-Request-Id: {expected_err_req_id}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{err_body}",
                        err_body.len()
                    )
                    .unwrap();
                }
            }
        });

        let msgs = serde_json::json!([{"role": "user", "content": "hi"}]);
        let (res_ok, res_err) = tauri::async_runtime::block_on(with_test_gateway(url, async {
            let r1 = stream_round_with_session_and_budget(
                Some("sess-reqid-1"),
                &turn_ok,
                1,
                "deepseek",
                "deepseek-v4-pro",
                &msgs,
                &serde_json::json!([]),
                None,
                |_| Ok(()),
                |_, _| Ok(()),
            )
            .await;
            let r2 = stream_round_with_session_and_budget(
                Some("sess-reqid-1"),
                &turn_err,
                2,
                "deepseek",
                "deepseek-v4-pro",
                &msgs,
                &serde_json::json!([]),
                None,
                |_| Ok(()),
                |_, _| Ok(()),
            )
            .await;
            (r1, r2)
        }));
        server.join().unwrap();
        if let Err(err) = res_ok {
            panic!("200 SSE round should succeed: {err:?}");
        }
        assert!(matches!(res_err, Ok(RoundOutcome::Failed(_))));

        let snap = crate::ag::dev_log::snapshot();
        let ok_ev = snap
            .entries
            .iter()
            .rev()
            .find(|e| {
                e.event == "gw.http_response_received"
                    && e.trace_id.as_deref() == Some(turn_ok.as_str())
            })
            .expect("200 SSE should emit gw.http_response_received into dev_log");
        assert_eq!(
            ok_ev.meta.as_ref().and_then(|m| m["gwRequestId"].as_str()),
            Some(expected_ok_req_id)
        );
        assert_eq!(
            ok_ev.meta.as_ref().and_then(|m| m["status"].as_u64()),
            Some(200)
        );

        let err_ev = snap
            .entries
            .iter()
            .rev()
            .find(|e| {
                e.event == "gw.http_response_received"
                    && e.trace_id.as_deref() == Some(turn_err.as_str())
            })
            .expect("503 error response should emit gw.http_response_received into dev_log");
        assert_eq!(
            err_ev.meta.as_ref().and_then(|m| m["gwRequestId"].as_str()),
            Some(expected_err_req_id)
        );
        assert_eq!(
            err_ev.meta.as_ref().and_then(|m| m["status"].as_u64()),
            Some(503)
        );
    }

    // covers: BR-ENT-STATE-001
    #[test]
    fn compaction_options_send_purpose_header_and_disable_thinking_flag() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let url = format!("http://{addr}");

        let server = std::thread::spawn(move || {
            use std::io::{Read, Write};
            let mut captured_purpose: Option<String> = None;
            let mut captured_body: Option<serde_json::Value> = None;
            for _ in 0..2 {
                let (mut conn, _) = listener.accept().unwrap();
                let mut received = Vec::new();
                let mut buf = [0u8; 4096];
                let (header_end, content_length) = loop {
                    let n = conn.read(&mut buf).unwrap();
                    assert!(n > 0);
                    received.extend_from_slice(&buf[..n]);
                    if let Some(end) = received.windows(4).position(|b| b == b"\r\n\r\n") {
                        let header = String::from_utf8_lossy(&received[..end]).to_ascii_lowercase();
                        let length = header
                            .lines()
                            .find_map(|line| line.strip_prefix("content-length: "))
                            .unwrap_or("0")
                            .parse::<usize>()
                            .unwrap();
                        break (end + 4, length);
                    }
                };
                while received.len() - header_end < content_length {
                    let n = conn.read(&mut buf).unwrap();
                    assert!(n > 0);
                    received.extend_from_slice(&buf[..n]);
                }
                let header_str = String::from_utf8_lossy(&received[..header_end]).to_string();
                let body_str =
                    String::from_utf8_lossy(&received[header_end..header_end + content_length])
                        .to_string();
                if header_str.contains("/auth/login") {
                    let token = r#"{"token":"compaction-opts-token"}"#;
                    write!(
                        conn,
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{token}",
                        token.len()
                    )
                    .unwrap();
                } else {
                    captured_purpose = header_str
                        .lines()
                        .find_map(|line| {
                            let lower = line.to_ascii_lowercase();
                            lower
                                .strip_prefix("x-binder-purpose:")
                                .map(|v| v.trim().to_string())
                        });
                    captured_body = serde_json::from_str(&body_str).ok();
                    let sse = "event: done\ndata: {\"stop_reason\":\"stop\"}\n\n";
                    write!(
                        conn,
                        "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{sse}",
                        sse.len()
                    )
                    .unwrap();
                    break;
                }
            }
            (captured_purpose, captured_body)
        });

        let msgs = serde_json::json!([{"role": "system", "content": "summarize"}, {"role": "user", "content": "hi"}]);
        let res = tauri::async_runtime::block_on(with_test_gateway(url, async {
            stream_round_with_options(
                Some("sess-compaction-opts"),
                "turn-compaction-opts",
                3,
                "deepseek",
                "deepseek-flash",
                &msgs,
                &serde_json::json!([]),
                Some(4_096),
                GatewayRoundOptions {
                    purpose: Some("compaction"),
                    disable_thinking: true,
                },
                |_| Ok(()),
                |_, _| Ok(()),
            )
            .await
        }));
        assert!(matches!(res, Ok(RoundOutcome::Done { .. })));
        let (purpose, body) = server.join().unwrap();
        assert_eq!(purpose.as_deref(), Some("compaction"));
        let body = body.expect("captured invoke body");
        assert_eq!(body["purpose"], "compaction");
        assert_eq!(body["disable_thinking"], true);
        assert_eq!(body["max_tokens"], 4_096);
        assert_eq!(body["max_tokens_tier"], "compact");
    }

    // covers: BR-ENT-STATE-001
    #[test]
    fn stream_round_sends_max_tokens_tier_in_body_and_header() {
        assert_eq!(infer_gateway_max_tokens_tier(4_096, "compaction"), "compact");
        assert_eq!(infer_gateway_max_tokens_tier(8_192, "main_turn"), "compact");
        assert_eq!(infer_gateway_max_tokens_tier(16_384, "main_turn"), "standard");
        assert_eq!(
            infer_gateway_max_tokens_tier(65_536, "main_turn"),
            "standard",
            "默认主回合不得隐式升级为 extended 绕过 GW 思考模式 16384 封顶护栏"
        );

        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let url = format!("http://{addr}");

        let server = std::thread::spawn(move || {
            use std::io::{Read, Write};
            let mut captured_tier: Option<String> = None;
            let mut captured_body: Option<serde_json::Value> = None;
            for _ in 0..2 {
                let (mut conn, _) = listener.accept().unwrap();
                let mut received = Vec::new();
                let mut buf = [0u8; 4096];
                let (header_end, content_length) = loop {
                    let n = conn.read(&mut buf).unwrap();
                    assert!(n > 0);
                    received.extend_from_slice(&buf[..n]);
                    if let Some(end) = received.windows(4).position(|b| b == b"\r\n\r\n") {
                        let header = String::from_utf8_lossy(&received[..end]).to_ascii_lowercase();
                        let length = header
                            .lines()
                            .find_map(|line| line.strip_prefix("content-length: "))
                            .unwrap_or("0")
                            .parse::<usize>()
                            .unwrap();
                        break (end + 4, length);
                    }
                };
                while received.len() - header_end < content_length {
                    let n = conn.read(&mut buf).unwrap();
                    assert!(n > 0);
                    received.extend_from_slice(&buf[..n]);
                }
                let header_str = String::from_utf8_lossy(&received[..header_end]).to_string();
                let body_str =
                    String::from_utf8_lossy(&received[header_end..header_end + content_length])
                        .to_string();
                if header_str.contains("/auth/login") {
                    let token = r#"{"token":"tier-contract-token"}"#;
                    write!(
                        conn,
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{token}",
                        token.len()
                    )
                    .unwrap();
                } else {
                    captured_tier = header_str.lines().find_map(|line| {
                        let lower = line.to_ascii_lowercase();
                        lower
                            .strip_prefix("x-binder-max-tokens-tier:")
                            .map(|v| v.trim().to_string())
                    });
                    captured_body = serde_json::from_str(&body_str).ok();
                    let sse = "event: done\ndata: {\"stop_reason\":\"stop\"}\n\n";
                    write!(
                        conn,
                        "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{sse}",
                        sse.len()
                    )
                    .unwrap();
                    break;
                }
            }
            (captured_tier, captured_body)
        });

        let msgs = serde_json::json!([{"role": "user", "content": "hi"}]);
        let res = tauri::async_runtime::block_on(with_test_gateway(url, async {
            stream_round_with_options(
                Some("sess-tier-contract"),
                "turn-tier-contract",
                1,
                "deepseek",
                "deepseek-pro",
                &msgs,
                &serde_json::json!([]),
                Some(16_384),
                GatewayRoundOptions::default(),
                |_| Ok(()),
                |_, _| Ok(()),
            )
            .await
        }));
        assert!(matches!(res, Ok(RoundOutcome::Done { .. })));
        let (tier_header, body) = server.join().unwrap();
        assert_eq!(tier_header.as_deref(), Some("standard"));
        let body = body.expect("captured invoke body");
        assert_eq!(body["max_tokens"], 16_384);
        assert_eq!(body["max_tokens_tier"], "standard");
    }

    // covers: BR-ENT-STATE-001
    #[test]
    fn retry_attempts_increment_per_round_and_network_error_preserves_cause_code() {
        assert_eq!(
            classify_gateway_error(
                &IpcError::new("GW_UPSTREAM_NETWORK_ERR", "DNS ENOTFOUND", true, false),
                None,
            ),
            GatewayErrorKind::Transport { retriable: true }
        );

        let turn_id = format!("turn-retry-attempt-{}", uuid::Uuid::new_v4());
        assert_eq!(next_gateway_attempt(&turn_id, 1, "main_turn"), 1);
        assert_eq!(next_gateway_attempt(&turn_id, 1, "main_turn"), 2);
        assert_eq!(next_gateway_attempt(&turn_id, 1, "compaction"), 1);
        assert_eq!(next_gateway_attempt(&turn_id, 2, "main_turn"), 1);

        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let url = format!("http://{addr}");

        let server = std::thread::spawn(move || {
            use std::io::{Read, Write};
            let mut captured_attempts = Vec::new();
            for _ in 0..8 {
                if captured_attempts.len() >= 2 {
                    break;
                }
                let (mut conn, _) = listener.accept().unwrap();
                let mut received = Vec::new();
                let mut buf = [0u8; 4096];
                let (header_end, content_length) = loop {
                    let n = conn.read(&mut buf).unwrap();
                    assert!(n > 0);
                    received.extend_from_slice(&buf[..n]);
                    if let Some(end) = received.windows(4).position(|b| b == b"\r\n\r\n") {
                        let header = String::from_utf8_lossy(&received[..end]).to_ascii_lowercase();
                        let length = header
                            .lines()
                            .find_map(|line| line.strip_prefix("content-length: "))
                            .unwrap_or("0")
                            .parse::<usize>()
                            .unwrap();
                        break (end + 4, length);
                    }
                };
                while received.len() - header_end < content_length {
                    let n = conn.read(&mut buf).unwrap();
                    assert!(n > 0);
                    received.extend_from_slice(&buf[..n]);
                }
                let header_str = String::from_utf8_lossy(&received[..header_end]).to_string();
                if header_str.contains("/auth/login") {
                    let token = r#"{"token":"retry-diag-token"}"#;
                    write!(
                        conn,
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{token}",
                        token.len()
                    )
                    .unwrap();
                } else {
                    if let Some(att) = header_str.lines().find_map(|line| {
                        line.to_ascii_lowercase()
                            .strip_prefix("x-binder-attempt:")
                            .map(|v| v.trim().to_string())
                    }) {
                        captured_attempts.push(att);
                    }
                    let sse = "event: error\ndata: {\"code\":\"GW_UPSTREAM_NETWORK_ERR\",\"message\":\"上游模型网络连接异常（ENOTFOUND）\",\"retriable\":true,\"causeCode\":\"ENOTFOUND\"}\n\n";
                    write!(
                        conn,
                        "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{sse}",
                        sse.len()
                    )
                    .unwrap();
                }
            }
            captured_attempts
        });

        let http_turn_id = format!("turn-http-retry-{}", uuid::Uuid::new_v4());
        let msgs = serde_json::json!([{"role": "user", "content": "hi"}]);
        let (r1, r2) = tauri::async_runtime::block_on(with_test_gateway(url, async {
            let first = stream_round_with_options(
                Some("sess-retry-diag"),
                &http_turn_id,
                3,
                "deepseek",
                "deepseek-v4-pro",
                &msgs,
                &serde_json::json!([]),
                Some(16_384),
                GatewayRoundOptions::default(),
                |_| Ok(()),
                |_, _| Ok(()),
            )
            .await;
            let second = stream_round_with_options(
                Some("sess-retry-diag"),
                &http_turn_id,
                3,
                "deepseek",
                "deepseek-v4-pro",
                &msgs,
                &serde_json::json!([]),
                Some(16_384),
                GatewayRoundOptions::default(),
                |_| Ok(()),
                |_, _| Ok(()),
            )
            .await;
            (first, second)
        }));
        match r1 {
            Ok(RoundOutcome::Failed(err)) => {
                assert_eq!(err.code, "GW_UPSTREAM_NETWORK_ERR");
                assert!(err.retriable);
            }
            _ => panic!("expected RoundOutcome::Failed(GW_UPSTREAM_NETWORK_ERR)"),
        }
        match r2 {
            Ok(RoundOutcome::Failed(err)) => {
                assert_eq!(err.code, "GW_UPSTREAM_NETWORK_ERR");
                assert!(err.retriable);
            }
            _ => panic!("expected second attempt RoundOutcome::Failed(GW_UPSTREAM_NETWORK_ERR)"),
        }
        let attempts = server.join().unwrap();
        assert_eq!(attempts, vec!["1".to_string(), "2".to_string()]);

        let snap = crate::ag::dev_log::snapshot();
        let err_ev = snap.entries.iter().rev().find(|e| {
            e.event == "gw.provider_error" && e.trace_id.as_deref() == Some(http_turn_id.as_str())
        });
        let meta = err_ev
            .and_then(|e| e.meta.as_ref())
            .expect("gw.provider_error should be emitted into dev_log");
        assert_eq!(meta["code"], "GW_UPSTREAM_NETWORK_ERR");
        assert_eq!(meta["causeCode"], "ENOTFOUND");
        assert_eq!(meta["category"], "network");
        assert_eq!(meta["attempt"], 2);

        // Non-network errors carrying causeCode must NOT be misclassified as "network".
        assert_eq!(
            provider_error_diagnostic_category("GW_UPSTREAM_NETWORK_ERR"),
            Some("network")
        );
        assert_eq!(
            provider_error_diagnostic_category("AG_GW_STREAM_TIMEOUT"),
            Some("timeout")
        );
        assert_eq!(
            provider_error_diagnostic_category("GW_PROVIDER_PROTOCOL"),
            Some("protocol")
        );
        assert_eq!(
            provider_error_diagnostic_category("GW_STREAM_ERR"),
            Some("stream")
        );
        assert_eq!(provider_error_diagnostic_category("GW_UPSTREAM_RATE_LIMITED"), None);
    }

    // covers: BR-AG-DATA-019
    #[test]
    fn ensure_model_catalog_for_persists_snapshot_and_hydrates_isolated_cold_cache() {
        use std::io::{Read, Write};

        let tmp_dir = std::env::temp_dir().join(format!(
            "ent-model-catalog-snapshot-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&tmp_dir).unwrap();

        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (mut conn, _) = listener.accept().unwrap();
            let mut buf = [0u8; 2048];
            let _ = conn.read(&mut buf);
            let body = serde_json::json!({
                "models": [
                    {
                        "provider": "deepseek",
                        "model": "deepseek-v4-pro",
                        "label": "DeepSeek Pro",
                        "source": "preset",
                        "limits": { "contextWindow": 147000, "maxOutputTokens": 65536 },
                        "capabilities": { "vision": false, "visionSupport": "unsupported" }
                    },
                    {
                        "provider": "deepseek",
                        "model": "deepseek-flash",
                        "label": "DeepSeek Flash",
                        "source": "preset",
                        "limits": { "contextWindow": 147000 },
                        "capabilities": { "vision": false, "visionSupport": "unsupported" }
                    }
                ]
            })
            .to_string();
            write!(
                conn,
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            )
            .unwrap();
        });

        tauri::async_runtime::block_on(with_isolated_model_catalog_cache(with_test_gateway(
            url,
            async {
                assert!(cached_model_catalog().is_empty());
                assert!(
                    ensure_model_catalog_for("deepseek", "deepseek-v4-pro", Some(tmp_dir.as_path()))
                        .await
                );
                let desc = cached_model_descriptor("deepseek", "deepseek-v4-pro")
                    .expect("descriptor must be cached after warmup");
                assert_eq!(
                    desc.capabilities.as_ref().and_then(|c| c["visionSupport"].as_str()),
                    Some("unsupported")
                );
            },
        )));
        server.join().unwrap();

        let snap_file = model_catalog_snapshot_path(&tmp_dir);
        assert!(snap_file.exists(), "L3 模型目录快照文件必须落盘");

        // 模拟重启后冷内存缓存：直接从磁盘快照回灌，不依赖外部网关
        with_isolated_model_catalog_cache_sync(|| {
            assert!(cached_model_catalog().is_empty());
            let hydrated = hydrate_model_catalog_from_snapshot(&snap_file);
            assert_eq!(hydrated, 2);
            let desc = cached_model_descriptor("deepseek", "deepseek-v4-pro")
                .expect("descriptor must hydrate from snapshot");
            assert_eq!(
                desc.capabilities.as_ref().and_then(|c| c["vision"].as_bool()),
                Some(false)
            );
        });

        let _ = std::fs::remove_dir_all(&tmp_dir);

}

// covers: BR-ACCT-DATA-002
// 401 联动：ACCT 端口清会话，ENT 映射为 ENT_NO_TOKEN + reauth_required；不重试。
#[test]
fn gateway_401_clears_session_and_returns_reauth_via_acct_port() {
    use std::io::{Read, Write};
    use std::net::TcpListener;

    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let url = format!("http://{addr}");
    let server = std::thread::spawn(move || {
        for _ in 0..2 {
            let (mut conn, _) = listener.accept().unwrap();
            let mut raw = Vec::new();
            let mut buf = [0u8; 4096];
            loop {
                let n = conn.read(&mut buf).unwrap();
                assert!(n > 0, "request ended before headers");
                raw.extend_from_slice(&buf[..n]);
                if raw.windows(4).any(|window| window == b"\r\n\r\n") {
                    break;
                }
            }
            let line = String::from_utf8_lossy(&raw)
                .lines()
                .next()
                .unwrap_or("")
                .to_string();
            let body = if line.contains("/auth/login") {
                r#"{"token":"expired-session-token"}"#
            } else {
                r#"{"code":"unauthorized","reason":"invalid_or_expired_token","reauth_required":true}"#
            };
            let status = if line.contains("/auth/login") {
                "200 OK"
            } else {
                "401 Unauthorized"
            };
            write!(
                conn,
                "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            )
            .unwrap();
        }
    });

    let messages = serde_json::json!([{"role": "user", "content": "hi"}]);
    let outcome = tauri::async_runtime::block_on(with_test_gateway(url, async {
        stream_round_with_session(
            Some("sess-401"),
            "turn-401",
            1,
            "deepseek",
            "deepseek-flash",
            &messages,
            &serde_json::json!([]),
            |_| Ok(()),
            |_, _| Ok(()),
        )
        .await
    }))
    .expect("401 must be a typed round outcome, not a transport panic");
    server.join().unwrap();
    match outcome {
        RoundOutcome::Failed(error) => {
            assert_eq!(error.code, "ENT_NO_TOKEN");
            assert!(error.reauth_required);
            assert!(!error.retriable);
        }
        _ => panic!("expected Failed(ENT_NO_TOKEN)"),
    }
}
