//! PI-KB-02 · 检索召回供给（本地化硬边界 · M3 SQLite FTS5 双语检索） · KB-RETRIEVE / BR-KB-DATA-002
//!
//! 承接 A-KB-M-T-01 §3：检索召回**全程本地执行**——索引构建与查询不得将库内容经网络上行（含禁用云端
//! embedding；本地化是硬边界，违反即产品边界变更须 APC 授权）；仅召回当前 workspace 的**存续**条目
//! （已删除不召回，无悬空）；召回供给含 source_ref（消费方可溯源）；无相关召回**供给空集**不注入噪声。
//! M3-WP3.1 升级为本地 SQLite FTS5（`unicode61` + Rust CJK 2-gram/3-gram 轻分词 + BM25 排序），
//! FTS5 零命中时降级为拆词重叠与子串打分，确保短词与精确编号不漏且无关词返回空集。

use super::store::{tokenize_bilingual_for_fts, upsert_fts_row};
use crate::types::KnowledgeInjection;
use rusqlite::Connection;
use std::collections::HashSet;

const MAX_FTS_QUERY_TERMS: usize = 24;
const MAX_RETRIEVE_HITS: usize = 20;

/// 惰性回填当前 workspace 尚未进入 `knowledge_entries_fts` 的旧库条目（兼容 v25→v26 平滑升级）。
fn ensure_fts_backfilled(conn: &Connection, workspace_id: &str) -> rusqlite::Result<()> {
    let missing: Vec<(String, String, Option<String>, String)> = {
        let mut stmt = conn.prepare(
            "SELECT k.entry_id, k.source_ref, k.organization, k.content \
             FROM knowledge_entries k \
             WHERE k.workspace_id = ?1 \
               AND NOT EXISTS ( \
                   SELECT 1 FROM knowledge_entries_fts f \
                   WHERE f.entry_id = k.entry_id AND f.workspace_id = k.workspace_id \
               )",
        )?;
        let rows = stmt.query_map([workspace_id], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Option<String>>(2)?,
                r.get::<_, String>(3)?,
            ))
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };
    if missing.is_empty() {
        return Ok(());
    }
    conn.execute_batch("SAVEPOINT kb_fts_backfill;")?;
    let res: rusqlite::Result<()> = (|| {
        for (entry_id, source_ref, organization, content) in &missing {
            upsert_fts_row(
                conn,
                entry_id,
                workspace_id,
                source_ref,
                organization.as_deref(),
                content,
            )?;
        }
        Ok(())
    })();
    match res {
        Ok(()) => conn.execute_batch("RELEASE SAVEPOINT kb_fts_backfill;"),
        Err(e) => {
            let _ = conn.execute_batch(
                "ROLLBACK TO SAVEPOINT kb_fts_backfill; RELEASE SAVEPOINT kb_fts_backfill;",
            );
            Err(e)
        }
    }
}

fn build_safe_fts_match_expr(tokens: &[String]) -> Option<String> {
    let mut seen = HashSet::new();
    let has_multi_char = tokens.iter().any(|t| t.chars().count() >= 2);
    let mut quoted_terms = Vec::new();
    for tok in tokens {
        if has_multi_char && tok.chars().count() < 2 {
            continue;
        }
        let clean: String = tok
            .chars()
            .filter(|&c| c != '"' && c != '\0' && !c.is_control())
            .collect();
        if clean.is_empty() || !seen.insert(clean.clone()) {
            continue;
        }
        quoted_terms.push(format!("\"{clean}\""));
        if quoted_terms.len() >= MAX_FTS_QUERY_TERMS {
            break;
        }
    }
    if quoted_terms.is_empty() {
        None
    } else {
        Some(quoted_terms.join(" OR "))
    }
}

fn retrieve_fts5_bm25(
    conn: &Connection,
    workspace_id: &str,
    match_expr: &str,
) -> rusqlite::Result<(Vec<KnowledgeInjection>, u64)> {
    let mut stmt = conn.prepare(
        "SELECT k.content, k.source_ref, k.organization, bm25(knowledge_entries_fts) AS score \
         FROM knowledge_entries_fts \
         INNER JOIN knowledge_entries k \
             ON k.entry_id = knowledge_entries_fts.entry_id \
            AND k.workspace_id = knowledge_entries_fts.workspace_id \
         WHERE knowledge_entries_fts.workspace_id = ?1 \
           AND knowledge_entries_fts MATCH ?2 \
         ORDER BY score ASC, k.created_at ASC \
         LIMIT ?3",
    )?;
    let rows = stmt.query_map(
        rusqlite::params![workspace_id, match_expr, MAX_RETRIEVE_HITS as i64],
        |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Option<String>>(2)?,
                r.get::<_, f64>(3)?,
            ))
        },
    )?;
    let mut out = Vec::new();
    let mut top_score_bps = 0u64;
    for row in rows {
        let (content, source_ref, organization, bm25_score) = row?;
        if out.is_empty() {
            // SQLite bm25() 越小（越负）相关性越高，转为正标量基点供脱敏遥测观察。
            top_score_bps = ((-bm25_score).max(0.0) * 1_000.0).min(100_000.0) as u64;
        }
        out.push(KnowledgeInjection {
            content,
            source_ref,
            organization,
        });
    }
    Ok((out, top_score_bps))
}

fn retrieve_fallback_substr(
    conn: &Connection,
    workspace_id: &str,
    q_lower: &str,
    query_tokens: &[String],
) -> rusqlite::Result<(Vec<KnowledgeInjection>, u64)> {
    let mut stmt = conn.prepare(
        "SELECT content, source_ref, organization FROM knowledge_entries \
         WHERE workspace_id=?1 ORDER BY created_at ASC",
    )?;
    let rows = stmt.query_map([workspace_id], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, Option<String>>(2)?,
        ))
    })?;
    let mut scored: Vec<(usize, usize, KnowledgeInjection)> = Vec::new();
    let multi_tokens: Vec<&str> = query_tokens
        .iter()
        .map(String::as_str)
        .filter(|t| t.chars().count() >= 2)
        .collect();
    for (idx, row) in rows.enumerate() {
        let (content, source_ref, organization) = row?;
        let hay = format!(
            "{} {} {}",
            content.to_lowercase(),
            source_ref.to_lowercase(),
            organization.as_deref().unwrap_or("").to_lowercase()
        );
        let exact = hay.contains(q_lower);
        let token_hits = if exact {
            multi_tokens.len().max(1) + 10
        } else {
            multi_tokens.iter().filter(|tok| hay.contains(**tok)).count()
        };
        if exact || token_hits > 0 {
            scored.push((
                token_hits,
                idx,
                KnowledgeInjection {
                    content,
                    source_ref,
                    organization,
                },
            ));
        }
    }
    scored.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    let top_bps = scored
        .first()
        .map(|(hits, _, _)| (*hits as u64).saturating_mul(1_000).min(100_000))
        .unwrap_or(0);
    let out = scored
        .into_iter()
        .take(MAX_RETRIEVE_HITS)
        .map(|(_, _, item)| item)
        .collect();
    Ok((out, top_bps))
}

/**
 * @GOV
 * codes:    BR-KB-DATA-002-QUERY-KB-KB-RETRIEVE-001
 * type:     QUERY
 * chain:    KB-RETRIEVE
 * rules:    BR-KB-DATA-002
 * boundary: in=workspaceLocalQuery | out=localKnowledgeInjections(noUplinkScopedLiveEmptyWhenNoMatch)
 */
/// 本地检索召回（BR-KB-DATA-002）：纯本地 SQLite FTS5 + BM25（无网络上行）；仅当前 workspace 的存续条目
/// （已删除物理不存在且同步删出 FTS 索引，绝不悬空）；空查询或无匹配 → **空集**（不注入噪声）；命中含 `source_ref` 可溯源。
pub fn retrieve(
    conn: &Connection,
    workspace_id: &str,
    query: &str,
) -> rusqlite::Result<Vec<KnowledgeInjection>> {
    let started = std::time::Instant::now();
    let q = query.trim().to_lowercase();
    if q.is_empty() {
        if crate::ag::dev_log::track_a_enabled() {
            let duration_ms = started.elapsed().as_millis().min(u64::MAX as u128) as u64;
            crate::ag::dev_log::emit_v2(
                "AG_KNOWLEDGE",
                "DEBUG",
                None,
                None,
                None,
                "kb.query_executed",
                "本地知识检索（空查询）",
                None,
                Some(serde_json::json!({
                    "kbMode": "fts5_bm25",
                    "queryTokenCount": 0,
                    "hitCount": 0,
                    "kbHitCount": 0,
                    "kbTopScoreBps": 0,
                    "workspaceIsolated": true,
                })),
                crate::ag::dev_log::EmitExtras {
                    duration_ms: Some(duration_ms),
                    status: Some("ok".to_string()),
                    ..Default::default()
                },
            );
        }
        return Ok(Vec::new()); // 空查询不注入
    }

    let _ = ensure_fts_backfilled(conn, workspace_id);
    let query_tokens = tokenize_bilingual_for_fts(&q);
    let mut mode = "fts5_bm25";
    let mut top_score_bps = 0u64;
    let mut out = if let Some(match_expr) = build_safe_fts_match_expr(&query_tokens) {
        match retrieve_fts5_bm25(conn, workspace_id, &match_expr) {
            Ok((hits, score_bps)) => {
                top_score_bps = score_bps;
                hits
            }
            Err(_) => Vec::new(),
        }
    } else {
        Vec::new()
    };

    if out.is_empty() {
        mode = "fallback_substr";
        let (fallback_hits, fallback_bps) =
            retrieve_fallback_substr(conn, workspace_id, &q, &query_tokens)?;
        out = fallback_hits;
        top_score_bps = fallback_bps;
    }

    if crate::ag::dev_log::track_a_enabled() {
        let duration_ms = started.elapsed().as_millis().min(u64::MAX as u128) as u64;
        crate::ag::dev_log::emit_v2(
            "AG_KNOWLEDGE",
            "INFO",
            None,
            None,
            None,
            "kb.query_executed",
            &format!("本地知识检索完成 mode={mode} hits={}", out.len()),
            None,
            Some(serde_json::json!({
                "kbMode": mode,
                "queryTokenCount": query_tokens.len(),
                "hitCount": out.len(),
                "kbHitCount": out.len(),
                "kbTopScoreBps": top_score_bps,
                "workspaceIsolated": true,
            })),
            crate::ag::dev_log::EmitExtras {
                duration_ms: Some(duration_ms),
                status: Some("ok".to_string()),
                ..Default::default()
            },
        );
    }
    Ok(out) // 无匹配 → 空集（不注入噪声）
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;
    use crate::kb::store;

    fn fresh() -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
        db::migrate(&mut conn).unwrap();
        conn
    }

    // covers: BR-KB-DATA-002
    // 本地检索：命中含 source_ref 可溯源；仅当前 workspace（隔离）；空查询/无匹配 → 空集不注入。
    #[test]
    fn local_retrieve_scoped_traceable_and_empty_on_no_match() {
        let conn = fresh();
        store::ingest(
            &conn,
            "ws1",
            "TipTap 编辑器集成笔记",
            "doc:a.md",
            Some("编辑"),
        )
        .unwrap();
        store::ingest(&conn, "ws1", "Tauri IPC 设计", "doc:b.md", None).unwrap();
        store::ingest(&conn, "ws2", "TipTap 其它 workspace", "doc:c.md", None).unwrap();

        let hits = retrieve(&conn, "ws1", "tiptap").unwrap();
        assert_eq!(hits.len(), 1); // 仅 ws1 命中（不跨 workspace）
        assert_eq!(hits[0].source_ref, "doc:a.md"); // 可溯源

        // 无匹配 → 空集（不注入噪声）
        assert!(retrieve(&conn, "ws1", "无关词xyz").unwrap().is_empty());
        // 空查询 → 空集
        assert!(retrieve(&conn, "ws1", "   ").unwrap().is_empty());
    }

    // covers: BR-KB-DATA-002
    // 删除即不召回：入库可召回，删除后同一查询不再召回（主表与 FTS5 同步清除，无悬空）。
    #[test]
    fn deleted_entries_are_not_recalled() {
        let conn = fresh();
        let id = store::ingest(&conn, "ws1", "可被删除的知识条目", "doc:x.md", None).unwrap();
        assert_eq!(retrieve(&conn, "ws1", "可被删除").unwrap().len(), 1);
        // 删除即生效
        assert!(store::delete_entry(&conn, "ws1", &id).unwrap());
        // 删除即不召回（主表与 FTS5 均清空，无悬空）
        assert!(retrieve(&conn, "ws1", "可被删除").unwrap().is_empty());
        let fts_left: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM knowledge_entries_fts WHERE entry_id=?1",
                [&id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(fts_left, 0);
    }

    // covers: BR-KB-DATA-002
    // M3-WP3.1：双语口语化多词查询经 FTS5 CJK 2/3-gram + BM25 一次命中且相关度排第一；抗特殊符号注入；旧库存量自动回填。
    #[test]
    fn fts5_bilingual_colloquial_recall_ranking_safety_and_legacy_backfill() {
        let conn = fresh();
        store::ingest(
            &conn,
            "ws1",
            "星河版企业网关标准年订阅费为 9.6 万元/集群，含 7x24 小时工单响应。",
            "docs/pricing/enterprise_2026.md",
            Some("商务报价"),
        )
        .unwrap();
        store::ingest(
            &conn,
            "ws1",
            "星河版企业网关 v3.2 单节点峰值吞吐可达 12,000 QPS，P99 响应延迟稳定控制在 18ms 以内，支持国密 SM4 硬件加速。",
            "docs/arch/xinghe_gateway_benchmark.md",
            Some("产品技术指标"),
        )
        .unwrap();

        // 口语化多词查询（旧 contains(&q) 必然 0 命中；FTS5 必须一次命中且把技术指标排第 1）
        let hits = retrieve(&conn, "ws1", "星河网关 并发 尾延迟 国密").unwrap();
        assert!(!hits.is_empty(), "口语多词查询应经 FTS5 命中");
        assert_eq!(
            hits[0].source_ref, "docs/arch/xinghe_gateway_benchmark.md",
            "BM25 应将同时命中星河+网关+延迟+国密的技术指标条目排在首位"
        );

        // 含 FTS5 操作符与特殊标点的输入绝不能导致 SQL 报错
        let safe_hits = retrieve(&conn, "ws1", "SM4: \"18ms\" OR (网关*) -foo").unwrap();
        assert!(!safe_hits.is_empty());
        assert_eq!(safe_hits[0].source_ref, "docs/arch/xinghe_gateway_benchmark.md");

        // 模拟 v25 升级前直接落入主表的存量条目，检索时应自动惰性回填至 FTS5 并成功召回
        conn.execute(
            "INSERT INTO knowledge_entries (entry_id, workspace_id, content, organization, source_ref, created_at, updated_at) \
             VALUES ('legacy_kb_1', 'ws1', '量子加密协议支持抗量子签名算法', '安全规范', 'docs/legacy.md', 1, 1)",
            [],
        )
        .unwrap();
        let legacy_hits = retrieve(&conn, "ws1", "抗量子 签名").unwrap();
        assert_eq!(legacy_hits.len(), 1);
        assert_eq!(legacy_hits[0].source_ref, "docs/legacy.md");
    }
}
