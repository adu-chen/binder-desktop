//! Phase 2 Wave 7 · 写作域精确计算与统计工具组（零 Shell、零新增依赖）：
//! 1. `compute_math` — 确定性递归下降数学表达式求值器（单条或批量、命名变量、商业/写作常用函数）
//! 2. `compute_stats` — 确定性描述性统计引擎（支持直接数值数组、多序列或工作区 `.xlsx` 表列/区域直算）

use crate::ag::blocks::AgentReadContext;
use crate::ipc::IpcError;
use std::collections::BTreeMap;

const MAX_EXPR_CHARS: usize = 1024;
const MAX_BATCH_EXPRS: usize = 32;
const MAX_RECURSION_DEPTH: usize = 64;
const MAX_STAT_VALUES: usize = 50_000;
const MAX_STAT_SERIES: usize = 16;
const MAX_PRECISION: u32 = 12;

fn arg_err(msg: impl AsRef<str>) -> IpcError {
    IpcError::new("AG_TOOL_ARG", msg.as_ref(), false, false)
}

fn compute_err(msg: impl AsRef<str>) -> IpcError {
    IpcError::new("AG_COMPUTE_ERR", msg.as_ref(), false, false)
}

fn round_to(val: f64, precision: Option<u32>) -> f64 {
    let Some(p) = precision else {
        return if val == 0.0 { 0.0 } else { val };
    };
    let factor = 10f64.powi(p as i32);
    let rounded = (val * factor).round() / factor;
    if rounded == 0.0 {
        0.0
    } else {
        rounded
    }
}

fn format_number(val: f64, precision: Option<u32>) -> String {
    match precision {
        Some(p) => format!("{:.*}", p as usize, round_to(val, Some(p))),
        None => {
            let v = if val == 0.0 { 0.0 } else { val };
            format!("{v}")
        }
    }
}

fn parse_precision(args: &serde_json::Value) -> Result<Option<u32>, IpcError> {
    let Some(raw) = args.get("precision") else {
        return Ok(None);
    };
    if raw.is_null() {
        return Ok(None);
    }
    let Some(p) = raw.as_u64() else {
        return Err(arg_err("precision 必须是 0..12 的非负整数"));
    };
    if p > MAX_PRECISION as u64 {
        return Err(arg_err("precision 必须在 0..12 范围内"));
    }
    Ok(Some(p as u32))
}

#[derive(Debug, Clone, PartialEq)]
enum Token {
    Number(f64),
    Ident(String),
    Plus,
    Minus,
    Star,
    Slash,
    Percent,
    Caret,
    LParen,
    RParen,
    Comma,
}

fn tokenize(input: &str) -> Result<Vec<Token>, IpcError> {
    if input.chars().count() > MAX_EXPR_CHARS {
        return Err(arg_err(format!(
            "数学表达式长度超出上限（最多 {MAX_EXPR_CHARS} 字符）"
        )));
    }
    let bytes = input.as_bytes();
    let mut i = 0usize;
    let mut tokens = Vec::new();
    while i < bytes.len() {
        let b = bytes[i];
        if b.is_ascii_whitespace() {
            i += 1;
            continue;
        }
        match b {
            b'+' => {
                tokens.push(Token::Plus);
                i += 1;
            }
            b'-' => {
                tokens.push(Token::Minus);
                i += 1;
            }
            b'*' => {
                tokens.push(Token::Star);
                i += 1;
            }
            b'/' => {
                tokens.push(Token::Slash);
                i += 1;
            }
            b'%' => {
                tokens.push(Token::Percent);
                i += 1;
            }
            b'^' => {
                tokens.push(Token::Caret);
                i += 1;
            }
            b'(' => {
                tokens.push(Token::LParen);
                i += 1;
            }
            b')' => {
                tokens.push(Token::RParen);
                i += 1;
            }
            b',' => {
                tokens.push(Token::Comma);
                i += 1;
            }
            b'0'..=b'9' | b'.' => {
                let start = i;
                let mut seen_dot = b == b'.';
                i += 1;
                while i < bytes.len() {
                    let c = bytes[i];
                    if c.is_ascii_digit() {
                        i += 1;
                    } else if c == b'.' && !seen_dot {
                        seen_dot = true;
                        i += 1;
                    } else {
                        break;
                    }
                }
                // Optional scientific notation: e.g. 1.5e-3 or 2E+6
                if i < bytes.len() && (bytes[i] == b'e' || bytes[i] == b'E') {
                    let exp_start = i;
                    i += 1;
                    if i < bytes.len() && (bytes[i] == b'+' || bytes[i] == b'-') {
                        i += 1;
                    }
                    let digits_start = i;
                    while i < bytes.len() && bytes[i].is_ascii_digit() {
                        i += 1;
                    }
                    if i == digits_start {
                        return Err(arg_err(format!(
                            "非法科学计数法字面量: {}",
                            &input[start..i.min(bytes.len()).max(exp_start + 1)]
                        )));
                    }
                }
                let slice = &input[start..i];
                let num = slice
                    .parse::<f64>()
                    .map_err(|_| arg_err(format!("无法解析数字字面量: {slice}")))?;
                if !num.is_finite() {
                    return Err(compute_err(format!("数字字面量溢出: {slice}")));
                }
                tokens.push(Token::Number(num));
            }
            b'a'..=b'z' | b'A'..=b'Z' | b'_' => {
                let start = i;
                i += 1;
                while i < bytes.len()
                    && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_')
                {
                    i += 1;
                }
                tokens.push(Token::Ident(input[start..i].to_string()));
            }
            _ => {
                let ch = input[i..].chars().next().unwrap_or('?');
                return Err(arg_err(format!("表达式包含不支持的字符: '{ch}'")));
            }
        }
    }
    if tokens.is_empty() {
        return Err(arg_err("数学表达式不能为空"));
    }
    Ok(tokens)
}

struct Parser<'a> {
    tokens: &'a [Token],
    pos: usize,
    vars: &'a BTreeMap<String, f64>,
    depth: usize,
}

impl<'a> Parser<'a> {
    fn new(tokens: &'a [Token], vars: &'a BTreeMap<String, f64>) -> Self {
        Self {
            tokens,
            pos: 0,
            vars,
            depth: 0,
        }
    }

    fn peek(&self) -> Option<&Token> {
        self.tokens.get(self.pos)
    }

    fn next(&mut self) -> Option<&Token> {
        let tok = self.tokens.get(self.pos);
        if tok.is_some() {
            self.pos += 1;
        }
        tok
    }

    fn enter_depth(&mut self) -> Result<(), IpcError> {
        self.depth += 1;
        if self.depth > MAX_RECURSION_DEPTH {
            return Err(arg_err(format!(
                "表达式嵌套层级超过上限（最多 {MAX_RECURSION_DEPTH} 层）"
            )));
        }
        Ok(())
    }

    fn leave_depth(&mut self) {
        self.depth = self.depth.saturating_sub(1);
    }

    fn parse_expr(&mut self) -> Result<f64, IpcError> {
        self.enter_depth()?;
        let res = self.parse_add_sub();
        self.leave_depth();
        res
    }

    fn parse_add_sub(&mut self) -> Result<f64, IpcError> {
        let mut left = self.parse_mul_div()?;
        loop {
            match self.peek() {
                Some(Token::Plus) => {
                    self.next();
                    let right = self.parse_mul_div()?;
                    left = ensure_finite(left + right, "加法运算结果溢出")?;
                }
                Some(Token::Minus) => {
                    self.next();
                    let right = self.parse_mul_div()?;
                    left = ensure_finite(left - right, "减法运算结果溢出")?;
                }
                _ => break,
            }
        }
        Ok(left)
    }

    fn parse_mul_div(&mut self) -> Result<f64, IpcError> {
        let mut left = self.parse_unary()?;
        loop {
            match self.peek() {
                Some(Token::Star) => {
                    self.next();
                    let right = self.parse_unary()?;
                    left = ensure_finite(left * right, "乘法运算结果溢出")?;
                }
                Some(Token::Slash) => {
                    self.next();
                    let right = self.parse_unary()?;
                    if right == 0.0 {
                        return Err(compute_err("除数不能为 0"));
                    }
                    left = ensure_finite(left / right, "除法运算结果溢出")?;
                }
                Some(Token::Percent) => {
                    self.next();
                    let right = self.parse_unary()?;
                    if right == 0.0 {
                        return Err(compute_err("取模运算的除数不能为 0"));
                    }
                    left = ensure_finite(left % right, "取模运算结果溢出")?;
                }
                _ => break,
            }
        }
        Ok(left)
    }

    fn parse_unary(&mut self) -> Result<f64, IpcError> {
        self.enter_depth()?;
        let res = match self.peek() {
            Some(Token::Plus) => {
                self.next();
                self.parse_unary()
            }
            Some(Token::Minus) => {
                self.next();
                let val = self.parse_unary()?;
                ensure_finite(-val, "取反运算结果溢出")
            }
            _ => self.parse_power(),
        };
        self.leave_depth();
        res
    }

    fn parse_power(&mut self) -> Result<f64, IpcError> {
        let base = self.parse_primary()?;
        if matches!(self.peek(), Some(Token::Caret)) {
            self.next();
            let exp = self.parse_unary()?;
            let val = base.powf(exp);
            return ensure_finite(val, "幂运算结果为非有限值（NaN/Infinity）");
        }
        Ok(base)
    }

    fn parse_primary(&mut self) -> Result<f64, IpcError> {
        match self.next().cloned() {
            Some(Token::Number(n)) => Ok(n),
            Some(Token::LParen) => {
                let val = self.parse_expr()?;
                match self.next() {
                    Some(Token::RParen) => Ok(val),
                    _ => Err(arg_err("括号未闭合，缺少 ')'")),
                }
            }
            Some(Token::Ident(name)) => {
                if matches!(self.peek(), Some(Token::LParen)) {
                    self.next(); // consume '('
                    let mut fn_args = Vec::new();
                    if !matches!(self.peek(), Some(Token::RParen)) {
                        loop {
                            fn_args.push(self.parse_expr()?);
                            match self.peek() {
                                Some(Token::Comma) => {
                                    self.next();
                                }
                                Some(Token::RParen) => break,
                                _ => {
                                    return Err(arg_err(format!(
                                        "函数 {name}(...) 参数列表语法错误，缺少 ',' 或 ')'"
                                    )));
                                }
                            }
                        }
                    }
                    self.next(); // consume ')'
                    eval_function(&name, &fn_args)
                } else if let Some(v) = self.vars.get(&name) {
                    Ok(*v)
                } else {
                    match name.to_ascii_lowercase().as_str() {
                        "pi" => Ok(std::f64::consts::PI),
                        "e" => Ok(std::f64::consts::E),
                        _ => Err(arg_err(format!("未定义的变量或常量: {name}"))),
                    }
                }
            }
            Some(other) => Err(arg_err(format!("表达式语法错误，意外的符号: {other:?}"))),
            None => Err(arg_err("表达式意外结束")),
        }
    }
}

fn ensure_finite(val: f64, msg: &str) -> Result<f64, IpcError> {
    if val.is_finite() {
        Ok(if val == 0.0 { 0.0 } else { val })
    } else {
        Err(compute_err(msg))
    }
}

fn eval_function(name: &str, args: &[f64]) -> Result<f64, IpcError> {
    let lower = name.to_ascii_lowercase();
    let expect_n = |n: usize| -> Result<(), IpcError> {
        if args.len() != n {
            return Err(arg_err(format!(
                "函数 {name} 需要 {n} 个参数，实际传入 {} 个",
                args.len()
            )));
        }
        Ok(())
    };
    let val = match lower.as_str() {
        "abs" => {
            expect_n(1)?;
            args[0].abs()
        }
        "sqrt" => {
            expect_n(1)?;
            if args[0] < 0.0 {
                return Err(compute_err("sqrt 参数不能为负数"));
            }
            args[0].sqrt()
        }
        "cbrt" => {
            expect_n(1)?;
            args[0].cbrt()
        }
        "round" => match args.len() {
            1 => args[0].round(),
            2 => {
                let d = args[1];
                if !d.is_finite() || d < 0.0 || d > MAX_PRECISION as f64 || d.fract() != 0.0 {
                    return Err(arg_err("round(x, digits) 的 digits 必须是 0..12 的整数"));
                }
                round_to(args[0], Some(d as u32))
            }
            _ => return Err(arg_err("round 需要 1 或 2 个参数")),
        },
        "floor" => {
            expect_n(1)?;
            args[0].floor()
        }
        "ceil" => {
            expect_n(1)?;
            args[0].ceil()
        }
        "trunc" => {
            expect_n(1)?;
            args[0].trunc()
        }
        "ln" => {
            expect_n(1)?;
            if args[0] <= 0.0 {
                return Err(compute_err("ln 参数必须大于 0"));
            }
            args[0].ln()
        }
        "log10" => {
            expect_n(1)?;
            if args[0] <= 0.0 {
                return Err(compute_err("log10 参数必须大于 0"));
            }
            args[0].log10()
        }
        "log2" => {
            expect_n(1)?;
            if args[0] <= 0.0 {
                return Err(compute_err("log2 参数必须大于 0"));
            }
            args[0].log2()
        }
        "exp" => {
            expect_n(1)?;
            args[0].exp()
        }
        "sin" => {
            expect_n(1)?;
            args[0].sin()
        }
        "cos" => {
            expect_n(1)?;
            args[0].cos()
        }
        "tan" => {
            expect_n(1)?;
            args[0].tan()
        }
        "pow" => {
            expect_n(2)?;
            args[0].powf(args[1])
        }
        "clamp" => {
            expect_n(3)?;
            if args[1] > args[2] {
                return Err(arg_err("clamp(x, min, max) 要求 min <= max"));
            }
            args[0].clamp(args[1], args[2])
        }
        "pct_change" => {
            expect_n(2)?;
            if args[0] == 0.0 {
                return Err(compute_err("pct_change(old, new) 的基期值 old 不能为 0"));
            }
            ((args[1] - args[0]) / args[0]) * 100.0
        }
        "cagr" => {
            expect_n(3)?;
            if args[0] <= 0.0 || args[1] <= 0.0 || args[2] <= 0.0 {
                return Err(compute_err(
                    "cagr(start, end, periods) 要求 start、end 与 periods 均大于 0",
                ));
            }
            ((args[1] / args[0]).powf(1.0 / args[2]) - 1.0) * 100.0
        }
        "min" => {
            if args.is_empty() {
                return Err(arg_err("min 至少需要 1 个参数"));
            }
            args.iter().copied().fold(f64::INFINITY, f64::min)
        }
        "max" => {
            if args.is_empty() {
                return Err(arg_err("max 至少需要 1 个参数"));
            }
            args.iter().copied().fold(f64::NEG_INFINITY, f64::max)
        }
        "sum" => {
            if args.is_empty() {
                return Err(arg_err("sum 至少需要 1 个参数"));
            }
            args.iter().copied().sum()
        }
        "avg" | "mean" => {
            if args.is_empty() {
                return Err(arg_err("avg/mean 至少需要 1 个参数"));
            }
            args.iter().copied().sum::<f64>() / (args.len() as f64)
        }
        _ => return Err(arg_err(format!("不支持的数学函数: {name}"))),
    };
    ensure_finite(val, &format!("函数 {name} 计算结果为非有限值"))
}

pub(crate) fn evaluate_math_expression(
    expr: &str,
    vars: &BTreeMap<String, f64>,
) -> Result<f64, IpcError> {
    let tokens = tokenize(expr)?;
    let mut parser = Parser::new(&tokens, vars);
    let val = parser.parse_expr()?;
    if parser.pos < tokens.len() {
        return Err(arg_err(format!(
            "表达式存在多余未解析的符号: {:?}",
            tokens[parser.pos]
        )));
    }
    ensure_finite(val, "表达式计算结果为非有限值")
}

/// 校验 `compute_math` 参数（供 `tool_registry` 静态入口复核）。
pub(crate) fn validate_compute_math_args(params: &serde_json::Value) -> Result<(), String> {
    let has_single = params
        .get("expression")
        .and_then(|v| v.as_str())
        .is_some_and(|s| !s.trim().is_empty());
    let has_batch = params
        .get("expressions")
        .and_then(|v| v.as_array())
        .is_some_and(|arr| !arr.is_empty());
    if !has_single && !has_batch {
        return Err("compute_math 必须提供非空 expression 或 expressions 数组".to_string());
    }
    if let Some(expr) = params.get("expression").and_then(|v| v.as_str()) {
        if expr.chars().count() > MAX_EXPR_CHARS {
            return Err(format!("compute_math.expression 超过 {MAX_EXPR_CHARS} 字符上限"));
        }
    }
    if let Some(arr) = params.get("expressions").and_then(|v| v.as_array()) {
        if arr.len() > MAX_BATCH_EXPRS {
            return Err(format!(
                "compute_math.expressions 单次最多 {MAX_BATCH_EXPRS} 条"
            ));
        }
        for item in arr {
            let Some(s) = item.as_str() else {
                return Err("compute_math.expressions 元素必须是非空字符串".to_string());
            };
            if s.trim().is_empty() || s.chars().count() > MAX_EXPR_CHARS {
                return Err("compute_math.expressions 包含空字符串或超长表达式".to_string());
            }
        }
    }
    Ok(())
}

/**
 * @GOV
 * codes:    BR-AG-STATE-002-DATA-AG-AG-TOOL-112
 * type:     DATA
 * chain:    AG-TOOL
 * rules:    BR-AG-STATE-002
 * term_ref: TERM-AG-002
 * boundary: in=ValidatedMathExpressionsAndNamedVariables | out=DeterministicNumericEvaluationJson | does_not=executeShellOrMutateWorkspaceState | consumer=BR-AG-STATE-002
 */
/// 执行 `compute_math`（只读、零副作用、确定性求值）。
pub(super) fn exec_compute_math(args: &serde_json::Value) -> Result<String, IpcError> {
    let precision = parse_precision(args)?;
    let mut vars = BTreeMap::new();
    if let Some(raw_vars) = args.get("variables") {
        let Some(obj) = raw_vars.as_object() else {
            return Err(arg_err("variables 必须是键值均为有限数值的对象"));
        };
        for (k, v) in obj {
            let Some(num) = v.as_f64().filter(|n| n.is_finite()) else {
                return Err(arg_err(format!("变量 {k} 的值必须是有限数字")));
            };
            vars.insert(k.clone(), num);
        }
    }

    if let Some(expr) = args.get("expression").and_then(|v| v.as_str()) {
        let raw_val = evaluate_math_expression(expr, &vars)?;
        let rounded = round_to(raw_val, precision);
        let payload = serde_json::json!({
            "source": "compute_math",
            "expression": expr,
            "value": rounded,
            "raw_value": raw_val,
            "formatted": format_number(raw_val, precision),
            "precision": precision,
        });
        return Ok(payload.to_string());
    }

    if let Some(arr) = args.get("expressions").and_then(|v| v.as_array()) {
        if arr.is_empty() || arr.len() > MAX_BATCH_EXPRS {
            return Err(arg_err(format!(
                "expressions 必须包含 1..{MAX_BATCH_EXPRS} 条表达式"
            )));
        }
        let mut results = Vec::with_capacity(arr.len());
        for item in arr {
            let expr = item
                .as_str()
                .ok_or_else(|| arg_err("expressions 元素必须是字符串"))?;
            let raw_val = evaluate_math_expression(expr, &vars)?;
            let rounded = round_to(raw_val, precision);
            results.push(serde_json::json!({
                "expression": expr,
                "value": rounded,
                "raw_value": raw_val,
                "formatted": format_number(raw_val, precision),
            }));
        }
        let payload = serde_json::json!({
            "source": "compute_math",
            "count": results.len(),
            "precision": precision,
            "results": results,
        });
        return Ok(payload.to_string());
    }

    Err(arg_err("compute_math 缺少 expression 或 expressions 参数"))
}

// ---------------------------------------------------------------------------
// compute_stats
// ---------------------------------------------------------------------------

fn percentile_inc(sorted: &[f64], p: f64) -> f64 {
    debug_assert!(!sorted.is_empty());
    if sorted.len() == 1 {
        return sorted[0];
    }
    let rank = p * ((sorted.len() - 1) as f64);
    let lower = rank.floor() as usize;
    let upper = rank.ceil() as usize;
    if lower == upper {
        sorted[lower]
    } else {
        let weight = rank - (lower as f64);
        sorted[lower] + (sorted[upper] - sorted[lower]) * weight
    }
}

fn summarize_series(
    values: &[f64],
    skipped_non_numeric_count: usize,
    precision: Option<u32>,
    include_growth_rates: bool,
) -> Result<serde_json::Value, IpcError> {
    if values.is_empty() {
        return Err(compute_err("统计样本为空（未提取到任何有效有限数值）"));
    }
    let count = values.len();
    let sum: f64 = values.iter().copied().sum();
    ensure_finite(sum, "求和结果溢出")?;
    let mean = sum / (count as f64);
    let mut sorted = values.to_vec();
    sorted.sort_by(|a, b| a.total_cmp(b));
    let min = sorted[0];
    let max = sorted[count - 1];
    let range = max - min;
    let median = percentile_inc(&sorted, 0.5);
    let p25 = percentile_inc(&sorted, 0.25);
    let p75 = percentile_inc(&sorted, 0.75);
    let p90 = percentile_inc(&sorted, 0.90);
    let p95 = percentile_inc(&sorted, 0.95);

    let sum_sq_diff: f64 = values.iter().map(|v| (v - mean).powi(2)).sum();
    let variance_pop = sum_sq_diff / (count as f64);
    let stddev_pop = variance_pop.sqrt();
    let (variance_sample, stddev_sample) = if count >= 2 {
        let vs = sum_sq_diff / ((count - 1) as f64);
        (Some(round_to(vs, precision)), Some(round_to(vs.sqrt(), precision)))
    } else {
        (None, None)
    };

    let mut out = serde_json::json!({
        "count": count,
        "skipped_non_numeric_count": skipped_non_numeric_count,
        "sum": round_to(sum, precision),
        "mean": round_to(mean, precision),
        "median": round_to(median, precision),
        "min": round_to(min, precision),
        "max": round_to(max, precision),
        "range": round_to(range, precision),
        "variance_pop": round_to(variance_pop, precision),
        "stddev_pop": round_to(stddev_pop, precision),
        "variance_sample": variance_sample,
        "stddev_sample": stddev_sample,
        "p25": round_to(p25, precision),
        "p75": round_to(p75, precision),
        "p90": round_to(p90, precision),
        "p95": round_to(p95, precision),
    });

    if include_growth_rates {
        let rates: Vec<serde_json::Value> = values
            .windows(2)
            .map(|pair| {
                if pair[0] == 0.0 {
                    serde_json::Value::Null
                } else {
                    let pct = ((pair[1] - pair[0]) / pair[0]) * 100.0;
                    serde_json::json!(round_to(pct, precision))
                }
            })
            .collect();
        out["growth_rates_pct"] = serde_json::Value::Array(rates);
    }

    Ok(out)
}

fn parse_cell_number(raw: &str) -> Option<f64> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let normalized = trimmed.replace(',', "");
    normalized.parse::<f64>().ok().filter(|n| n.is_finite())
}

fn extract_numbers_from_json_array(
    arr: &[serde_json::Value],
) -> Result<(Vec<f64>, usize), IpcError> {
    if arr.len() > MAX_STAT_VALUES {
        return Err(arg_err(format!(
            "单次统计样本量超过上限（最多 {MAX_STAT_VALUES} 项）"
        )));
    }
    let mut vals = Vec::with_capacity(arr.len());
    let mut skipped = 0usize;
    for item in arr {
        if let Some(n) = item.as_f64().filter(|n| n.is_finite()) {
            vals.push(n);
        } else if let Some(s) = item.as_str() {
            if let Some(n) = parse_cell_number(s) {
                vals.push(n);
            } else {
                skipped += 1;
            }
        } else {
            skipped += 1;
        }
    }
    Ok((vals, skipped))
}

/// 校验 `compute_stats` 参数（供 `tool_registry` 静态入口复核）。
pub(crate) fn validate_compute_stats_args(params: &serde_json::Value) -> Result<(), String> {
    let has_values = params
        .get("values")
        .and_then(|v| v.as_array())
        .is_some_and(|a| !a.is_empty());
    let has_series = params
        .get("series")
        .and_then(|v| v.as_object())
        .is_some_and(|m| !m.is_empty());
    let has_path = params
        .get("path")
        .and_then(|v| v.as_str())
        .is_some_and(|s| !s.trim().is_empty());
    if !has_values && !has_series && !has_path {
        return Err("compute_stats 必须提供 values、series 或电子表格 path+sheet 之一".to_string());
    }
    if has_path
        && params
            .get("sheet")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .unwrap_or("")
            .is_empty()
    {
        return Err("compute_stats 指定 path 时必须同时提供 sheet 参数".to_string());
    }
    Ok(())
}

/**
 * @GOV
 * codes:    BR-AG-DATA-014-QUERY-AG-AG-TOOL-113
 * type:     QUERY
 * chain:    AG-TOOL
 * rules:    BR-AG-DATA-014
 * term_ref: TERM-AG-002
 * boundary: in=NumericSeriesOrWorkspaceSpreadsheetRangeAndAgentReadContext | out=DeterministicDescriptiveStatisticsJson | effect=fs | does_not=modifySpreadsheetOrReadOutsideWorkspace | consumer=BR-AG-DATA-014
 */
/// 执行 `compute_stats`（支持直接数值数组、多序列或工作区 `.xlsx/.xls` 表格列/区域直算）。
pub(super) fn exec_compute_stats(
    ctx: &AgentReadContext,
    args: &serde_json::Value,
) -> Result<String, IpcError> {
    let precision = parse_precision(args)?;
    let include_growth_rates = args
        .get("include_growth_rates")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);

    if let Some(arr) = args.get("values").and_then(|v| v.as_array()) {
        let (vals, skipped) = extract_numbers_from_json_array(arr)?;
        let stats = summarize_series(&vals, skipped, precision, include_growth_rates)?;
        return Ok(serde_json::json!({
            "source": "compute_stats",
            "mode": "values",
            "precision": precision,
            "stats": stats,
        })
        .to_string());
    }

    if let Some(series_obj) = args.get("series").and_then(|v| v.as_object()) {
        if series_obj.is_empty() || series_obj.len() > MAX_STAT_SERIES {
            return Err(arg_err(format!(
                "series 必须包含 1..{MAX_STAT_SERIES} 个命名序列"
            )));
        }
        let mut results = serde_json::Map::new();
        for (name, raw_arr) in series_obj {
            let Some(arr) = raw_arr.as_array() else {
                return Err(arg_err(format!("series.{name} 必须是数值数组")));
            };
            let (vals, skipped) = extract_numbers_from_json_array(arr)?;
            let stats = summarize_series(&vals, skipped, precision, include_growth_rates)?;
            results.insert(name.clone(), stats);
        }
        return Ok(serde_json::json!({
            "source": "compute_stats",
            "mode": "series",
            "precision": precision,
            "series": results,
        })
        .to_string());
    }

    if let Some(raw_path) = args.get("path").and_then(|v| v.as_str()) {
        let abs = crate::workspace::resolve_in_workspace(ctx.root(), raw_path.trim())?;
        let rel = abs
            .strip_prefix(ctx.root())
            .map(|p| p.to_string_lossy().replace('\\', "/"))
            .map_err(|_| {
                IpcError::new("WS_PATH_OUT_OF_BOUNDS", "路径越出工作区边界", false, false)
            })?;
        let ext = rel
            .rsplit_once('.')
            .map(|(_, e)| e.to_ascii_lowercase())
            .unwrap_or_default();
        if !matches!(ext.as_str(), "xlsx" | "xls") {
            return Err(IpcError::new(
                "AG_SPREADSHEET_UNSUPPORTED_EXT",
                "compute_stats 文件直算仅支持 .xlsx / .xls 电子表格",
                false,
                false,
            ));
        }
        let sheet_name = args
            .get("sheet")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| arg_err("compute_stats 指定 path 时必须提供 sheet"))?;

        let (sheets, wb_truncated) = crate::doc::table_preview::xlsx_to_sheets(&abs)?;
        let sheet = sheets
            .iter()
            .find(|s| s.name == sheet_name)
            .ok_or_else(|| {
                IpcError::new(
                    "AG_SPREADSHEET_SHEET_NOT_FOUND",
                    &format!("工作表不存在: {sheet_name}"),
                    false,
                    false,
                )
            })?;

        let total_rows = sheet.rows.len();
        let total_cols = sheet.rows.iter().map(Vec::len).max().unwrap_or(0);
        let has_header = args
            .get("has_header")
            .and_then(|v| v.as_bool())
            .unwrap_or(true);

        // Optional single column selector: 1-based integer or header string
        let resolved_col_idx: Option<usize> = if let Some(col_val) = args.get("column") {
            if let Some(idx) = col_val.as_u64() {
                if idx == 0 || idx as usize > total_cols {
                    return Err(arg_err(format!(
                        "column 列序号 {idx} 超出范围（1..={total_cols}）"
                    )));
                }
                Some((idx - 1) as usize)
            } else if let Some(header_name) = col_val.as_str().map(str::trim) {
                let first_row = sheet.rows.first().ok_or_else(|| {
                    compute_err("工作表为空，无法按表头定位列")
                })?;
                let found = first_row
                    .iter()
                    .position(|cell| cell.trim() == header_name)
                    .ok_or_else(|| {
                        arg_err(format!("未在首行表头找到列名: {header_name}"))
                    })?;
                Some(found)
            } else {
                return Err(arg_err("column 必须是 1-based 列号或首行表头名称"));
            }
        } else {
            None
        };

        let default_start_row = if has_header && total_rows > 1 { 2 } else { 1 };
        let start_row = args
            .get("start_row")
            .and_then(|v| v.as_u64())
            .map(|n| n.max(1) as usize)
            .unwrap_or(default_start_row);
        let end_row = args
            .get("end_row")
            .and_then(|v| v.as_u64())
            .map(|n| n as usize)
            .unwrap_or(total_rows)
            .min(total_rows);
        let (start_col, end_col) = if let Some(c) = resolved_col_idx {
            (c + 1, c + 1)
        } else {
            let sc = args
                .get("start_col")
                .and_then(|v| v.as_u64())
                .map(|n| n.max(1) as usize)
                .unwrap_or(1);
            let ec = args
                .get("end_col")
                .and_then(|v| v.as_u64())
                .map(|n| n as usize)
                .unwrap_or(total_cols)
                .min(total_cols);
            (sc, ec)
        };

        let r0 = start_row.saturating_sub(1).min(total_rows);
        let r1 = end_row.min(total_rows);
        let c0 = start_col.saturating_sub(1).min(total_cols);
        let c1 = end_col.min(total_cols);

        let mut vals = Vec::new();
        let mut skipped = 0usize;
        for row in &sheet.rows[r0..r1] {
            for col in c0..c1 {
                if vals.len() + skipped >= MAX_STAT_VALUES {
                    return Err(arg_err(format!(
                        "电子表格提取单元格数超过上限（最多 {MAX_STAT_VALUES} 项）"
                    )));
                }
                let cell = row.get(col).map(String::as_str).unwrap_or("");
                if cell.trim().is_empty() {
                    continue;
                }
                if let Some(n) = parse_cell_number(cell) {
                    vals.push(n);
                } else {
                    skipped += 1;
                }
            }
        }

        let stats = summarize_series(&vals, skipped, precision, include_growth_rates)?;
        return Ok(serde_json::json!({
            "source": "compute_stats",
            "mode": "spreadsheet",
            "rel_path": rel,
            "sheet": sheet.name,
            "workbook_truncated": wb_truncated,
            "range": {
                "start_row": r0 + 1,
                "end_row": r1,
                "start_col": c0 + 1,
                "end_col": c1,
            },
            "precision": precision,
            "stats": stats,
        })
        .to_string());
    }

    Err(arg_err(
        "compute_stats 必须提供 values、series 或电子表格 path+sheet 之一",
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::write::FileOptions;

    fn make_temp_dir(label: &str) -> std::path::PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "binder_compute_{label}_{}_{}",
            std::process::id(),
            nanos
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn compute_math_handles_precedence_variables_and_business_functions() {
        let out = exec_compute_math(&serde_json::json!({
            "expression": "round(cagr(rev_2022, rev_2025, 3), 2)",
            "variables": { "rev_2022": 100.0, "rev_2025": 133.1 },
            "precision": 2
        }))
        .expect("cagr eval");
        let parsed: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(parsed["value"], 10.0);
        assert_eq!(parsed["formatted"], "10.00");

        // Right-associative power & unary precedence
        let vars = BTreeMap::new();
        assert_eq!(evaluate_math_expression("2^3^2", &vars).unwrap(), 512.0);
        assert_eq!(evaluate_math_expression("-2^2", &vars).unwrap(), -4.0);
        assert_eq!(evaluate_math_expression("(-2)^2", &vars).unwrap(), 4.0);
        assert_eq!(
            evaluate_math_expression("pct_change(80, 100)", &vars).unwrap(),
            25.0
        );
        assert_eq!(
            evaluate_math_expression("sum(10, 20, 30) / avg(2, 4)", &vars).unwrap(),
            20.0
        );

        // Division by zero & undefined variable fail closed
        assert!(evaluate_math_expression("10 / (5 - 5)", &vars).is_err());
        assert!(evaluate_math_expression("unknown_var + 1", &vars).is_err());
    }

    #[test]
    fn compute_math_batch_expressions_succeed() {
        let out = exec_compute_math(&serde_json::json!({
            "expressions": ["1250 * 0.13", "pct_change(120, 150)"],
            "precision": 2
        }))
        .expect("batch eval");
        let parsed: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(parsed["count"], 2);
        assert_eq!(parsed["results"][0]["value"], 162.5);
        assert_eq!(parsed["results"][1]["value"], 25.0);
    }

    #[test]
    fn compute_stats_direct_values_and_growth_rates() {
        let dir = make_temp_dir("stats_values");
        let ctx = AgentReadContext::new(&dir, Vec::new()).unwrap();
        let out = exec_compute_stats(
            &ctx,
            &serde_json::json!({
                "values": [100, 120, 150, "N/A", "1,80"],
                "precision": 2,
                "include_growth_rates": true
            }),
        )
        .expect("stats");
        let _ = std::fs::remove_dir_all(&dir);
        let parsed: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(parsed["stats"]["count"], 4);
        assert_eq!(parsed["stats"]["skipped_non_numeric_count"], 1);
        assert_eq!(parsed["stats"]["sum"], 550.0);
        assert_eq!(parsed["stats"]["mean"], 137.5);
        assert_eq!(parsed["stats"]["median"], 135.0);
        assert_eq!(parsed["stats"]["min"], 100.0);
        assert_eq!(parsed["stats"]["max"], 180.0);
        assert_eq!(
            parsed["stats"]["growth_rates_pct"],
            serde_json::json!([20.0, 25.0, 20.0])
        );
    }

    fn write_minimal_xlsx(path: &std::path::Path) {
        let file = std::fs::File::create(path).unwrap();
        let mut zip = zip::ZipWriter::new(file);
        let opts = FileOptions::default();

        zip.start_file("[Content_Types].xml", opts).unwrap();
        zip.write_all(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>"#
                .as_bytes(),
        )
        .unwrap();

        zip.start_file("_rels/.rels", opts).unwrap();
        zip.write_all(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>"#
                .as_bytes(),
        )
        .unwrap();

        zip.start_file("xl/workbook.xml", opts).unwrap();
        zip.write_all(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="Sales" sheetId="1" r:id="rId1"/></sheets>
</workbook>"#
                .as_bytes(),
        )
        .unwrap();

        zip.start_file("xl/_rels/workbook.xml.rels", opts).unwrap();
        zip.write_all(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>"#
                .as_bytes(),
        )
        .unwrap();

        zip.start_file("xl/worksheets/sheet1.xml", opts).unwrap();
        zip.write_all(
            r#"<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1"><c r="A1" t="inlineStr"><is><t>Quarter</t></is></c><c r="B1" t="inlineStr"><is><t>Revenue</t></is></c></row>
    <row r="2"><c r="A2" t="inlineStr"><is><t>Q1</t></is></c><c r="B2"><v>100</v></c></row>
    <row r="3"><c r="A3" t="inlineStr"><is><t>Q2</t></is></c><c r="B3"><v>150</v></c></row>
    <row r="4"><c r="A4" t="inlineStr"><is><t>Q3</t></is></c><c r="B4"><v>200</v></c></row>
  </sheetData>
</worksheet>"#
                .as_bytes(),
        )
        .unwrap();
        zip.finish().unwrap();
    }

    #[test]
    fn compute_stats_reads_xlsx_column_by_header() {
        let dir = make_temp_dir("stats_xlsx");
        let xlsx_path = dir.join("report.xlsx");
        write_minimal_xlsx(&xlsx_path);
        let ctx = AgentReadContext::new(&dir, Vec::new()).unwrap();

        let out = exec_compute_stats(
            &ctx,
            &serde_json::json!({
                "path": "report.xlsx",
                "sheet": "Sales",
                "column": "Revenue",
                "precision": 2
            }),
        )
        .expect("xlsx stats");
        let _ = std::fs::remove_dir_all(&dir);
        let parsed: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(parsed["mode"], "spreadsheet");
        assert_eq!(parsed["stats"]["count"], 3);
        assert_eq!(parsed["stats"]["sum"], 450.0);
        assert_eq!(parsed["stats"]["mean"], 150.0);
        assert_eq!(parsed["stats"]["median"], 150.0);
    }
}
