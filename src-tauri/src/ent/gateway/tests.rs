use super::InvokeEvent::*;
use super::InvokeState::*;
use super::*;
use crate::ipc::IpcError;

    // covers: BR-ENT-STATE-001
    // covers: BR-SYS-OBS-001
    #[test]
    fn truncated_capacity_is_observed_without_promoting_pending_arguments_to_tools() {
        let done = serde_json::json!({"stop_reason":"length","completion_observation":{
            "requestedMaxTokens":8192,"usage":{"promptTokens":12000,"completionTokens":8192,
                "totalTokens":20192,"reasoningTokens":0,"private":"SECRET"},
            "pendingToolArguments":[{"toolIndex":0,"toolName":"docx_edit","argumentsUtf8Bytes":65000,
                "argumentsSha256":"a".repeat(64),"jsonValid":false,"arguments":"SECRET"}],
            "pendingToolArgumentPreviews":[{"toolIndex":0,"toolName":"docx_edit","preview":"SECRET_PREVIEW"}],
            "secret":"SECRET"}});
        let wire = format!("event: done\ndata: {done}\n\n");
        let mut trace = RequestLifecycleTrace {
            enabled: false,
            model_io_enabled: false,
            turn_id: "capacity".into(),
            round_index: 2,
            attempt: 1,
            started_at: std::time::Instant::now(),
            terminal_emitted: false,
        };
        let mut observations = Vec::new();
        let outcome = tauri::async_runtime::block_on(consume_round_stream(
            fixed_bytes(wire.as_bytes()),
            &mut trace,
            |_| panic!("partial arguments are metadata only"),
            |kind, value| {
                observations.push((kind.to_owned(), value));
                Ok(())
            },
        ))
        .unwrap();
        let RoundOutcome::Failed(error) = outcome else {
            panic!("length cannot complete or execute")
        };
        assert_eq!(error.code, "AG_GW_STREAM_INCOMPLETE");
        assert!(error.message.contains("长度限制"));
        let capacity = &observations
            .iter()
            .find(|(kind, _)| kind == "provider_capacity_observed")
            .unwrap()
            .1;
        assert_eq!(capacity["roundIndex"], 2);
        assert_eq!(capacity["requestedMaxTokens"], 8192);
        assert_eq!(capacity["usage"]["completionTokens"], 8192);
        assert_eq!(
            capacity["pendingToolArguments"][0]["argumentsUtf8Bytes"],
            65000
        );
        // 截断时必须可诊断到具体工具，但常开观测不得携带参数正文或预览。
        assert_eq!(capacity["pendingToolArguments"][0]["toolName"], "docx_edit");
        let serialized_observations = serde_json::to_string(&observations).unwrap();
        assert!(!serialized_observations.contains("SECRET"));
        assert!(!serialized_observations.contains("SECRET_PREVIEW"));
        let empty = completion_accounting(
            &serde_json::json!({"requestedMaxTokens":-1,"usage":{"completionTokens":"SECRET"}}),
        );
        assert!(empty["requestedMaxTokens"].is_null());
        assert!(empty["usage"]["completionTokens"].is_null());
    }

    // covers: BR-SYS-OBS-001
    #[test]
    fn plaintext_audit_file_is_private_and_preserves_every_large_record_fragment() {
        use sha2::{Digest, Sha256};
        let (path, mut file) = open_model_io_file(&std::env::temp_dir()).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(file.metadata().unwrap().permissions().mode() & 0o777, 0o600);
        }
        let record = serde_json::json!({"turn_id":"synthetic","model_call_round":1,"phase":"request_sending",
            "details":{"messages":[{"content":"中文🙂PRIVATE_SYNTHETIC".repeat(10000)}]}});
        write_model_io_record(&mut file, &record).unwrap();
        drop(file);
        let stored = std::fs::read_to_string(&path).unwrap();
        let parts = stored
            .lines()
            .map(|l| {
                serde_json::from_str::<serde_json::Value>(
                    l.strip_prefix("[MODEL-IO-AUDIT] ").unwrap(),
                )
                .unwrap()
            })
            .collect::<Vec<_>>();
        assert!(parts.len() > 100);
        assert_eq!(
            parts.len() as u64,
            parts[0]["total_parts"].as_u64().unwrap()
        );
        for (i, p) in parts.iter().enumerate() {
            assert_eq!(p["part_index"], i + 1);
            assert_eq!(p["record_id"], parts[0]["record_id"]);
        }
        let rebuilt = parts
            .iter()
            .map(|p| p["fragment"].as_str().unwrap())
            .collect::<String>();
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&rebuilt).unwrap(),
            record
        );
        assert_eq!(
            rebuilt.len() as u64,
            parts[0]["total_utf8_bytes"].as_u64().unwrap()
        );
        assert_eq!(
            format!("{:x}", Sha256::digest(rebuilt.as_bytes())),
            parts[0]["record_sha256"]
        );
        std::fs::remove_file(path).unwrap();
    }

    // covers: BR-ENT-STATE-001, BR-SYS-OBS-001
    #[test]
    fn completion_evidence_preserves_stop_and_checks_upstream_text_before_accepting_done() {
        use sha2::{Digest, Sha256};
        for (reason, proof_kind, expected_error) in [
            ("stop", "match", None),
            ("stop", "missing", None),
            ("stop", "wrong", Some("AG_GW_STREAM_INCOMPLETE")),
            ("length", "match", Some("AG_GW_STREAM_INCOMPLETE")),
        ] {
            let body = "中文🙂\n\n| A | 未写完";
            let mut done = serde_json::json!({"stop_reason":reason});
            if proof_kind != "missing" {
                done["text_proof"] = serde_json::json!({"textUtf8Bytes":body.len(),
                "textSha256":if proof_kind=="wrong" {"0".repeat(64)} else {format!("{:x}",Sha256::digest(body.as_bytes()))},"contentDeltaCount":1});
            }
            let wire = format!(
                "event: chunk\ndata: {}\n\nevent: done\ndata: {done}\n\n",
                serde_json::json!({"text":body})
            );
            let mut trace = RequestLifecycleTrace {
                enabled: false,
                model_io_enabled: false,
                turn_id: "observed".into(),
                round_index: 1,
                attempt: 1,
                started_at: std::time::Instant::now(),
                terminal_emitted: false,
            };
            let mut observed = Vec::new();
            let mut visible = String::new();
            let outcome = tauri::async_runtime::block_on(consume_round_stream(
                fixed_bytes(wire.as_bytes()),
                &mut trace,
                |text| {
                    visible.push_str(&text);
                    Ok(())
                },
                |kind, value| {
                    observed.push((kind.to_owned(), value));
                    Ok(())
                },
            ))
            .unwrap();
            assert_eq!(visible, body);
            match (outcome, expected_error) {
                (RoundOutcome::Done { stop_reason }, None) => assert_eq!(stop_reason, reason),
                (RoundOutcome::Failed(error), Some(code)) => assert_eq!(error.code, code),
                _ => panic!("completion proof mismatch must not be accepted as success"),
            }
            let completion = &observed
                .iter()
                .find(|(kind, _)| kind == "provider_completion_observed")
                .unwrap()
                .1;
            assert_eq!(completion["stopReason"], reason);
            assert_eq!(completion["upstreamProofPresent"], proof_kind != "missing");
            assert_eq!(
                completion["upstreamProofMatches"],
                if proof_kind == "missing" {
                    serde_json::Value::Null
                } else {
                    serde_json::json!(proof_kind == "match")
                }
            );
        }
    }

    // covers: BR-ENT-STATE-001, BR-SYS-OBS-001
    #[test]
    fn tool_argument_proof_distinguishes_transport_change_from_invalid_original_json() {
        use sha2::{Digest, Sha256};
        for proof_kind in ["match", "missing", "wrong_hash", "wrong_id", "missing_item"] {
            let arguments = "{\"broken\":\"中文🙂";
            let mut data = serde_json::json!({"tool_calls":[{"id":"original-call","name":"binder_tool_batch","arguments":arguments}]});
            if proof_kind != "missing" {
                let mut proof = serde_json::json!({"toolIndex":0,"toolCallId":"original-call","toolName":"binder_tool_batch",
                    "argumentsUtf8Bytes":arguments.len(),"argumentsSha256":format!("{:x}",Sha256::digest(arguments.as_bytes()))});
                if proof_kind == "wrong_hash" {
                    proof["argumentsSha256"] = serde_json::json!("0".repeat(64));
                }
                if proof_kind == "wrong_id" {
                    proof["toolCallId"] = serde_json::json!("another-call");
                }
                data["argument_proofs"] = if proof_kind == "missing_item" {
                    serde_json::json!([])
                } else {
                    serde_json::json!([proof])
                };
            }
            let wire = format!("event: tool_calls\ndata: {data}\n\n");
            let mut trace = RequestLifecycleTrace {
                enabled: false,
                model_io_enabled: false,
                turn_id: "argument-proof".into(),
                round_index: 1,
                attempt: 1,
                started_at: std::time::Instant::now(),
                terminal_emitted: false,
            };
            let mut observed = Vec::new();
            let result = tauri::async_runtime::block_on(consume_round_stream(
                fixed_bytes(wire.as_bytes()),
                &mut trace,
                |_| Ok(()),
                |kind, value| {
                    observed.push((kind.to_owned(), value));
                    Ok(())
                },
            ))
            .unwrap();
            match result {
                RoundOutcome::ToolCalls(calls, _) if matches!(proof_kind, "match" | "missing") => {
                    assert_eq!(calls[0].arguments, arguments, "never repair invalid JSON")
                }
                RoundOutcome::Failed(error) if !matches!(proof_kind, "match" | "missing") => {
                    assert_eq!(error.code, "AG_GW_STREAM_INCOMPLETE")
                }
                _ => panic!("mismatched argument proof cannot reach the tool validator"),
            }
            let fact = &observed
                .iter()
                .find(|(kind, _)| kind == "tool_arguments_observed")
                .unwrap()
                .1;
            assert!(fact["jsonErrorLine"].as_u64().unwrap() > 0);
            assert_eq!(fact["upstreamProofPresent"], proof_kind != "missing");
            assert_eq!(
                fact["upstreamProofMatches"],
                if proof_kind == "missing" {
                    serde_json::Value::Null
                } else {
                    serde_json::json!(proof_kind == "match")
                }
            );
            assert!(
                !fact.to_string().contains("broken"),
                "safe evidence must not include original arguments"
            );
        }
    }

    fn stalled_round(send_headers: bool) -> RoundOutcome {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let worker = std::thread::spawn(move || {
            let (mut auth, _) = listener.accept().unwrap();
            let mut request = [0_u8; 4096];
            auth.read(&mut request).unwrap();
            let token = r#"{"token":"fixture-token"}"#;
            write!(
                auth,
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{token}",
                token.len()
            )
            .unwrap();
            drop(auth);

            let (mut invoke, _) = listener.accept().unwrap();
            let mut received = Vec::new();
            while !received.windows(4).any(|bytes| bytes == b"\r\n\r\n") {
                let bytes_read = invoke.read(&mut request).unwrap();
                assert!(
                    bytes_read > 0,
                    "gateway fixture request headers ended early"
                );
                received.extend_from_slice(&request[..bytes_read]);
            }
            let request_headers = String::from_utf8_lossy(&received).to_ascii_lowercase();
            assert!(request_headers.contains("x-binder-turn-id: deadline-fixture-turn"));
            assert!(request_headers.contains("x-binder-round-index: 1"));
            if send_headers {
                write!(invoke, "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n").unwrap();
            }
            std::thread::sleep(std::time::Duration::from_millis(180));
        });
        let outcome = tauri::async_runtime::block_on(with_test_gateway(
            url,
            with_test_gateway_deadline(std::time::Duration::from_millis(60), async {
                stream_round(
                    "deadline-fixture-turn",
                    1,
                    "fixed",
                    "fixed",
                    &serde_json::json!([]),
                    &serde_json::json!([]),
                    |_| Ok(()),
                    |_, _| Ok(()),
                )
                .await
                .unwrap()
            }),
        ));
        worker.join().unwrap();
        outcome
    }

    // covers: BR-ENT-STATE-001
    #[test]
    fn long_output_deadlines_are_model_scoped_and_still_bounded() {
        assert_eq!(
            model_deadlines("deepseek", "deepseek-flash"),
            (
                std::time::Duration::from_secs(1_200),
                std::time::Duration::from_secs(300)
            )
        );
        // DeepSeek 家族统一长输出档（含历史 deepseek-chat 与 BYOK deepseek-*）。
        assert_eq!(
            model_deadlines("deepseek", "deepseek-v4-pro"),
            (
                std::time::Duration::from_secs(1_200),
                std::time::Duration::from_secs(300)
            )
        );
        // 真正未知的 BYOK 端点仍保持有界短档。
        assert_eq!(
            model_deadlines("custom-byok", "my-local-model"),
            (
                std::time::Duration::from_secs(300),
                std::time::Duration::from_secs(45)
            )
        );
    }

    // covers: BR-AG-DATA-005, BR-ENT-STATE-001
    #[test]
    fn flash_capacity_reaches_the_actual_gateway_request() {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let worker = std::thread::spawn(move || {
            let (mut auth, _) = listener.accept().unwrap();
            let mut buf = [0_u8; 4096];
            auth.read(&mut buf).unwrap();
            let token = r#"{"token":"fixture-token"}"#;
            write!(
                auth,
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{token}",
                token.len()
            )
            .unwrap();
            drop(auth);

            let (mut invoke, _) = listener.accept().unwrap();
            let mut received = Vec::new();
            let (header_end, content_length) = loop {
                let count = invoke.read(&mut buf).unwrap();
                assert!(count > 0, "gateway request ended before headers");
                received.extend_from_slice(&buf[..count]);
                if let Some(end) = received.windows(4).position(|part| part == b"\r\n\r\n") {
                    let header = String::from_utf8_lossy(&received[..end]).to_ascii_lowercase();
                    let length = header
                        .lines()
                        .find_map(|line| line.strip_prefix("content-length: "))
                        .unwrap()
                        .parse::<usize>()
                        .unwrap();
                    break (end + 4, length);
                }
            };
            while received.len() - header_end < content_length {
                let count = invoke.read(&mut buf).unwrap();
                assert!(count > 0, "gateway request body ended early");
                received.extend_from_slice(&buf[..count]);
            }
            let request: serde_json::Value =
                serde_json::from_slice(&received[header_end..header_end + content_length]).unwrap();
            write!(invoke, "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\nevent: done\ndata: {{\"stop_reason\":\"stop\"}}\n\n").unwrap();
            request
        });
        let mut capacity = None;
        let _outcome = tauri::async_runtime::block_on(with_test_gateway(url, async {
            stream_round(
                "flash-capacity-turn",
                1,
                "deepseek",
                "deepseek-flash",
                &serde_json::json!([]),
                &serde_json::json!([]),
                |_| Ok(()),
                |kind, value| {
                    if kind == "model_request_capacity" {
                        capacity = Some(value);
                    }
                    Ok(())
                },
            )
            .await
            .unwrap()
        }));
        let request = worker.join().unwrap();
        assert_eq!(request["model"], "deepseek-flash");
        assert_eq!(request["max_tokens"], 16_384);
        let observed = capacity.unwrap();
        assert_eq!(observed["requestedMaxTokens"], 16_384);
        assert_eq!(observed["roundDeadlineMs"], 1_200_000);
        assert_eq!(observed["streamIdleDeadlineMs"], 300_000);
    }

    // covers: BR-ENT-STATE-001
    #[test]
    fn retry_budget_override_reaches_the_actual_gateway_request_without_local_cap() {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let worker = std::thread::spawn(move || {
            let (mut auth, _) = listener.accept().unwrap();
            let mut buf = [0_u8; 4096];
            auth.read(&mut buf).unwrap();
            let token = r#"{"token":"fixture-token"}"#;
            write!(
                auth,
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{token}",
                token.len()
            )
            .unwrap();
            drop(auth);

            let (mut invoke, _) = listener.accept().unwrap();
            let mut received = Vec::new();
            let (header_end, content_length) = loop {
                let count = invoke.read(&mut buf).unwrap();
                assert!(count > 0, "gateway request ended before headers");
                received.extend_from_slice(&buf[..count]);
                if let Some(end) = received.windows(4).position(|part| part == b"\r\n\r\n") {
                    let header = String::from_utf8_lossy(&received[..end]).to_ascii_lowercase();
                    let length = header
                        .lines()
                        .find_map(|line| line.strip_prefix("content-length: "))
                        .unwrap()
                        .parse::<usize>()
                        .unwrap();
                    break (end + 4, length);
                }
            };
            while received.len() - header_end < content_length {
                let count = invoke.read(&mut buf).unwrap();
                assert!(count > 0, "gateway request body ended early");
                received.extend_from_slice(&buf[..count]);
            }
            let request: serde_json::Value =
                serde_json::from_slice(&received[header_end..header_end + content_length]).unwrap();
            write!(invoke, "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\nevent: done\ndata: {{\"stop_reason\":\"stop\"}}\n\n").unwrap();
            request
        });
        let mut capacity = None;
        let _outcome = tauri::async_runtime::block_on(with_test_gateway(url, async {
            stream_round_with_session_and_budget(
                None,
                "retry-budget-turn",
                1,
                "deepseek",
                "deepseek-flash",
                &serde_json::json!([]),
                &serde_json::json!([]),
                Some(99_999),
                |_| Ok(()),
                |kind, value| {
                    if kind == "model_request_capacity" {
                        capacity = Some(value);
                    }
                    Ok(())
                },
            )
            .await
            .unwrap()
        }));
        let request = worker.join().unwrap();
        // 本端不再钳制覆盖值：真实上限由 provider 决定，被拒时由 ag 侧学习回退。
        assert_eq!(request["max_tokens"], serde_json::json!(99_999));
        assert_eq!(
            capacity.unwrap()["requestedMaxTokens"],
            serde_json::json!(99_999)
        );
    }

    // covers: BR-ENT-STATE-001
    #[test]
    fn model_round_deadline_covers_headers_and_incomplete_stream() {
        assert!(matches!(stalled_round(false), RoundOutcome::Failed(error)
            if error.code == "AG_GW_TIMEOUT" && error.retriable));
        assert!(matches!(stalled_round(true), RoundOutcome::Failed(error)
            if error.code == "AG_GW_STREAM_TIMEOUT" && error.retriable));
    }

    fn streamed_progress_round(stall_after_progress: bool) -> (RoundOutcome, String) {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let worker = std::thread::spawn(move || {
            let (mut auth, _) = listener.accept().unwrap();
            let mut request = [0_u8; 4096];
            auth.read(&mut request).unwrap();
            let token = r#"{"token":"fixture-token"}"#;
            write!(
                auth,
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{token}",
                token.len()
            )
            .unwrap();
            drop(auth);

            let (mut invoke, _) = listener.accept().unwrap();
            invoke.read(&mut request).unwrap();
            write!(
                invoke,
                "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n"
            )
            .unwrap();
            for _ in 0..3 {
                write!(
                    invoke,
                    "event: progress\ndata: {{\"phase\":\"reasoning\"}}\n\n"
                )
                .unwrap();
                invoke.flush().unwrap();
                std::thread::sleep(std::time::Duration::from_millis(20));
            }
            if stall_after_progress {
                std::thread::sleep(std::time::Duration::from_millis(100));
            } else {
                write!(invoke, "event: chunk\ndata: {{\"text\":\"answer\"}}\n\nevent: done\ndata: {{\"stop_reason\":\"stop\"}}\n\n").unwrap();
            }
        });
        let mut visible = String::new();
        let outcome = tauri::async_runtime::block_on(with_test_gateway(
            url,
            with_test_gateway_deadline(
                std::time::Duration::from_millis(250),
                with_test_gateway_idle_deadline(std::time::Duration::from_millis(45), async {
                    stream_round(
                        "progress-fixture-turn",
                        1,
                        "fixed",
                        "fixed",
                        &serde_json::json!([]),
                        &serde_json::json!([]),
                        |text| {
                            visible.push_str(&text);
                            Ok(())
                        },
                        |_, _| Ok(()),
                    )
                    .await
                    .unwrap()
                }),
            ),
        ));
        worker.join().unwrap();
        (outcome, visible)
    }

    // covers: BR-ENT-STATE-001, BR-SYS-OBS-001
    #[test]
    fn active_reasoning_progress_resets_idle_deadline_but_does_not_complete_round() {
        let (complete, visible) = streamed_progress_round(false);
        assert!(matches!(complete, RoundOutcome::Done { .. }));
        assert_eq!(visible, "answer");
        let (stalled, visible) = streamed_progress_round(true);
        assert!(matches!(stalled, RoundOutcome::Failed(error)
            if error.code == "AG_GW_STREAM_TIMEOUT"));
        assert!(visible.is_empty());
    }

    #[test]
    fn fixed_gateway_scope_does_not_leak_between_future_polls() {
        tauri::async_runtime::block_on(async {
            let original = gw_base_url();
            let future = with_test_gateway("http://127.0.0.1:1".into(), async {
                assert_eq!(gw_base_url(), "http://127.0.0.1:1");
                assert!(!shared_session_cache_enabled());
                with_test_gateway("http://127.0.0.1:2".into(), async {
                    assert_eq!(gw_base_url(), "http://127.0.0.1:2");
                })
                .await;
                assert_eq!(gw_base_url(), "http://127.0.0.1:1");
                futures_util::future::pending::<()>().await;
            });
            futures_util::pin_mut!(future);
            assert!(futures_util::poll!(&mut future).is_pending());
            assert_eq!(gw_base_url(), original);
            assert!(shared_session_cache_enabled());
        });
        assert!(shared_session_cache_enabled());
    }

    fn fixed_bytes(bytes: &[u8]) -> impl futures_util::Stream<Item = Result<Vec<u8>, String>> {
        // 在每个 ASCII 字节边界分片，覆盖 SSE 字段名、JSON 和空行分隔符跨包。
        futures_util::stream::iter(bytes.iter().map(|byte| Ok(vec![*byte])).collect::<Vec<_>>())
    }

    // covers: BR-ENT-STATE-001
    #[test]
    fn fixed_stream_preserves_text_and_tool_completion_contracts() {
        tauri::async_runtime::block_on(async {
            let mut visible = String::new();
            let outcome = fixed_round_stream(
            fixed_bytes(b"event: chunk\ndata: {\"text\":\"hello\"}\n\nevent: done\ndata: {\"stop_reason\":\"stop\"}\n\n"),
            |text| { visible.push_str(&text); Ok(()) },
        ).await.unwrap();
            assert_eq!(visible, "hello");
            assert!(matches!(outcome, RoundOutcome::Done { stop_reason } if stop_reason == "stop"));

            // 真实网关在工具完成时仅发 tool_calls，不要求附加 done。
            let outcome = fixed_round_stream(
            fixed_bytes(b"event: tool_calls\ndata: {\"tool_calls\":[{\"id\":\"call-1\",\"name\":\"workspace_glob\",\"arguments\":\"{}\"}]}\n\n"),
            |_| panic!("tool-only response must not emit visible text"),
        ).await.unwrap();
            match outcome {
                RoundOutcome::ToolCalls(calls, _) => {
                    assert_eq!(calls.len(), 1);
                    assert_eq!(calls[0].id, "call-1");
                    assert_eq!(calls[0].name, "workspace_glob");
                    assert_eq!(calls[0].arguments, "{}");
                }
                _ => panic!("expected native tool response"),
            }
        });
    }

    // covers: BR-ENT-STATE-001
    // covers: BR-SYS-OBS-001
    #[test]
    fn fixed_stream_treats_reasoning_progress_as_non_terminal_and_non_visible() {
        tauri::async_runtime::block_on(async {
            let mut visible = String::new();
            let complete = b"event: progress\ndata: {\"phase\":\"reasoning\"}\n\nevent: progress\ndata: {\"phase\":\"upstream\"}\n\nevent: chunk\ndata: {\"text\":\"answer\"}\n\nevent: done\ndata: {\"stop_reason\":\"stop\"}\n\n";
            let outcome = fixed_round_stream(fixed_bytes(complete), |text| {
                visible.push_str(&text);
                Ok(())
            })
            .await
            .unwrap();
            assert!(matches!(outcome, RoundOutcome::Done { .. }));
            assert_eq!(visible, "answer");

            let progress_only = b"event: progress\ndata: {\"phase\":\"reasoning\"}\n\n";
            let outcome = fixed_round_stream(fixed_bytes(progress_only), |_| {
                panic!("progress must not become visible content")
            })
            .await
            .unwrap();
            assert!(matches!(outcome, RoundOutcome::Failed(error)
                if error.code == "AG_GW_STREAM_INCOMPLETE"));

            let invalid =
                b"event: progress\ndata: {\"phase\":\"reasoning\",\"text\":\"hidden\"}\n\n";
            let outcome = fixed_round_stream(fixed_bytes(invalid), |_| Ok(()))
                .await
                .unwrap();
            assert!(matches!(outcome, RoundOutcome::Failed(error)
                if error.code == "AG_GW_STREAM_INVALID_JSON"));

            let unknown_phase = b"event: progress\ndata: {\"phase\":\"unverified\"}\n\n";
            let outcome = fixed_round_stream(fixed_bytes(unknown_phase), |_| Ok(()))
                .await
                .unwrap();
            assert!(matches!(outcome, RoundOutcome::Failed(error)
                if error.code == "AG_GW_STREAM_INVALID_JSON"));

            let assist = b"event: progress\ndata: {\"phase\":\"reasoning\"}\n\nevent: chunk\ndata: {\"text\":\"answer\"}\n\nevent: done\ndata: {\"stop_reason\":\"stop\"}\n\n";
            assert_eq!(
                fixed_assist_stream(fixed_bytes(assist)).await.unwrap(),
                "answer"
            );
        });
    }

    // covers: BR-ENT-STATE-001
    #[test]
    fn fixed_stream_accepts_gateway_tool_argument_progress_without_executing_it() {
        tauri::async_runtime::block_on(async {
            let progress = "event: progress\ndata: {\"phase\":\"tool_arguments\"}\n\n";
            assert_eq!(progress.len(), 50);
            let source = format!(
                "{progress}event: tool_calls\ndata: {{\"tool_calls\":[{{\"id\":\"call-1\",\"name\":\"binder_tool_batch\",\"arguments\":\"{{}}\"}}]}}\n\n"
            );
            let outcome = fixed_round_stream(fixed_bytes(source.as_bytes()), |_| {
                panic!("tool argument progress must not become visible content")
            })
            .await
            .unwrap();
            match outcome {
                RoundOutcome::ToolCalls(calls, _) => {
                    assert_eq!(calls.len(), 1);
                    assert_eq!(calls[0].name, "binder_tool_batch");
                    assert_eq!(calls[0].arguments, "{}");
                }
                _ => panic!("a complete tool_calls event must still be required"),
            }

            let outcome = fixed_round_stream(fixed_bytes(progress.as_bytes()), |_| {
                panic!("tool argument progress must not become visible content")
            })
            .await
            .unwrap();
            assert!(matches!(outcome, RoundOutcome::Failed(error)
                if error.code == "AG_GW_STREAM_INCOMPLETE"));
        });
    }

    // covers: BR-ENT-STATE-001
    #[test]
    fn fixed_stream_eof_never_manufactures_completion() {
        tauri::async_runtime::block_on(async {
            for source in [
            "",
            "event: chunk\ndata: {\"text\":\"partial\"}\n\n",
            "event: done\ndata: {\"stop_reason\":\"stop\"}",
            "event: done\ndata: {\"stop_reason\":\"stop\"}\n\nevent: chunk\ndata:",
            "event: tool_calls\ndata: {\"tool_calls\":[{\"id\":\"c\",\"name\":\"workspace_glob\",\"arguments\":\"{}\"}]}\n\nevent:",
        ] {
            let outcome = fixed_round_stream(fixed_bytes(source.as_bytes()), |_| Ok(())).await.unwrap();
            match outcome {
                RoundOutcome::Failed(error) => {
                    assert_eq!(error.code, "AG_GW_STREAM_INCOMPLETE", "{source}");
                    assert!(error.retriable);
                    assert!(!error.reauth_required);
                }
                _ => panic!("EOF must not become a completed response: {source}"),
            }
        }
        });
    }

    // covers: BR-ENT-STATE-001
    #[test]
    fn malformed_sse_json_fails_before_a_later_completion_can_mask_it() {
        tauri::async_runtime::block_on(async {
            let source = b"event: tool_calls\ndata: {invalid\n\nevent: done\ndata: {\"stop_reason\":\"stop\"}\n\n";
            let outcome = fixed_round_stream(fixed_bytes(source), |_| Ok(()))
                .await
                .unwrap();
            assert!(matches!(outcome, RoundOutcome::Failed(error)
                if error.code == "AG_GW_STREAM_INVALID_JSON" && error.retriable));
        });
    }

    // covers: BR-ENT-STATE-001
    #[test]
    fn fixed_stream_preserves_multibyte_text_split_at_every_network_byte() {
        tauri::async_runtime::block_on(async {
            let source = "event: chunk\ndata: {\"text\":\"中文🙂\"}\n\nevent: done\ndata: {\"stop_reason\":\"stop\"}\n\n";
            let mut visible = String::new();
            let outcome = fixed_round_stream(fixed_bytes(source.as_bytes()), |text| {
                visible.push_str(&text);
                Ok(())
            })
            .await
            .unwrap();
            assert!(matches!(outcome, RoundOutcome::Done { .. }));
            assert_eq!(visible, "中文🙂");
            let crlf = b"event: chunk\r\ndata: {\"text\":\"ok\"}\r\n\r\nevent: done\r\ndata: {\"stop_reason\":\"end_turn\"}\r\n\r\n";
            let mut visible = String::new();
            let outcome = fixed_round_stream(fixed_bytes(crlf), |text| {
                visible.push_str(&text);
                Ok(())
            })
            .await
            .unwrap();
            assert_eq!(visible, "ok");
            assert!(
                matches!(outcome, RoundOutcome::Done { stop_reason } if stop_reason == "end_turn")
            );
        });
    }

    // covers: BR-ENT-STATE-001
    #[test]
    fn fixed_stream_rejects_bad_event_shapes_and_conflicting_completion() {
        tauri::async_runtime::block_on(async {
            for (source, expected_code) in [
                ("event: chunk\ndata: {\"text\":42}\n\nevent: done\ndata: {\"stop_reason\":\"stop\"}\n\n", "AG_GW_STREAM_INVALID_JSON"),
                ("event: done\ndata: {}\n\n", "AG_GW_STREAM_INVALID_JSON"),
                ("event: unknown\ndata: {}\n\nevent: done\ndata: {\"stop_reason\":\"stop\"}\n\n", "AG_GW_STREAM_INVALID_JSON"),
                ("event: tool_calls\ndata: {\"tool_calls\":[]}\n\n", "AG_GW_STREAM_INVALID_JSON"),
                ("event: tool_calls\ndata: {\"tool_calls\":[{\"id\":\"valid\",\"name\":\"workspace_glob\",\"arguments\":\"{}\"},{}]}\n\n", "AG_GW_STREAM_INVALID_JSON"),
                ("event: done\ndata: {\"stop_reason\":\"stop\"}\n\nevent: done\ndata: {\"stop_reason\":\"stop\"}\n\n", "AG_GW_STREAM_INCOMPLETE"),
                ("event: tool_calls\ndata: {\"tool_calls\":[{\"id\":\"valid\",\"name\":\"workspace_glob\",\"arguments\":\"{}\"}]}\n\nevent: done\ndata: {\"stop_reason\":\"stop\"}\n\n", "AG_GW_STREAM_INCOMPLETE"),
                ("event: done\ndata: {\"stop_reason\":\"stop\"}\n\nevent: chunk\ndata: {\"text\":\"late\"}\n\n", "AG_GW_STREAM_INCOMPLETE"),
                ("event: done\ndata: {\"stop_reason\":\"length\"}\n\n", "AG_GW_STREAM_INCOMPLETE"),
                ("event: tool_calls\ndata: {\"tool_calls\":[{\"id\":\"same\",\"name\":\"workspace_glob\",\"arguments\":\"{}\"},{\"id\":\"same\",\"name\":\"read_doc\",\"arguments\":\"{}\"}]}\n\n", "AG_GW_STREAM_INVALID_JSON"),
            ] {
                let outcome = fixed_round_stream(fixed_bytes(source.as_bytes()), |_| Ok(()))
                    .await
                    .unwrap();
                assert!(matches!(outcome, RoundOutcome::Failed(error) if error.code == expected_code), "{source}");
            }
            let invalid_utf8 = b"event: chunk\ndata: {\"text\":\"\xff\"}\n\nevent: done\ndata: {\"stop_reason\":\"stop\"}\n\n";
            let outcome = fixed_round_stream(fixed_bytes(invalid_utf8), |_| Ok(()))
                .await
                .unwrap();
            assert!(
                matches!(outcome, RoundOutcome::Failed(error) if error.code == "AG_GW_STREAM_INVALID_JSON")
            );
        });
    }

    // covers: BR-ENT-STATE-001
    // covers: BR-AG-STATE-003
    #[test]
    fn fixed_assist_stream_requires_valid_utf8_and_one_complete_text_response() {
        tauri::async_runtime::block_on(async {
            let complete = "event: chunk\ndata: {\"text\":\"你好🙂\"}\n\nevent: done\ndata: {\"stop_reason\":\"stop\"}\n\n";
            assert_eq!(
                fixed_assist_stream(fixed_bytes(complete.as_bytes()))
                    .await
                    .unwrap(),
                "你好🙂"
            );
            for (source, expected_code) in [
                ("event: chunk\ndata: {\"text\":\"partial\"}\n\n", "AG_GW_STREAM_INCOMPLETE"),
                ("event: chunk\ndata: {bad}\n\nevent: done\ndata: {\"stop_reason\":\"stop\"}\n\n", "AG_GW_STREAM_INVALID_JSON"),
                ("event: chunk\ndata: {\"text\":\"partial\"}\n\nevent: done\ndata: {\"stop_reason\":\"stop\"}", "AG_GW_STREAM_INCOMPLETE"),
                ("event: tool_calls\ndata: {\"tool_calls\":[{\"id\":\"c\",\"name\":\"workspace_glob\",\"arguments\":\"{}\"}]}\n\n", "AG_GW_STREAM_INVALID_JSON"),
            ] {
                let error = fixed_assist_stream(fixed_bytes(source.as_bytes())).await.unwrap_err();
                assert_eq!(error.code, expected_code, "{source}");
            }
            let invalid_utf8 = b"event: chunk\ndata: {\"text\":\"\xff\"}\n\nevent: done\ndata: {\"stop_reason\":\"stop\"}\n\n";
            let error = fixed_assist_stream(fixed_bytes(invalid_utf8))
                .await
                .unwrap_err();
            assert_eq!(error.code, "AG_GW_STREAM_INVALID_JSON");
            let provider_error = b"event: chunk\ndata: {\"text\":\"partial\"}\n\nevent: error\ndata: {\"code\":\"PROVIDER_BUSY\",\"message\":\"busy\",\"retriable\":true}\n\n";
            let error = fixed_assist_stream(fixed_bytes(provider_error))
                .await
                .unwrap_err();
            assert_eq!(error.code, "PROVIDER_BUSY");
        });
    }

    // covers: BR-ENT-STATE-001
    // covers: BR-SYS-OBS-001
    #[test]
    fn fixed_stream_preserves_transport_provider_and_callback_failures() {
        tauri::async_runtime::block_on(async {
            let stream = futures_util::stream::iter(vec![Err::<Vec<u8>, _>("connection lost")]);
            let outcome = fixed_round_stream(stream, |_| Ok(())).await.unwrap();
            assert!(matches!(outcome, RoundOutcome::Failed(error) if error.code == "AG_GW_STREAM"));
            let outcome = fixed_round_stream(
            fixed_bytes(b"event: error\ndata: {\"code\":\"PROVIDER_BUSY\",\"message\":\"busy\",\"retriable\":true}\n\n"),
            |_| Ok(()),
        ).await.unwrap();
            assert!(
                matches!(outcome, RoundOutcome::Failed(error) if error.code == "PROVIDER_BUSY" && error.retriable)
            );
            let error = fixed_round_stream(
                fixed_bytes(b"event: chunk\ndata: {\"text\":\"bad\"}\n\nevent: done\ndata: {}\n\n"),
                |_| {
                    Err(IpcError::new(
                        "AG_MODEL_CONTROL_MISSING",
                        "missing control",
                        true,
                        false,
                    ))
                },
            )
            .await
            .err()
            .expect("callback failure must propagate");
            assert_eq!(error.code, "AG_MODEL_CONTROL_MISSING");
        });
    }

    // covers: BR-ENT-STATE-001
    #[test]
    fn fixed_stream_can_be_cancelled_while_waiting_for_bytes() {
        tauri::async_runtime::block_on(async {
            use futures_util::future::{AbortHandle, Abortable};
            let (handle, registration) = AbortHandle::new_pair();
            let stream = futures_util::stream::pending::<Result<Vec<u8>, String>>();
            let future = Abortable::new(fixed_round_stream(stream, |_| Ok(())), registration);
            futures_util::pin_mut!(future);
            assert!(futures_util::poll!(&mut future).is_pending());
            handle.abort();
            assert!(future.await.is_err());
            // 此断言仅证明传输 future 可取消；不冒充 AgentTurn DB/UI 的取消闭合证据。
        });
    }

    // covers: BR-ENT-STATE-001
    // 门禁前置：Streaming 仅经 GateSubmitting+gatePassed 可达；流式三终态；断网→GateDenied；终态冻结。
    #[test]
    fn streaming_only_after_gate_and_three_stream_terminals() {
        assert_eq!(transition(Idle, Submit), Some(GateSubmitting));
        assert_eq!(transition(GateSubmitting, GatePassed), Some(Streaming));
        // 流式三终态
        assert_eq!(transition(Streaming, StreamDone), Some(Completed));
        assert_eq!(transition(Streaming, Cancel), Some(Interrupted));
        assert_eq!(transition(Streaming, StreamError), Some(Errored));
        // 门禁拒绝 / 断网 → GateDenied 终态
        assert_eq!(
            transition(GateSubmitting, InvokeEvent::GateDenied),
            Some(InvokeState::GateDenied)
        );
        assert_eq!(
            transition(GateSubmitting, Offline),
            Some(Errored),
            "断网失败关闭但不是授权拒绝"
        );
        assert_eq!(transition(GateSubmitting, GateFailed), Some(Errored));
        // 结构性门禁前置：除 GateSubmitting+gatePassed 外无路径达 Streaming
        for from in [
            Idle,
            Streaming,
            Completed,
            InvokeState::GateDenied,
            Interrupted,
            Errored,
        ] {
            assert_eq!(
                transition(from, GatePassed),
                None,
                "{from:?} 不应可达 Streaming"
            );
        }
        // 终态冻结
        for ev in [Submit, GatePassed, StreamDone, Cancel] {
            assert_eq!(transition(Completed, ev), None);
            assert_eq!(transition(InvokeState::GateDenied, ev), None);
            assert_eq!(transition(Errored, ev), None);
        }
    }

    // covers: BR-ENT-VERIFY-001
    // 裁决唯一源服务端：Pass 仅来自 Passed；Denied/断网→Deny；无令牌拒绝（无本地假通过路径）。
    #[test]
    fn verdict_is_server_decided_never_local_pass() {
        assert_eq!(
            submit_for_verdict(Some("tok"), ServerVerdict::Passed).unwrap(),
            GateOutcome::Pass
        );
        assert_eq!(
            submit_for_verdict(Some("tok"), ServerVerdict::Denied).unwrap(),
            GateOutcome::Deny
        );
        // 不可达不构成服务端裁决，仍失败关闭。
        let offline = submit_for_verdict(Some("tok"), ServerVerdict::Unreachable).unwrap_err();
        assert_eq!(offline.code, "ENT_GATE_UNREACHABLE");
        assert!(offline.retriable && !offline.reauth_required);
        // 无令牌拒绝（须提交令牌经服务端裁决）
        let err = submit_for_verdict(None, ServerVerdict::Passed).unwrap_err();
        assert_eq!(err.code, "ENT_NO_TOKEN");
        assert!(submit_for_verdict(Some("  "), ServerVerdict::Passed).is_err());
    }

    // covers: BR-ENT-VERIFY-001
    // `/gate/check` JSON verdict 只把服务端 passed 映射为 Passed，其余均 Denied。
    #[test]
    fn gate_check_body_maps_only_passed_to_server_passed() {
        assert_eq!(
            verdict_from_gate_body(&GateCheckBody {
                verdict: "passed".into(),
                reason: None,
                reauth_required: None,
            })
            .unwrap(),
            ServerVerdict::Passed
        );
        assert_eq!(
            verdict_from_gate_body(&GateCheckBody {
                verdict: "denied".into(),
                reason: Some("quota".into()),
                reauth_required: None,
            })
            .unwrap(),
            ServerVerdict::Denied
        );
        for verdict in ["", "allow", "PASSED", "unknown"] {
            assert_eq!(
                verdict_from_gate_body(&GateCheckBody {
                    verdict: verdict.into(),
                    reason: None,
                    reauth_required: None
                })
                .unwrap_err()
                .code,
                "ENT_GATE_BAD_RESPONSE"
            );
        }
    }

    // covers: BR-SYS-OBS-001
    // 云调用三类失败统一错误形状：错误码 + 消息 + 可重试 + 需重认证 四字段齐备且一致可读。
    #[test]
    fn cloud_errors_share_unified_shape() {
        for kind in [
            CloudFailure::Auth,
            CloudFailure::Gate,
            CloudFailure::Gateway,
        ] {
            let e = cloud_error(kind, "CLOUD_X", "失败", true, true);
            assert_eq!(e.code, "CLOUD_X");
            assert!(!e.message.is_empty());
            assert!(e.retriable && e.reauth_required); // 四字段齐备
        }
    }

    // covers: BR-SYS-OBS-001
    // 请求过程日志只记录可关联阶段与体量，不重复打印 prompt、工具参数或令牌。
    #[test]
    fn request_trace_records_shape_without_repeating_payload() {
        let messages = serde_json::json!([
            {"role": "system", "content": "SECRET_SYSTEM_PROMPT"},
            {"role": "user", "content": "SECRET_USER_DOCUMENT"}
        ]);
        let tools = serde_json::json!([{
            "type": "function",
            "function": {
                "name": "read_doc",
                "description": "SECRET_TOOL_DESCRIPTION"
            }
        }]);
        let trace = RequestLifecycleTrace {
            enabled: false,
            model_io_enabled: false,
            turn_id: "turn-trace".to_string(),
            round_index: 2,
            attempt: 1,
            started_at: std::time::Instant::now(),
            terminal_emitted: true,
        };
        let record = trace.record(
            "request_started",
            serde_json::json!({
                "request": request_shape(&messages, &tools),
                "token_present": true,
            }),
        );
        let serialized = serde_json::to_string(&record).unwrap();

        assert_eq!(record["trace_marker"], "[REQUEST-TRACE]");
        assert_eq!(record["turn_id"], "turn-trace");
        assert_eq!(record["model_call_round"], 2);
        assert_eq!(record["phase"], "request_started");
        assert_eq!(record["details"]["request"]["message_count"], 2);
        assert_eq!(record["details"]["request"]["tool_count"], 1);
        assert!(!serialized.contains("SECRET_SYSTEM_PROMPT"));
        assert!(!serialized.contains("SECRET_USER_DOCUMENT"));
        assert!(!serialized.contains("SECRET_TOOL_DESCRIPTION"));
        assert_eq!(serialized.lines().count(), 1);

        // Full payloads require a separate, development-only opt-in. The ordinary
        // request trace above remains metadata-only even when audit helpers exist.
        for configured in [None, Some(""), Some("0"), Some("false")] {
            assert!(!model_io_audit_allowed(true, configured));
        }
        for configured in ["1", "true", "YES", " on "] {
            assert!(model_io_audit_allowed(true, Some(configured)));
            assert!(!model_io_audit_allowed(false, Some(configured)));
        }
        assert!(trace
            .model_io_record("request_sending", messages.clone())
            .is_none());
        let invalid_arguments = "{\"control\":,\"calls\":[]}";
        let response = GatewaySseEvent::ToolCalls(
            vec![GwToolCall {
                id: "synthetic-call".into(),
                name: "binder_tool_batch".into(),
                arguments: invalid_arguments.into(),
            }],
            None,
            None,
            None,
        );
        assert!(trace.model_io_response(&response, 1).is_none());
        let full_trace = RequestLifecycleTrace {
            enabled: false,
            model_io_enabled: true,
            turn_id: trace.turn_id.clone(),
            round_index: trace.round_index,
            attempt: trace.attempt,
            started_at: std::time::Instant::now(),
            terminal_emitted: true,
        };
        let full_request = full_trace
            .model_io_record(
                "request_sending",
                serde_json::json!({
                    "provider": "synthetic", "model": "synthetic",
                    "messages": messages, "tools": tools, "stream": true,
                }),
            )
            .unwrap();
        assert_eq!(full_request["turn_id"], "turn-trace");
        assert_eq!(full_request["model_call_round"], 2);
        assert_eq!(
            full_request["details"]["messages"][0]["content"],
            "SECRET_SYSTEM_PROMPT"
        );
        assert!(full_request["details"].get("token").is_none());
        assert!(full_request["details"].get("headers").is_none());
        let full_response = full_trace.model_io_response(&response, 3).unwrap();
        let call = &full_response["details"]["response"]["tool_calls"][0];
        assert_eq!(call["arguments"], invalid_arguments);
        assert_eq!(call["arguments_utf8_bytes"], invalid_arguments.len());
        assert_eq!(call["arguments_sha256"].as_str().unwrap().len(), 64);
        assert_eq!(call["arguments_json_error"]["category"], "Syntax");
        assert_eq!(call["arguments_json_error"]["line"], 1);
        assert!(call["arguments_json_error"]["column"].as_u64().unwrap() > 0);
        assert_eq!(full_response["details"]["event_seq"], 3);

        let valid_arguments =
            serde_json::json!({"html":"<p class=\"test\">中文\n第二行</p>"}).to_string();
        let valid_response = full_trace
            .model_io_response(
                &GatewaySseEvent::ToolCalls(
                    vec![GwToolCall {
                        id: "synthetic-valid".into(),
                        name: "binder_tool_batch".into(),
                        arguments: valid_arguments.clone(),
                    }],
                    None,
                    None,
                    None,
                ),
                4,
            )
            .unwrap();
        let valid_call = &valid_response["details"]["response"]["tool_calls"][0];
        assert_eq!(valid_call["arguments"], valid_arguments);
        assert!(valid_call["arguments_json_error"].is_null());
        assert_ne!(valid_call["arguments_sha256"], call["arguments_sha256"]);

        let raw_text =
            "<binder-turn-control>{\"nextAction\":\"final\"}</binder-turn-control>\n中文";
        let text_response = full_trace
            .model_io_response(&GatewaySseEvent::Chunk(raw_text.into()), 5)
            .unwrap();
        assert_eq!(text_response["details"]["response"]["text"], raw_text);
        assert_eq!(text_response.to_string().lines().count(), 1);
        let error_response = full_trace
            .model_io_response(
                &GatewaySseEvent::Error(
                    IpcError::new(
                        "SYNTHETIC_FAILURE",
                        "SECRET_UPSTREAM_CREDENTIAL",
                        true,
                        false,
                    ),
                    None,
                    None,
                ),
                6,
            )
            .unwrap();
        assert!(!error_response
            .to_string()
            .contains("SECRET_UPSTREAM_CREDENTIAL"));

        use sha2::{Digest, Sha256};
        // Exercise the actual formatter with >64KiB, multibyte text, escapes and
        // worst-case JSON escaping, not a mocked/truncated record.
        for repeated in ["中文🙂\n\"\\", "\u{0001}\t\r"] {
            let record = full_trace
                .model_io_record(
                    "request_sending",
                    serde_json::json!({"synthetic":repeated.repeat(40_000)}),
                )
                .unwrap();
            let original = record.to_string();
            assert!(original.len() > 65_536);
            let lines = model_io_audit_lines(&record);
            let parts = lines
                .iter()
                .map(|line| {
                    assert!(
                        line.len() + 1 <= 8192,
                        "physical log line exceeded collector-safe bound"
                    );
                    assert_eq!(line.lines().count(), 1);
                    serde_json::from_str::<serde_json::Value>(
                        line.strip_prefix("[MODEL-IO-AUDIT] ").unwrap(),
                    )
                    .unwrap()
                })
                .collect::<Vec<_>>();
            assert!(parts.len() > 1);
            for (index, part) in parts.iter().enumerate() {
                assert_eq!(part["phase"], "record_fragment");
                assert_eq!(part["part_index"], index + 1);
                assert_eq!(part["total_parts"], parts.len());
                assert_eq!(part["record_id"], parts[0]["record_id"]);
                assert_eq!(part["record_sha256"], parts[0]["record_sha256"]);
                assert_eq!(part["total_utf8_bytes"], original.len());
            }
            let reconstructed = parts
                .iter()
                .map(|part| part["fragment"].as_str().unwrap())
                .collect::<String>();
            assert_eq!(reconstructed, original);
            assert_eq!(
                format!("{:x}", Sha256::digest(reconstructed.as_bytes())),
                parts[0]["record_sha256"]
            );
            assert_eq!(
                serde_json::from_str::<serde_json::Value>(&reconstructed).unwrap(),
                record
            );
            let missing = parts[1..]
                .iter()
                .map(|part| part["fragment"].as_str().unwrap())
                .collect::<String>();
            assert_ne!(
                missing.len(),
                parts[0]["total_utf8_bytes"].as_u64().unwrap() as usize
            );
            assert_ne!(
                format!("{:x}", Sha256::digest(missing.as_bytes())),
                parts[0]["record_sha256"]
            );
            let duplicated = format!(
                "{}{}",
                reconstructed,
                parts[0]["fragment"].as_str().unwrap()
            );
            assert_ne!(
                format!("{:x}", Sha256::digest(duplicated.as_bytes())),
                parts[0]["record_sha256"]
            );
        }
        let small = model_io_audit_lines(&text_response);
        assert_eq!(small, vec![format!("[MODEL-IO-AUDIT] {text_response}")]);
        let oversized_identity =
            serde_json::json!({"turn_id":"中".repeat(10_000),"phase":"p".repeat(10_000)});
        assert!(model_io_audit_lines(&oversized_identity)
            .iter()
            .all(|line| line.len() + 1 <= 8192));
    }

    #[test]
    fn parse_retry_after_header_supports_seconds_and_http_date() {
        // Numeric seconds + 30s cap
        assert_eq!(parse_retry_after_header_ms("2.5", 0), Some(2_500));
        assert_eq!(parse_retry_after_header_ms("120", 0), Some(30_000));
        assert_eq!(parse_retry_after_header_ms("0", 0), Some(0));
        assert_eq!(parse_retry_after_header_ms("-5", 0), None);
        // RFC 7231 IMF-fixdate: Wed, 21 Oct 2015 07:28:00 GMT == 1445412480s
        let target_ms = 1_445_412_480_000u64;
        assert_eq!(
            parse_retry_after_header_ms("Wed, 21 Oct 2015 07:28:00 GMT", target_ms - 4_500),
            Some(4_500)
        );
        // Distant future capped at 30_000ms
        assert_eq!(
            parse_retry_after_header_ms("Wed, 21 Oct 2015 07:28:00 GMT", target_ms - 90_000),
            Some(30_000)
        );
        // Past date clamps to 0
        assert_eq!(
            parse_retry_after_header_ms("Wed, 21 Oct 2015 07:28:00 GMT", target_ms + 5_000),
            Some(0)
        );
        assert_eq!(parse_retry_after_header_ms("not-a-date", target_ms), None);
    }

    #[test]
    fn commercial_gateway_denials_are_non_retryable_and_never_echo_body() {
        for (status, body, expected) in [
            (402, r#"{"code":"quota_exceeded"}"#, "AG_QUOTA_EXCEEDED"),
            (403, r#"{"code":"suspended"}"#, "ENT_SUBSCRIPTION_SUSPENDED"),
            (403, r#"{"code":"no_subscription"}"#, "ENT_NO_SUBSCRIPTION"),
            (403, r#"{"code":"byok_not_allowed"}"#, "ENT_BYOK_NOT_ALLOWED"),
            (403, r#"{"code":"forbidden"}"#, "ENT_GATE_DENIED"),
        ] {
            let error = map_gateway_http_error(status, body);
            assert_eq!(error.code, expected, "status={status} body={body}");
            assert!(!error.retriable, "commercial denial must not retry: {expected}");
            assert!(!error.reauth_required);
            assert!(!error.message.contains('{'), "raw body must not reach user message");
            assert!(!error.message.contains("SECRET"), "raw body must not reach user message");
        }
    }

    #[test]
    fn true_rate_limit_and_server_failure_remain_retryable() {
        let rate = map_gateway_http_error(429, r#"{"code":"rate_limited","retriable":true}"#);
        assert_eq!(rate.code, "AG_GW_HTTP_429");
        assert!(rate.retriable);

        let server = map_gateway_http_error(503, "upstream exploded: SECRET");
        assert_eq!(server.code, "AG_GW_HTTP_503");
        assert!(server.retriable);
        assert!(!server.message.contains("SECRET"));
    }

    #[test]
    fn gate_decision_preserves_commercial_reason_without_retry() {
        let quota = gate_decision_from_gateway_error(
            map_gateway_http_error(402, r#"{"code":"quota_exceeded"}"#),
            Some("session-token"),
        )
        .unwrap();
        assert_eq!(quota.outcome, GateOutcome::Deny);
        assert_eq!(quota.reason.as_deref(), Some("quota_exceeded"));
        assert!(!quota.reauth_required);

        let suspended = gate_decision_from_gateway_error(
            map_gateway_http_error(403, r#"{"code":"suspended"}"#),
            Some("session-token"),
        )
        .unwrap();
        assert_eq!(suspended.reason.as_deref(), Some("suspended"));
        assert!(!suspended.reauth_required);
    }

    #[test]
    fn probe_401_requires_reauth_and_403_maps_to_explicit_code() {
        let unauthorized = probe_capability_http_error(401, "{}").unwrap();
        assert_eq!(unauthorized.code, "ENT_NO_TOKEN");
        assert!(unauthorized.reauth_required);
        assert!(!unauthorized.retriable);

        let byok = probe_capability_http_error(
            403,
            r#"{"code":"byok_not_allowed","reason":"byok_not_allowed"}"#,
        )
        .unwrap();
        assert_eq!(byok.code, "ENT_BYOK_NOT_ALLOWED");
        assert!(!byok.retriable);
    }

    #[tokio::test]
    async fn fetch_models_with_bearer_sends_authorization_header() {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let handle = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut raw = Vec::new();
            let mut buf = [0u8; 4096];
            loop {
                let read = stream.read(&mut buf).unwrap();
                if read == 0 {
                    break;
                }
                raw.extend_from_slice(&buf[..read]);
                if raw.windows(4).any(|window| window == b"\r\n\r\n") {
                    break;
                }
            }
            let text = String::from_utf8_lossy(&raw).to_ascii_lowercase();
            let body = r#"{"models":[{"provider":"deepseek","model":"deepseek-flash","label":"Flash","source":"preset"}]}"#;
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            stream.write_all(response.as_bytes()).unwrap();
            text
        });
        let url = format!("http://{addr}");
        let models = with_test_gateway(url, async {
            fetch_models_with_timeout(
                std::time::Duration::from_secs(2),
                None,
                Some("session-token"),
                true,
            )
            .await
        })
        .await
        .unwrap();
        assert_eq!(models.len(), 1);
        let request = handle.join().unwrap();
        assert!(request.contains("authorization: bearer session-token"));
    }

    #[test]
    fn http_client_pool_reuses_clients_by_timeout_and_proxy_mode() {
        let _c1 = pooled_gateway_client().expect("default pooled client");
        let _c2 = pooled_gateway_client().expect("cached pooled client");
        let _c3 = invocation_client_with_read_timeout(Some(std::time::Duration::from_secs(15)))
            .expect("read-timeout pooled client");
        let pool = HTTP_CLIENT_POOL.get().expect("pool initialized");
        let guard = pool.lock().unwrap();
        assert!(guard.contains_key(&(false, None)));
        assert!(guard.contains_key(&(false, Some(15_000))));
    }

    #[test]
    fn assist_stream_aborts_immediately_on_cancel_signal() {
        tauri::async_runtime::block_on(async {
            let signal = AssistCancelSignal::new();
            let trigger = signal.clone();
            let pending_stream = futures_util::stream::pending::<Result<Vec<u8>, String>>();
            let handle = std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(20));
                trigger.cancel();
            });
            let err = consume_assist_stream(pending_stream, Some(&signal), None)
                .await
                .expect_err("cancelled assist stream should abort immediately");
            handle.join().unwrap();
            assert_eq!(err.code, "AG_ASSIST_CANCELLED");
        });
    }
