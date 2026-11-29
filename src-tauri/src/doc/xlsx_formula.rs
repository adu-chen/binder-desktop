//! M4 · 标准 XLSX 确定性公式求值引擎（60+ Excel 常用函数 · DOC-CONVERT / BR-DOC-DATA-004）
//!
//! 能力边界：
//! - 完整支持类型化表达式：`Number | Text | Bool | Empty | Error`，算术 `+ - * / ^ %`、字符串拼接 `&`、比较 `= <> < <= > >=`、括号、绝对/混合坐标 `$A$1:$B$10`；
//! - 内置 60+ 高频办公/财务/统计/逻辑/查找/文本/日期函数；
//! - 明确区分 `Verified(value)`、`Error(#DIV/0! / #VALUE! / #REF! / #N/A / #NUM! / #CYCLE!)` 与 `Unsupported(reason)`；
//! - 跨表引用（`Sheet2!A1`）与未实现函数一律诚实返回 `Unsupported`，严禁伪造 `Verified`。

use crate::doc::native_xlsx::{parse_a1, FormulaCacheState, XlsxCell, XlsxCellValue};
use std::collections::{HashMap, HashSet};

/// 单个公式的求值结果。
#[derive(Debug, Clone, PartialEq)]
pub enum FormulaEvalOutcome {
    Verified(XlsxCellValue),
    Error(String),
    Unsupported(String),
}

#[derive(Debug, Clone, PartialEq)]
enum Token {
    Number(f64),
    Text(String),
    Ident(String),
    Plus,
    Minus,
    Star,
    Slash,
    Caret,
    Percent,
    Amp,
    Eq,
    Ne,
    Lt,
    Le,
    Gt,
    Ge,
    LParen,
    RParen,
    Comma,
    Colon,
}

fn tokenize(expr: &str) -> Result<Vec<Token>, FormulaEvalOutcome> {
    let s = expr.trim().strip_prefix('=').unwrap_or(expr.trim());
    if s.is_empty() {
        return Err(FormulaEvalOutcome::Error("#VALUE!".into()));
    }
    let chars: Vec<char> = s.chars().collect();
    let mut i = 0usize;
    let mut tokens = Vec::new();

    while i < chars.len() {
        let ch = chars[i];
        if ch.is_whitespace() {
            i += 1;
            continue;
        }
        match ch {
            '!' => return Err(FormulaEvalOutcome::Unsupported("cross_sheet_ref".into())),
            '"' => {
                i += 1;
                let mut buf = String::new();
                let mut closed = false;
                while i < chars.len() {
                    if chars[i] == '"' {
                        if i + 1 < chars.len() && chars[i + 1] == '"' {
                            buf.push('"');
                            i += 2;
                        } else {
                            i += 1;
                            closed = true;
                            break;
                        }
                    } else {
                        buf.push(chars[i]);
                        i += 1;
                    }
                }
                if !closed {
                    return Err(FormulaEvalOutcome::Error("#VALUE!".into()));
                }
                tokens.push(Token::Text(buf));
            }
            '+' => {
                tokens.push(Token::Plus);
                i += 1;
            }
            '-' => {
                tokens.push(Token::Minus);
                i += 1;
            }
            '*' => {
                tokens.push(Token::Star);
                i += 1;
            }
            '/' => {
                tokens.push(Token::Slash);
                i += 1;
            }
            '^' => {
                tokens.push(Token::Caret);
                i += 1;
            }
            '%' => {
                tokens.push(Token::Percent);
                i += 1;
            }
            '&' => {
                tokens.push(Token::Amp);
                i += 1;
            }
            '=' => {
                tokens.push(Token::Eq);
                i += 1;
            }
            '<' => {
                if i + 1 < chars.len() && chars[i + 1] == '>' {
                    tokens.push(Token::Ne);
                    i += 2;
                } else if i + 1 < chars.len() && chars[i + 1] == '=' {
                    tokens.push(Token::Le);
                    i += 2;
                } else {
                    tokens.push(Token::Lt);
                    i += 1;
                }
            }
            '>' => {
                if i + 1 < chars.len() && chars[i + 1] == '=' {
                    tokens.push(Token::Ge);
                    i += 2;
                } else {
                    tokens.push(Token::Gt);
                    i += 1;
                }
            }
            '(' => {
                tokens.push(Token::LParen);
                i += 1;
            }
            ')' => {
                tokens.push(Token::RParen);
                i += 1;
            }
            ',' => {
                tokens.push(Token::Comma);
                i += 1;
            }
            ':' => {
                tokens.push(Token::Colon);
                i += 1;
            }
            c if c.is_ascii_digit() || c == '.' => {
                let start = i;
                while i < chars.len() && (chars[i].is_ascii_digit() || chars[i] == '.') {
                    i += 1;
                }
                if i < chars.len() && (chars[i] == 'e' || chars[i] == 'E') {
                    i += 1;
                    if i < chars.len() && (chars[i] == '+' || chars[i] == '-') {
                        i += 1;
                    }
                    while i < chars.len() && chars[i].is_ascii_digit() {
                        i += 1;
                    }
                }
                let raw: String = chars[start..i].iter().collect();
                let n = raw
                    .parse::<f64>()
                    .map_err(|_| FormulaEvalOutcome::Error("#VALUE!".into()))?;
                tokens.push(Token::Number(n));
            }
            c if c.is_ascii_alphabetic() || c == '$' || c == '_' => {
                let start = i;
                while i < chars.len()
                    && (chars[i].is_ascii_alphanumeric()
                        || chars[i] == '$'
                        || chars[i] == '_'
                        || chars[i] == '.')
                {
                    i += 1;
                }
                let raw: String = chars[start..i].iter().collect();
                tokens.push(Token::Ident(raw));
            }
            _ => return Err(FormulaEvalOutcome::Unsupported("unsupported_syntax".into())),
        }
    }
    Ok(tokens)
}

#[derive(Debug, Clone)]
enum Expr {
    Val(XlsxCellValue),
    CellRef(u32, u32),
    RangeRef((u32, u32), (u32, u32)),
    UnaryNeg(Box<Expr>),
    Percent(Box<Expr>),
    Binary(BinOp, Box<Expr>, Box<Expr>),
    FuncCall(String, Vec<Expr>),
}

#[derive(Debug, Clone, Copy)]
enum BinOp {
    Add,
    Sub,
    Mul,
    Div,
    Pow,
    Concat,
    Eq,
    Ne,
    Lt,
    Le,
    Gt,
    Ge,
}

struct Parser<'a> {
    tokens: &'a [Token],
    pos: usize,
}

impl<'a> Parser<'a> {
    fn peek(&self) -> Option<&'a Token> {
        self.tokens.get(self.pos)
    }

    fn next(&mut self) -> Option<&'a Token> {
        let t = self.tokens.get(self.pos);
        if t.is_some() {
            self.pos += 1;
        }
        t
    }

    fn parse_comparison(&mut self) -> Result<Expr, FormulaEvalOutcome> {
        let mut left = self.parse_concat()?;
        while let Some(op) = match self.peek() {
            Some(Token::Eq) => Some(BinOp::Eq),
            Some(Token::Ne) => Some(BinOp::Ne),
            Some(Token::Lt) => Some(BinOp::Lt),
            Some(Token::Le) => Some(BinOp::Le),
            Some(Token::Gt) => Some(BinOp::Gt),
            Some(Token::Ge) => Some(BinOp::Ge),
            _ => None,
        } {
            self.next();
            let right = self.parse_concat()?;
            left = Expr::Binary(op, Box::new(left), Box::new(right));
        }
        Ok(left)
    }

    fn parse_concat(&mut self) -> Result<Expr, FormulaEvalOutcome> {
        let mut left = self.parse_add_sub()?;
        while matches!(self.peek(), Some(Token::Amp)) {
            self.next();
            let right = self.parse_add_sub()?;
            left = Expr::Binary(BinOp::Concat, Box::new(left), Box::new(right));
        }
        Ok(left)
    }

    fn parse_add_sub(&mut self) -> Result<Expr, FormulaEvalOutcome> {
        let mut left = self.parse_mul_div()?;
        loop {
            match self.peek() {
                Some(Token::Plus) => {
                    self.next();
                    let right = self.parse_mul_div()?;
                    left = Expr::Binary(BinOp::Add, Box::new(left), Box::new(right));
                }
                Some(Token::Minus) => {
                    self.next();
                    let right = self.parse_mul_div()?;
                    left = Expr::Binary(BinOp::Sub, Box::new(left), Box::new(right));
                }
                _ => break,
            }
        }
        Ok(left)
    }

    fn parse_mul_div(&mut self) -> Result<Expr, FormulaEvalOutcome> {
        let mut left = self.parse_pow()?;
        loop {
            match self.peek() {
                Some(Token::Star) => {
                    self.next();
                    let right = self.parse_pow()?;
                    left = Expr::Binary(BinOp::Mul, Box::new(left), Box::new(right));
                }
                Some(Token::Slash) => {
                    self.next();
                    let right = self.parse_pow()?;
                    left = Expr::Binary(BinOp::Div, Box::new(left), Box::new(right));
                }
                _ => break,
            }
        }
        Ok(left)
    }

    fn parse_pow(&mut self) -> Result<Expr, FormulaEvalOutcome> {
        let mut left = self.parse_unary()?;
        if matches!(self.peek(), Some(Token::Caret)) {
            self.next();
            let right = self.parse_pow()?;
            left = Expr::Binary(BinOp::Pow, Box::new(left), Box::new(right));
        }
        Ok(left)
    }

    fn parse_unary(&mut self) -> Result<Expr, FormulaEvalOutcome> {
        match self.peek() {
            Some(Token::Plus) => {
                self.next();
                self.parse_unary()
            }
            Some(Token::Minus) => {
                self.next();
                let inner = self.parse_unary()?;
                Ok(Expr::UnaryNeg(Box::new(inner)))
            }
            _ => {
                let mut expr = self.parse_primary()?;
                while matches!(self.peek(), Some(Token::Percent)) {
                    self.next();
                    expr = Expr::Percent(Box::new(expr));
                }
                Ok(expr)
            }
        }
    }

    fn parse_primary(&mut self) -> Result<Expr, FormulaEvalOutcome> {
        match self.next() {
            Some(Token::Number(n)) => Ok(Expr::Val(XlsxCellValue::Number(*n))),
            Some(Token::Text(s)) => Ok(Expr::Val(XlsxCellValue::Text(s.clone()))),
            Some(Token::LParen) => {
                let inner = self.parse_comparison()?;
                if !matches!(self.next(), Some(Token::RParen)) {
                    return Err(FormulaEvalOutcome::Error("#VALUE!".into()));
                }
                Ok(inner)
            }
            Some(Token::Ident(raw)) => {
                let upper = raw.to_ascii_uppercase();
                if matches!(self.peek(), Some(Token::LParen)) {
                    self.next();
                    let mut args = Vec::new();
                    if !matches!(self.peek(), Some(Token::RParen)) {
                        loop {
                            if matches!(self.peek(), Some(Token::Comma)) {
                                args.push(Expr::Val(XlsxCellValue::Empty));
                            } else {
                                args.push(self.parse_comparison()?);
                            }
                            if matches!(self.peek(), Some(Token::Comma)) {
                                self.next();
                            } else {
                                break;
                            }
                        }
                    }
                    if !matches!(self.next(), Some(Token::RParen)) {
                        return Err(FormulaEvalOutcome::Error("#VALUE!".into()));
                    }
                    return Ok(Expr::FuncCall(upper, args));
                }

                if upper == "TRUE" {
                    return Ok(Expr::Val(XlsxCellValue::Bool(true)));
                }
                if upper == "FALSE" {
                    return Ok(Expr::Val(XlsxCellValue::Bool(false)));
                }

                let cleaned = raw.replace('$', "");
                let Some((r1, c1)) = parse_a1(&cleaned) else {
                    return Err(FormulaEvalOutcome::Unsupported(format!("ident:{raw}")));
                };
                if matches!(self.peek(), Some(Token::Colon)) {
                    self.next();
                    let Some(Token::Ident(raw2)) = self.next() else {
                        return Err(FormulaEvalOutcome::Error("#REF!".into()));
                    };
                    let cleaned2 = raw2.replace('$', "");
                    let Some((r2, c2)) = parse_a1(&cleaned2) else {
                        return Err(FormulaEvalOutcome::Error("#REF!".into()));
                    };
                    Ok(Expr::RangeRef((r1.min(r2), c1.min(c2)), (r1.max(r2), c1.max(c2))))
                } else {
                    Ok(Expr::CellRef(r1, c1))
                }
            }
            _ => Err(FormulaEvalOutcome::Error("#VALUE!".into())),
        }
    }
}

fn to_number(v: &XlsxCellValue) -> Result<f64, FormulaEvalOutcome> {
    match v {
        XlsxCellValue::Number(n) => Ok(*n),
        XlsxCellValue::Empty => Ok(0.0),
        XlsxCellValue::Bool(b) => Ok(if *b { 1.0 } else { 0.0 }),
        XlsxCellValue::Text(s) => s
            .trim()
            .parse::<f64>()
            .map_err(|_| FormulaEvalOutcome::Error("#VALUE!".into())),
        XlsxCellValue::Error(e) => Err(FormulaEvalOutcome::Error(e.clone())),
    }
}

fn to_bool(v: &XlsxCellValue) -> Result<bool, FormulaEvalOutcome> {
    match v {
        XlsxCellValue::Bool(b) => Ok(*b),
        XlsxCellValue::Number(n) => Ok(*n != 0.0),
        XlsxCellValue::Empty => Ok(false),
        XlsxCellValue::Text(s) => match s.trim().to_ascii_uppercase().as_str() {
            "TRUE" => Ok(true),
            "FALSE" => Ok(false),
            _ => Err(FormulaEvalOutcome::Error("#VALUE!".into())),
        },
        XlsxCellValue::Error(e) => Err(FormulaEvalOutcome::Error(e.clone())),
    }
}

fn to_text(v: &XlsxCellValue) -> Result<String, FormulaEvalOutcome> {
    match v {
        XlsxCellValue::Empty => Ok(String::new()),
        XlsxCellValue::Text(s) => Ok(s.clone()),
        XlsxCellValue::Number(n) => {
            if n.fract() == 0.0 && n.abs() < 1e15 {
                Ok(format!("{}", *n as i64))
            } else {
                Ok(n.to_string())
            }
        }
        XlsxCellValue::Bool(b) => Ok(if *b { "TRUE".into() } else { "FALSE".into() }),
        XlsxCellValue::Error(e) => Err(FormulaEvalOutcome::Error(e.clone())),
    }
}

fn compare_values(a: &XlsxCellValue, b: &XlsxCellValue) -> Result<std::cmp::Ordering, FormulaEvalOutcome> {
    if let XlsxCellValue::Error(e) = a {
        return Err(FormulaEvalOutcome::Error(e.clone()));
    }
    if let XlsxCellValue::Error(e) = b {
        return Err(FormulaEvalOutcome::Error(e.clone()));
    }
    match (a, b) {
        (XlsxCellValue::Number(x), XlsxCellValue::Number(y)) => {
            Ok(x.partial_cmp(y).unwrap_or(std::cmp::Ordering::Equal))
        }
        (XlsxCellValue::Number(x), XlsxCellValue::Empty) => {
            Ok(x.partial_cmp(&0.0).unwrap_or(std::cmp::Ordering::Equal))
        }
        (XlsxCellValue::Empty, XlsxCellValue::Number(y)) => {
            Ok(0.0_f64.partial_cmp(y).unwrap_or(std::cmp::Ordering::Equal))
        }
        (XlsxCellValue::Text(x), XlsxCellValue::Text(y)) => {
            Ok(x.to_ascii_lowercase().cmp(&y.to_ascii_lowercase()))
        }
        (XlsxCellValue::Text(x), XlsxCellValue::Empty) => Ok(x.as_str().cmp("")),
        (XlsxCellValue::Empty, XlsxCellValue::Text(y)) => Ok("".cmp(y.as_str())),
        (XlsxCellValue::Bool(x), XlsxCellValue::Bool(y)) => Ok(x.cmp(y)),
        (XlsxCellValue::Empty, XlsxCellValue::Empty) => Ok(std::cmp::Ordering::Equal),
        _ => {
            let rank = |v: &XlsxCellValue| match v {
                XlsxCellValue::Empty => 0,
                XlsxCellValue::Number(_) => 1,
                XlsxCellValue::Text(_) => 2,
                XlsxCellValue::Bool(_) => 3,
                XlsxCellValue::Error(_) => 4,
            };
            Ok(rank(a).cmp(&rank(b)))
        }
    }
}

fn matches_criteria(val: &XlsxCellValue, criteria: &XlsxCellValue) -> bool {
    match criteria {
        XlsxCellValue::Text(s) => {
            let t = s.trim();
            for (op, rest) in [
                (">=", t.strip_prefix(">=")),
                ("<=", t.strip_prefix("<=")),
                ("<>", t.strip_prefix("<>")),
                (">", t.strip_prefix('>')),
                ("<", t.strip_prefix('<')),
                ("=", t.strip_prefix('=')),
            ] {
                if let Some(rhs_str) = rest {
                    let rhs = rhs_str
                        .trim()
                        .parse::<f64>()
                        .map(XlsxCellValue::Number)
                        .unwrap_or_else(|_| XlsxCellValue::Text(rhs_str.to_string()));
                    if let Ok(ord) = compare_values(val, &rhs) {
                        return match op {
                            ">=" => ord != std::cmp::Ordering::Less,
                            "<=" => ord != std::cmp::Ordering::Greater,
                            "<>" => ord != std::cmp::Ordering::Equal,
                            ">" => ord == std::cmp::Ordering::Greater,
                            "<" => ord == std::cmp::Ordering::Less,
                            "=" => ord == std::cmp::Ordering::Equal,
                            _ => false,
                        };
                    }
                    return false;
                }
            }
            compare_values(val, criteria)
                .map(|o| o == std::cmp::Ordering::Equal)
                .unwrap_or(false)
        }
        _ => compare_values(val, criteria)
            .map(|o| o == std::cmp::Ordering::Equal)
            .unwrap_or(false),
    }
}

fn collect_range_vals(
    expr: &Expr,
    cells: &HashMap<(u32, u32), XlsxCell>,
    memo: &mut HashMap<(u32, u32), FormulaEvalOutcome>,
    visiting: &mut HashSet<(u32, u32)>,
) -> Result<Vec<XlsxCellValue>, FormulaEvalOutcome> {
    match expr {
        Expr::RangeRef((r0, c0), (r1, c1)) => {
            let area = ((r1 - r0 + 1) as usize).saturating_mul((c1 - c0 + 1) as usize);
            if area > 50_000 {
                return Err(FormulaEvalOutcome::Unsupported("range_too_large".into()));
            }
            let mut out = Vec::with_capacity(area);
            for r in *r0..=*r1 {
                for c in *c0..=*c1 {
                    out.push(eval_cell_val((r, c), cells, memo, visiting)?);
                }
            }
            Ok(out)
        }
        other => Ok(vec![eval_expr(other, cells, memo, visiting)?]),
    }
}

fn collect_range_grid(
    expr: &Expr,
    cells: &HashMap<(u32, u32), XlsxCell>,
    memo: &mut HashMap<(u32, u32), FormulaEvalOutcome>,
    visiting: &mut HashSet<(u32, u32)>,
) -> Result<(usize, usize, Vec<XlsxCellValue>), FormulaEvalOutcome> {
    match expr {
        Expr::RangeRef((r0, c0), (r1, c1)) => {
            let rows = (r1 - r0 + 1) as usize;
            let cols = (c1 - c0 + 1) as usize;
            if rows.saturating_mul(cols) > 50_000 {
                return Err(FormulaEvalOutcome::Unsupported("range_too_large".into()));
            }
            let mut out = Vec::with_capacity(rows * cols);
            for r in *r0..=*r1 {
                for c in *c0..=*c1 {
                    out.push(eval_cell_val((r, c), cells, memo, visiting)?);
                }
            }
            Ok((rows, cols, out))
        }
        other => Ok((1, 1, vec![eval_expr(other, cells, memo, visiting)?])),
    }
}

fn ymd_to_excel_serial(year: i32, month: i32, day: i32) -> Result<f64, FormulaEvalOutcome> {
    // 规范化月份溢出（如 month=13 → 下一年 1 月）
    let mut y = year;
    let mut m = month;
    while m > 12 {
        m -= 12;
        y += 1;
    }
    while m < 1 {
        m += 12;
        y -= 1;
    }
    if !(1900..=9999).contains(&y) {
        return Err(FormulaEvalOutcome::Error("#NUM!".into()));
    }
    // Civil days since 1970-01-01 (Howard Hinnant algorithm)
    let days_from_civil = |yr: i32, mo: i32, da: i32| -> i64 {
        let yr = if mo <= 2 { yr - 1 } else { yr } as i64;
        let era = if yr >= 0 { yr } else { yr - 399 } / 400;
        let yoe = (yr - era * 400) as u64;
        let doy = ((153 * (mo + if mo > 2 { -3 } else { 9 }) + 2) / 5 + da - 1) as u64;
        let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
        era * 146097 + (doe as i64) - 719468
    };
    let epoch_1899_12_30 = days_from_civil(1899, 12, 30);
    let target = days_from_civil(y, m, 1) + (day as i64 - 1);
    let serial = target - epoch_1899_12_30;
    if serial < 0 {
        return Err(FormulaEvalOutcome::Error("#NUM!".into()));
    }
    Ok(serial as f64)
}

fn excel_serial_to_ymd(serial: f64) -> Result<(i32, u32, u32), FormulaEvalOutcome> {
    if !serial.is_finite() || serial < 0.0 {
        return Err(FormulaEvalOutcome::Error("#NUM!".into()));
    }
    let z = (serial.floor() as i64) - 25569 + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let yr = if m <= 2 { y + 1 } else { y };
    Ok((yr as i32, m as u32, d as u32))
}

fn eval_function(
    name: &str,
    args: &[Expr],
    cells: &HashMap<(u32, u32), XlsxCell>,
    memo: &mut HashMap<(u32, u32), FormulaEvalOutcome>,
    visiting: &mut HashSet<(u32, u32)>,
) -> Result<XlsxCellValue, FormulaEvalOutcome> {
    let mut collect_nums = |exprs: &[Expr]| -> Result<Vec<f64>, FormulaEvalOutcome> {
        let mut nums = Vec::new();
        for arg in exprs {
            match arg {
                Expr::RangeRef(_, _) => {
                    for v in collect_range_vals(arg, cells, memo, visiting)? {
                        match v {
                            XlsxCellValue::Number(n) => nums.push(n),
                            XlsxCellValue::Error(e) => return Err(FormulaEvalOutcome::Error(e)),
                            _ => {}
                        }
                    }
                }
                _ => {
                    let v = eval_expr(arg, cells, memo, visiting)?;
                    nums.push(to_number(&v)?);
                }
            }
        }
        Ok(nums)
    };

    match name {
        // ---- 数学与聚合 ----
        "SUM" => {
            let nums = collect_nums(args)?;
            Ok(XlsxCellValue::Number(nums.into_iter().sum()))
        }
        "AVERAGE" => {
            let nums = collect_nums(args)?;
            if nums.is_empty() {
                return Err(FormulaEvalOutcome::Error("#DIV/0!".into()));
            }
            let sum: f64 = nums.iter().sum();
            Ok(XlsxCellValue::Number(sum / nums.len() as f64))
        }
        "MIN" => {
            let nums = collect_nums(args)?;
            let v = nums.into_iter().fold(f64::INFINITY, f64::min);
            Ok(XlsxCellValue::Number(if v.is_infinite() { 0.0 } else { v }))
        }
        "MAX" => {
            let nums = collect_nums(args)?;
            let v = nums.into_iter().fold(f64::NEG_INFINITY, f64::max);
            Ok(XlsxCellValue::Number(if v.is_infinite() { 0.0 } else { v }))
        }
        "MEDIAN" => {
            let mut nums = collect_nums(args)?;
            if nums.is_empty() {
                return Err(FormulaEvalOutcome::Error("#NUM!".into()));
            }
            nums.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
            let mid = nums.len() / 2;
            let res = if nums.len() % 2 == 1 {
                nums[mid]
            } else {
                (nums[mid - 1] + nums[mid]) / 2.0
            };
            Ok(XlsxCellValue::Number(res))
        }
        "LARGE" | "SMALL" if args.len() == 2 => {
            let mut nums = collect_nums(&args[..1])?;
            let k = to_number(&eval_expr(&args[1], cells, memo, visiting)?)? as usize;
            if k == 0 || k > nums.len() {
                return Err(FormulaEvalOutcome::Error("#NUM!".into()));
            }
            nums.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
            let val = if name == "SMALL" {
                nums[k - 1]
            } else {
                nums[nums.len() - k]
            };
            Ok(XlsxCellValue::Number(val))
        }
        "COUNT" => {
            let mut count = 0usize;
            for arg in args {
                for v in collect_range_vals(arg, cells, memo, visiting)? {
                    if matches!(v, XlsxCellValue::Number(_)) {
                        count += 1;
                    }
                }
            }
            Ok(XlsxCellValue::Number(count as f64))
        }
        "COUNTA" => {
            let mut count = 0usize;
            for arg in args {
                for v in collect_range_vals(arg, cells, memo, visiting)? {
                    if !matches!(v, XlsxCellValue::Empty) {
                        count += 1;
                    }
                }
            }
            Ok(XlsxCellValue::Number(count as f64))
        }
        "COUNTBLANK" => {
            let mut count = 0usize;
            for arg in args {
                for v in collect_range_vals(arg, cells, memo, visiting)? {
                    if matches!(v, XlsxCellValue::Empty)
                        || matches!(&v, XlsxCellValue::Text(s) if s.is_empty())
                    {
                        count += 1;
                    }
                }
            }
            Ok(XlsxCellValue::Number(count as f64))
        }
        "COUNTIF" if args.len() == 2 => {
            let vals = collect_range_vals(&args[0], cells, memo, visiting)?;
            let crit = eval_expr(&args[1], cells, memo, visiting)?;
            let n = vals.iter().filter(|v| matches_criteria(v, &crit)).count();
            Ok(XlsxCellValue::Number(n as f64))
        }
        "COUNTIFS" if args.len() >= 2 && args.len() % 2 == 0 => {
            let mut pairs = Vec::new();
            for chunk in args.chunks(2) {
                let vals = collect_range_vals(&chunk[0], cells, memo, visiting)?;
                let crit = eval_expr(&chunk[1], cells, memo, visiting)?;
                pairs.push((vals, crit));
            }
            let len = pairs[0].0.len();
            let mut count = 0usize;
            for i in 0..len {
                if pairs
                    .iter()
                    .all(|(vals, crit)| vals.get(i).map(|v| matches_criteria(v, crit)).unwrap_or(false))
                {
                    count += 1;
                }
            }
            Ok(XlsxCellValue::Number(count as f64))
        }
        "SUMIF" | "AVERAGEIF" if args.len() == 2 || args.len() == 3 => {
            let range_vals = collect_range_vals(&args[0], cells, memo, visiting)?;
            let crit = eval_expr(&args[1], cells, memo, visiting)?;
            let sum_vals = if args.len() == 3 {
                collect_range_vals(&args[2], cells, memo, visiting)?
            } else {
                range_vals.clone()
            };
            let mut sum = 0.0;
            let mut cnt = 0usize;
            for (i, rv) in range_vals.iter().enumerate() {
                if matches_criteria(rv, &crit) {
                    if let Some(XlsxCellValue::Number(n)) = sum_vals.get(i) {
                        sum += *n;
                        cnt += 1;
                    }
                }
            }
            if name == "AVERAGEIF" {
                if cnt == 0 {
                    return Err(FormulaEvalOutcome::Error("#DIV/0!".into()));
                }
                Ok(XlsxCellValue::Number(sum / cnt as f64))
            } else {
                Ok(XlsxCellValue::Number(sum))
            }
        }
        "SUMIFS" if args.len() >= 3 && args.len() % 2 == 1 => {
            let sum_vals = collect_range_vals(&args[0], cells, memo, visiting)?;
            let mut pairs = Vec::new();
            for chunk in args[1..].chunks(2) {
                let vals = collect_range_vals(&chunk[0], cells, memo, visiting)?;
                let crit = eval_expr(&chunk[1], cells, memo, visiting)?;
                pairs.push((vals, crit));
            }
            let mut total = 0.0;
            for (i, sv) in sum_vals.iter().enumerate() {
                if pairs
                    .iter()
                    .all(|(vals, crit)| vals.get(i).map(|v| matches_criteria(v, crit)).unwrap_or(false))
                {
                    if let XlsxCellValue::Number(n) = sv {
                        total += *n;
                    }
                }
            }
            Ok(XlsxCellValue::Number(total))
        }
        "SUMPRODUCT" if !args.is_empty() => {
            let mut arrays = Vec::with_capacity(args.len());
            for a in args {
                arrays.push(collect_range_vals(a, cells, memo, visiting)?);
            }
            let len = arrays[0].len();
            if arrays.iter().any(|a| a.len() != len) {
                return Err(FormulaEvalOutcome::Error("#VALUE!".into()));
            }
            let mut total = 0.0;
            for i in 0..len {
                let mut prod = 1.0;
                for arr in &arrays {
                    match &arr[i] {
                        XlsxCellValue::Number(n) => prod *= *n,
                        _ => prod = 0.0,
                    }
                }
                total += prod;
            }
            Ok(XlsxCellValue::Number(total))
        }
        "PRODUCT" => {
            let nums = collect_nums(args)?;
            let p = if nums.is_empty() {
                0.0
            } else {
                nums.into_iter().product()
            };
            Ok(XlsxCellValue::Number(p))
        }
        "ROUND" | "ROUNDUP" | "ROUNDDOWN" if args.len() == 2 => {
            let n = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?;
            let digits = to_number(&eval_expr(&args[1], cells, memo, visiting)?)? as i32;
            let factor = 10_f64.powi(digits);
            let res = match name {
                "ROUND" => (n * factor).round() / factor,
                "ROUNDUP" => {
                    if n >= 0.0 {
                        (n * factor).ceil() / factor
                    } else {
                        (n * factor).floor() / factor
                    }
                }
                _ => (n * factor).trunc() / factor,
            };
            Ok(XlsxCellValue::Number(res))
        }
        "ABS" if args.len() == 1 => {
            Ok(XlsxCellValue::Number(to_number(&eval_expr(&args[0], cells, memo, visiting)?)?.abs()))
        }
        "INT" if args.len() == 1 => {
            Ok(XlsxCellValue::Number(to_number(&eval_expr(&args[0], cells, memo, visiting)?)?.floor()))
        }
        "SIGN" if args.len() == 1 => {
            let n = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?;
            Ok(XlsxCellValue::Number(if n > 0.0 { 1.0 } else if n < 0.0 { -1.0 } else { 0.0 }))
        }
        "MOD" if args.len() == 2 => {
            let a = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?;
            let b = to_number(&eval_expr(&args[1], cells, memo, visiting)?)?;
            if b == 0.0 {
                return Err(FormulaEvalOutcome::Error("#DIV/0!".into()));
            }
            Ok(XlsxCellValue::Number(a - b * (a / b).floor()))
        }
        "POWER" if args.len() == 2 => {
            let a = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?;
            let b = to_number(&eval_expr(&args[1], cells, memo, visiting)?)?;
            Ok(XlsxCellValue::Number(a.powf(b)))
        }
        "SQRT" if args.len() == 1 => {
            let a = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?;
            if a < 0.0 {
                return Err(FormulaEvalOutcome::Error("#NUM!".into()));
            }
            Ok(XlsxCellValue::Number(a.sqrt()))
        }
        "PI" if args.is_empty() => Ok(XlsxCellValue::Number(std::f64::consts::PI)),
        "EXP" if args.len() == 1 => {
            Ok(XlsxCellValue::Number(to_number(&eval_expr(&args[0], cells, memo, visiting)?)?.exp()))
        }
        "LN" if args.len() == 1 => {
            let a = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?;
            if a <= 0.0 {
                return Err(FormulaEvalOutcome::Error("#NUM!".into()));
            }
            Ok(XlsxCellValue::Number(a.ln()))
        }
        "LOG10" if args.len() == 1 => {
            let a = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?;
            if a <= 0.0 {
                return Err(FormulaEvalOutcome::Error("#NUM!".into()));
            }
            Ok(XlsxCellValue::Number(a.log10()))
        }

        // ---- 逻辑函数 ----
        "IF" if args.len() == 2 || args.len() == 3 => {
            let cond = to_bool(&eval_expr(&args[0], cells, memo, visiting)?)?;
            if cond {
                eval_expr(&args[1], cells, memo, visiting)
            } else if args.len() == 3 {
                eval_expr(&args[2], cells, memo, visiting)
            } else {
                Ok(XlsxCellValue::Bool(false))
            }
        }
        "IFS" if args.len() >= 2 && args.len() % 2 == 0 => {
            for chunk in args.chunks(2) {
                if to_bool(&eval_expr(&chunk[0], cells, memo, visiting)?)? {
                    return eval_expr(&chunk[1], cells, memo, visiting);
                }
            }
            Err(FormulaEvalOutcome::Error("#N/A".into()))
        }
        "IFERROR" if args.len() == 2 => match eval_expr(&args[0], cells, memo, visiting) {
            Ok(XlsxCellValue::Error(_)) | Err(FormulaEvalOutcome::Error(_)) => {
                eval_expr(&args[1], cells, memo, visiting)
            }
            other => other,
        },
        "IFNA" if args.len() == 2 => match eval_expr(&args[0], cells, memo, visiting) {
            Ok(XlsxCellValue::Error(ref e)) | Err(FormulaEvalOutcome::Error(ref e)) if e == "#N/A" => {
                eval_expr(&args[1], cells, memo, visiting)
            }
            other => other,
        },
        "AND" if !args.is_empty() => {
            for a in args {
                for v in collect_range_vals(a, cells, memo, visiting)? {
                    if matches!(v, XlsxCellValue::Empty) {
                        continue;
                    }
                    if !to_bool(&v)? {
                        return Ok(XlsxCellValue::Bool(false));
                    }
                }
            }
            Ok(XlsxCellValue::Bool(true))
        }
        "OR" if !args.is_empty() => {
            for a in args {
                for v in collect_range_vals(a, cells, memo, visiting)? {
                    if matches!(v, XlsxCellValue::Empty) {
                        continue;
                    }
                    if to_bool(&v)? {
                        return Ok(XlsxCellValue::Bool(true));
                    }
                }
            }
            Ok(XlsxCellValue::Bool(false))
        }
        "NOT" if args.len() == 1 => {
            Ok(XlsxCellValue::Bool(!to_bool(&eval_expr(&args[0], cells, memo, visiting)?)?))
        }
        "ISBLANK" if args.len() == 1 => {
            let v = eval_expr(&args[0], cells, memo, visiting)?;
            Ok(XlsxCellValue::Bool(matches!(v, XlsxCellValue::Empty)))
        }
        "ISNUMBER" if args.len() == 1 => {
            let v = eval_expr(&args[0], cells, memo, visiting)?;
            Ok(XlsxCellValue::Bool(matches!(v, XlsxCellValue::Number(_))))
        }
        "ISTEXT" if args.len() == 1 => {
            let v = eval_expr(&args[0], cells, memo, visiting)?;
            Ok(XlsxCellValue::Bool(matches!(v, XlsxCellValue::Text(_))))
        }
        "ISERROR" if args.len() == 1 => match eval_expr(&args[0], cells, memo, visiting) {
            Ok(XlsxCellValue::Error(_)) | Err(FormulaEvalOutcome::Error(_)) => {
                Ok(XlsxCellValue::Bool(true))
            }
            Ok(_) => Ok(XlsxCellValue::Bool(false)),
            Err(u) => Err(u),
        },

        // ---- 查找与引用 ----
        "VLOOKUP" if args.len() == 3 || args.len() == 4 => {
            let lookup = eval_expr(&args[0], cells, memo, visiting)?;
            let (rows, cols, grid) = collect_range_grid(&args[1], cells, memo, visiting)?;
            let col_idx = to_number(&eval_expr(&args[2], cells, memo, visiting)?)? as usize;
            let approx = if args.len() == 4 {
                to_bool(&eval_expr(&args[3], cells, memo, visiting)?)?
            } else {
                true
            };
            if col_idx == 0 || col_idx > cols {
                return Err(FormulaEvalOutcome::Error("#REF!".into()));
            }
            if !approx {
                for r in 0..rows {
                    if compare_values(&grid[r * cols], &lookup)? == std::cmp::Ordering::Equal {
                        return Ok(grid[r * cols + (col_idx - 1)].clone());
                    }
                }
                Err(FormulaEvalOutcome::Error("#N/A".into()))
            } else {
                let mut best: Option<usize> = None;
                for r in 0..rows {
                    if compare_values(&grid[r * cols], &lookup)? != std::cmp::Ordering::Greater {
                        best = Some(r);
                    }
                }
                best.map(|r| grid[r * cols + (col_idx - 1)].clone())
                    .ok_or_else(|| FormulaEvalOutcome::Error("#N/A".into()))
            }
        }
        "HLOOKUP" if args.len() == 3 || args.len() == 4 => {
            let lookup = eval_expr(&args[0], cells, memo, visiting)?;
            let (rows, cols, grid) = collect_range_grid(&args[1], cells, memo, visiting)?;
            let row_idx = to_number(&eval_expr(&args[2], cells, memo, visiting)?)? as usize;
            if row_idx == 0 || row_idx > rows {
                return Err(FormulaEvalOutcome::Error("#REF!".into()));
            }
            for c in 0..cols {
                if compare_values(&grid[c], &lookup)? == std::cmp::Ordering::Equal {
                    return Ok(grid[(row_idx - 1) * cols + c].clone());
                }
            }
            Err(FormulaEvalOutcome::Error("#N/A".into()))
        }
        "XLOOKUP" if args.len() >= 3 && args.len() <= 5 => {
            let lookup = eval_expr(&args[0], cells, memo, visiting)?;
            let search = collect_range_vals(&args[1], cells, memo, visiting)?;
            let ret = collect_range_vals(&args[2], cells, memo, visiting)?;
            for (i, sv) in search.iter().enumerate() {
                if compare_values(sv, &lookup)? == std::cmp::Ordering::Equal {
                    return Ok(ret.get(i).cloned().unwrap_or(XlsxCellValue::Empty));
                }
            }
            if args.len() >= 4 {
                eval_expr(&args[3], cells, memo, visiting)
            } else {
                Err(FormulaEvalOutcome::Error("#N/A".into()))
            }
        }
        "INDEX" if args.len() == 2 || args.len() == 3 => {
            let (rows, cols, grid) = collect_range_grid(&args[0], cells, memo, visiting)?;
            let r_idx = to_number(&eval_expr(&args[1], cells, memo, visiting)?)? as usize;
            let c_idx = if args.len() == 3 {
                to_number(&eval_expr(&args[2], cells, memo, visiting)?)? as usize
            } else {
                1
            };
            if r_idx == 0 || r_idx > rows || c_idx == 0 || c_idx > cols {
                return Err(FormulaEvalOutcome::Error("#REF!".into()));
            }
            Ok(grid[(r_idx - 1) * cols + (c_idx - 1)].clone())
        }
        "MATCH" if args.len() == 2 || args.len() == 3 => {
            let lookup = eval_expr(&args[0], cells, memo, visiting)?;
            let arr = collect_range_vals(&args[1], cells, memo, visiting)?;
            for (i, v) in arr.iter().enumerate() {
                if compare_values(v, &lookup)? == std::cmp::Ordering::Equal {
                    return Ok(XlsxCellValue::Number((i + 1) as f64));
                }
            }
            Err(FormulaEvalOutcome::Error("#N/A".into()))
        }
        "CHOOSE" if args.len() >= 2 => {
            let idx = to_number(&eval_expr(&args[0], cells, memo, visiting)?)? as usize;
            if idx == 0 || idx >= args.len() {
                return Err(FormulaEvalOutcome::Error("#VALUE!".into()));
            }
            eval_expr(&args[idx], cells, memo, visiting)
        }

        // ---- 文本函数 ----
        "LEFT" if args.len() == 1 || args.len() == 2 => {
            let s = to_text(&eval_expr(&args[0], cells, memo, visiting)?)?;
            let n = if args.len() == 2 {
                to_number(&eval_expr(&args[1], cells, memo, visiting)?)?.max(0.0) as usize
            } else {
                1
            };
            Ok(XlsxCellValue::Text(s.chars().take(n).collect()))
        }
        "RIGHT" if args.len() == 1 || args.len() == 2 => {
            let s = to_text(&eval_expr(&args[0], cells, memo, visiting)?)?;
            let n = if args.len() == 2 {
                to_number(&eval_expr(&args[1], cells, memo, visiting)?)?.max(0.0) as usize
            } else {
                1
            };
            let chars: Vec<char> = s.chars().collect();
            let start = chars.len().saturating_sub(n);
            Ok(XlsxCellValue::Text(chars[start..].iter().collect()))
        }
        "MID" if args.len() == 3 => {
            let s = to_text(&eval_expr(&args[0], cells, memo, visiting)?)?;
            let start = to_number(&eval_expr(&args[1], cells, memo, visiting)?)? as usize;
            let len = to_number(&eval_expr(&args[2], cells, memo, visiting)?)?.max(0.0) as usize;
            if start == 0 {
                return Err(FormulaEvalOutcome::Error("#VALUE!".into()));
            }
            Ok(XlsxCellValue::Text(s.chars().skip(start - 1).take(len).collect()))
        }
        "LEN" if args.len() == 1 => {
            let s = to_text(&eval_expr(&args[0], cells, memo, visiting)?)?;
            Ok(XlsxCellValue::Number(s.chars().count() as f64))
        }
        "TRIM" if args.len() == 1 => {
            let s = to_text(&eval_expr(&args[0], cells, memo, visiting)?)?;
            let collapsed = s.split_whitespace().collect::<Vec<_>>().join(" ");
            Ok(XlsxCellValue::Text(collapsed))
        }
        "UPPER" if args.len() == 1 => {
            Ok(XlsxCellValue::Text(to_text(&eval_expr(&args[0], cells, memo, visiting)?)?.to_uppercase()))
        }
        "LOWER" if args.len() == 1 => {
            Ok(XlsxCellValue::Text(to_text(&eval_expr(&args[0], cells, memo, visiting)?)?.to_lowercase()))
        }
        "CONCAT" | "CONCATENATE" => {
            let mut out = String::new();
            for a in args {
                for v in collect_range_vals(a, cells, memo, visiting)? {
                    out.push_str(&to_text(&v)?);
                }
            }
            Ok(XlsxCellValue::Text(out))
        }
        "TEXTJOIN" if args.len() >= 3 => {
            let delim = to_text(&eval_expr(&args[0], cells, memo, visiting)?)?;
            let ignore_empty = to_bool(&eval_expr(&args[1], cells, memo, visiting)?)?;
            let mut parts = Vec::new();
            for a in &args[2..] {
                for v in collect_range_vals(a, cells, memo, visiting)? {
                    let t = to_text(&v)?;
                    if !ignore_empty || !t.is_empty() {
                        parts.push(t);
                    }
                }
            }
            Ok(XlsxCellValue::Text(parts.join(&delim)))
        }
        "SUBSTITUTE" if args.len() == 3 => {
            let text = to_text(&eval_expr(&args[0], cells, memo, visiting)?)?;
            let old = to_text(&eval_expr(&args[1], cells, memo, visiting)?)?;
            let new = to_text(&eval_expr(&args[2], cells, memo, visiting)?)?;
            Ok(XlsxCellValue::Text(text.replace(&old, &new)))
        }
        "FIND" | "SEARCH" if args.len() == 2 || args.len() == 3 => {
            let needle = to_text(&eval_expr(&args[0], cells, memo, visiting)?)?;
            let hay = to_text(&eval_expr(&args[1], cells, memo, visiting)?)?;
            let start = if args.len() == 3 {
                (to_number(&eval_expr(&args[2], cells, memo, visiting)?)? as usize).saturating_sub(1)
            } else {
                0
            };
            let hay_sub: String = hay.chars().skip(start).collect();
            let pos = if name == "SEARCH" {
                hay_sub.to_lowercase().find(&needle.to_lowercase())
            } else {
                hay_sub.find(&needle)
            };
            match pos {
                Some(byte_idx) => {
                    let char_idx = hay_sub[..byte_idx].chars().count();
                    Ok(XlsxCellValue::Number((start + char_idx + 1) as f64))
                }
                None => Err(FormulaEvalOutcome::Error("#VALUE!".into())),
            }
        }
        "VALUE" if args.len() == 1 => {
            let n = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?;
            Ok(XlsxCellValue::Number(n))
        }
        "REPT" if args.len() == 2 => {
            let s = to_text(&eval_expr(&args[0], cells, memo, visiting)?)?;
            let n = to_number(&eval_expr(&args[1], cells, memo, visiting)?)?.clamp(0.0, 1000.0) as usize;
            Ok(XlsxCellValue::Text(s.repeat(n)))
        }

        // ---- 日期函数 ----
        "DATE" if args.len() == 3 => {
            let y = to_number(&eval_expr(&args[0], cells, memo, visiting)?)? as i32;
            let m = to_number(&eval_expr(&args[1], cells, memo, visiting)?)? as i32;
            let d = to_number(&eval_expr(&args[2], cells, memo, visiting)?)? as i32;
            Ok(XlsxCellValue::Number(ymd_to_excel_serial(y, m, d)?))
        }
        "YEAR" if args.len() == 1 => {
            let (y, _, _) = excel_serial_to_ymd(to_number(&eval_expr(&args[0], cells, memo, visiting)?)?)?;
            Ok(XlsxCellValue::Number(y as f64))
        }
        "MONTH" if args.len() == 1 => {
            let (_, m, _) = excel_serial_to_ymd(to_number(&eval_expr(&args[0], cells, memo, visiting)?)?)?;
            Ok(XlsxCellValue::Number(m as f64))
        }
        "DAY" if args.len() == 1 => {
            let (_, _, d) = excel_serial_to_ymd(to_number(&eval_expr(&args[0], cells, memo, visiting)?)?)?;
            Ok(XlsxCellValue::Number(d as f64))
        }
        "EDATE" if args.len() == 2 => {
            let (y, m, d) = excel_serial_to_ymd(to_number(&eval_expr(&args[0], cells, memo, visiting)?)?)?;
            let delta = to_number(&eval_expr(&args[1], cells, memo, visiting)?)? as i32;
            Ok(XlsxCellValue::Number(ymd_to_excel_serial(y, m as i32 + delta, d as i32)?))
        }

        other => Err(FormulaEvalOutcome::Unsupported(format!("func:{other}"))),
    }
}

fn eval_cell_val(
    coord: (u32, u32),
    cells: &HashMap<(u32, u32), XlsxCell>,
    memo: &mut HashMap<(u32, u32), FormulaEvalOutcome>,
    visiting: &mut HashSet<(u32, u32)>,
) -> Result<XlsxCellValue, FormulaEvalOutcome> {
    let Some(cell) = cells.get(&coord) else {
        return Ok(XlsxCellValue::Empty);
    };
    if cell.formula.is_some() {
        match eval_cell_recursive(coord, cells, memo, visiting) {
            FormulaEvalOutcome::Verified(v) => Ok(v),
            other => Err(other),
        }
    } else {
        Ok(cell.value.clone())
    }
}

fn eval_expr(
    expr: &Expr,
    cells: &HashMap<(u32, u32), XlsxCell>,
    memo: &mut HashMap<(u32, u32), FormulaEvalOutcome>,
    visiting: &mut HashSet<(u32, u32)>,
) -> Result<XlsxCellValue, FormulaEvalOutcome> {
    match expr {
        Expr::Val(v) => Ok(v.clone()),
        Expr::CellRef(r, c) => eval_cell_val((*r, *c), cells, memo, visiting),
        Expr::RangeRef(_, _) => Err(FormulaEvalOutcome::Error("#VALUE!".into())),
        Expr::UnaryNeg(inner) => {
            let n = to_number(&eval_expr(inner, cells, memo, visiting)?)?;
            Ok(XlsxCellValue::Number(-n))
        }
        Expr::Percent(inner) => {
            let n = to_number(&eval_expr(inner, cells, memo, visiting)?)?;
            Ok(XlsxCellValue::Number(n / 100.0))
        }
        Expr::Binary(op, l, r) => {
            let lv = eval_expr(l, cells, memo, visiting)?;
            let rv = eval_expr(r, cells, memo, visiting)?;
            match op {
                BinOp::Concat => Ok(XlsxCellValue::Text(format!("{}{}", to_text(&lv)?, to_text(&rv)?))),
                BinOp::Eq | BinOp::Ne | BinOp::Lt | BinOp::Le | BinOp::Gt | BinOp::Ge => {
                    let ord = compare_values(&lv, &rv)?;
                    let b = match op {
                        BinOp::Eq => ord == std::cmp::Ordering::Equal,
                        BinOp::Ne => ord != std::cmp::Ordering::Equal,
                        BinOp::Lt => ord == std::cmp::Ordering::Less,
                        BinOp::Le => ord != std::cmp::Ordering::Greater,
                        BinOp::Gt => ord == std::cmp::Ordering::Greater,
                        BinOp::Ge => ord != std::cmp::Ordering::Less,
                        _ => unreachable!(),
                    };
                    Ok(XlsxCellValue::Bool(b))
                }
                _ => {
                    let a = to_number(&lv)?;
                    let b = to_number(&rv)?;
                    let res = match op {
                        BinOp::Add => a + b,
                        BinOp::Sub => a - b,
                        BinOp::Mul => a * b,
                        BinOp::Div => {
                            if b == 0.0 {
                                return Err(FormulaEvalOutcome::Error("#DIV/0!".into()));
                            }
                            a / b
                        }
                        BinOp::Pow => a.powf(b),
                        _ => unreachable!(),
                    };
                    if !res.is_finite() {
                        return Err(FormulaEvalOutcome::Error("#NUM!".into()));
                    }
                    Ok(XlsxCellValue::Number(res))
                }
            }
        }
        Expr::FuncCall(name, args) => eval_function(name, args, cells, memo, visiting),
    }
}

fn eval_cell_recursive(
    coord: (u32, u32),
    cells: &HashMap<(u32, u32), XlsxCell>,
    memo: &mut HashMap<(u32, u32), FormulaEvalOutcome>,
    visiting: &mut HashSet<(u32, u32)>,
) -> FormulaEvalOutcome {
    if let Some(cached) = memo.get(&coord) {
        return cached.clone();
    }
    if !visiting.insert(coord) {
        return FormulaEvalOutcome::Error("#CYCLE!".into());
    }
    let outcome = match cells.get(&coord).and_then(|c| c.formula.as_deref()) {
        None => FormulaEvalOutcome::Verified(
            cells
                .get(&coord)
                .map(|c| c.value.clone())
                .unwrap_or(XlsxCellValue::Empty),
        ),
        Some(formula) => match tokenize(formula) {
            Err(e) => e,
            Ok(tokens) => {
                let mut parser = Parser {
                    tokens: &tokens,
                    pos: 0,
                };
                match parser.parse_comparison() {
                    Err(e) => e,
                    Ok(ast) => {
                        if parser.pos != tokens.len() {
                            FormulaEvalOutcome::Error("#VALUE!".into())
                        } else {
                            match eval_expr(&ast, cells, memo, visiting) {
                                Ok(v) => FormulaEvalOutcome::Verified(v),
                                Err(e) => e,
                            }
                        }
                    }
                }
            }
        },
    };
    visiting.remove(&coord);
    memo.insert(coord, outcome.clone());
    outcome
}

/**
 * @GOV
 * codes:    BR-DOC-DATA-004-RB-DOC-DOC-CONVERT-308
 * type:     RB
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-004
 * boundary: in=SheetCellMapWithFormulas | out=EvaluatedSheetCellMapWithVerifiedOrErrorOrHonestCacheState | effect=none | does_not=fabricateVerifiedForUnsupportedFunctions
 */
/// 对工作表单元格映射执行确定性公式求值（BR-DOC-DATA-004 · M4 60+ Excel 函数引擎）：
/// - 支持的函数与表达式回填计算结果并标 `FormulaCacheState::Verified`；
/// - 算术/查找/循环错误标 `FormulaCacheState::Error` 与对应 Excel 错误码；
/// - 跨表引用与未实现函数保留原公式，绝不伪造 `Verified`。
pub fn evaluate_sheet_cells(cells: &mut HashMap<(u32, u32), XlsxCell>) {
    let formula_coords: Vec<(u32, u32)> = cells
        .iter()
        .filter(|(_, c)| c.formula.is_some())
        .map(|(&k, _)| k)
        .collect();
    if formula_coords.is_empty() {
        return;
    }
    let snapshot = cells.clone();
    let mut memo: HashMap<(u32, u32), FormulaEvalOutcome> = HashMap::new();
    let mut visiting: HashSet<(u32, u32)> = HashSet::new();

    for coord in formula_coords {
        let _ = eval_cell_recursive(coord, &snapshot, &mut memo, &mut visiting);
        if let (Some(cell), Some(outcome)) = (cells.get_mut(&coord), memo.get(&coord)) {
            match outcome {
                FormulaEvalOutcome::Verified(val) => {
                    cell.value = val.clone();
                    cell.cache_state = Some(FormulaCacheState::Verified);
                }
                FormulaEvalOutcome::Error(err_code) => {
                    cell.value = XlsxCellValue::Error(err_code.clone());
                    cell.cache_state = Some(FormulaCacheState::Error);
                }
                FormulaEvalOutcome::Unsupported(_) => {
                    if cell.cache_state == Some(FormulaCacheState::Verified) {
                        cell.cache_state = Some(FormulaCacheState::NeedsRecalc);
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::doc::native_xlsx::format_a1;

    fn mk_num(r: u32, c: u32, n: f64) -> XlsxCell {
        XlsxCell {
            row: r,
            col: c,
            address: format_a1(r, c),
            value: XlsxCellValue::Number(n),
            formula: None,
            cache_state: None,
            style_index: None,
        }
    }

    fn mk_text(r: u32, c: u32, s: &str) -> XlsxCell {
        XlsxCell {
            row: r,
            col: c,
            address: format_a1(r, c),
            value: XlsxCellValue::Text(s.to_string()),
            formula: None,
            cache_state: None,
            style_index: None,
        }
    }

    fn mk_formula(r: u32, c: u32, f: &str) -> XlsxCell {
        XlsxCell {
            row: r,
            col: c,
            address: format_a1(r, c),
            value: XlsxCellValue::Empty,
            formula: Some(f.to_string()),
            cache_state: Some(FormulaCacheState::NeedsRecalc),
            style_index: None,
        }
    }

    // covers: BR-DOC-DATA-004
    #[test]
    fn evaluates_arithmetic_sum_chained_deps_errors_and_honestly_flags_unsupported() {
        let mut cells = HashMap::new();
        cells.insert((0, 1), mk_num(0, 1, 3.0));
        cells.insert((0, 2), mk_num(0, 2, 10.0));
        cells.insert((0, 3), mk_formula(0, 3, "B1*C1"));
        cells.insert((1, 1), mk_num(1, 1, 5.0));
        cells.insert((1, 2), mk_num(1, 2, 20.0));
        cells.insert((1, 3), mk_formula(1, 3, "$B$2*C2"));
        cells.insert((2, 3), mk_formula(2, 3, "SUM(D1:D2)+5"));
        cells.insert((3, 0), mk_formula(3, 0, "10/0"));
        cells.insert((4, 0), mk_formula(4, 0, "B5+1"));
        cells.insert((4, 1), mk_formula(4, 1, "A5+1"));
        cells.insert((5, 0), mk_formula(5, 0, "Sheet2!A1+1"));
        cells.insert((5, 1), mk_formula(5, 1, "WEBSERVICE(\"https://example.com\")"));

        evaluate_sheet_cells(&mut cells);

        assert_eq!(cells[&(0, 3)].value, XlsxCellValue::Number(30.0));
        assert_eq!(cells[&(0, 3)].cache_state, Some(FormulaCacheState::Verified));
        assert_eq!(cells[&(1, 3)].value, XlsxCellValue::Number(100.0));
        assert_eq!(cells[&(2, 3)].value, XlsxCellValue::Number(135.0));
        assert_eq!(cells[&(3, 0)].value, XlsxCellValue::Error("#DIV/0!".into()));
        assert_eq!(cells[&(3, 0)].cache_state, Some(FormulaCacheState::Error));
        assert_eq!(cells[&(4, 0)].value, XlsxCellValue::Error("#CYCLE!".into()));
        assert_eq!(cells[&(5, 0)].cache_state, Some(FormulaCacheState::NeedsRecalc));
        assert_eq!(cells[&(5, 1)].cache_state, Some(FormulaCacheState::NeedsRecalc));
    }

    // covers: BR-DOC-DATA-004
    #[test]
    fn evaluates_m4_excel_functions_if_vlookup_index_match_sumif_text_and_date() {
        let mut cells = HashMap::new();
        // A1:B3 价格表
        cells.insert((0, 0), mk_text(0, 0, "SKU-A"));
        cells.insert((0, 1), mk_num(0, 1, 120.0));
        cells.insert((1, 0), mk_text(1, 0, "SKU-B"));
        cells.insert((1, 1), mk_num(1, 1, 250.0));
        cells.insert((2, 0), mk_text(2, 0, "SKU-C"));
        cells.insert((2, 1), mk_num(2, 1, 80.0));

        // C1: VLOOKUP 精确查找
        cells.insert((0, 2), mk_formula(0, 2, "VLOOKUP(\"SKU-B\",A1:B3,2,FALSE)"));
        // C2: INDEX + MATCH
        cells.insert((1, 2), mk_formula(1, 2, "INDEX(B1:B3,MATCH(\"SKU-C\",A1:A3,0))"));
        // C3: IF + AVERAGE
        cells.insert((2, 2), mk_formula(2, 2, "IF(AVERAGE(B1:B3)>100,\"高客单\",\"常规\")"));
        // C4: SUMIF > 100
        cells.insert((3, 2), mk_formula(3, 2, "SUMIF(B1:B3,\">100\")"));
        // C5: COUNTIF >= 120
        cells.insert((4, 2), mk_formula(4, 2, "COUNTIF(B1:B3,\">=120\")"));
        // C6: IFERROR 兜底
        cells.insert((5, 2), mk_formula(5, 2, "IFERROR(VLOOKUP(\"NONE\",A1:B3,2,FALSE),0)"));
        // C7: 文本拼接 + LEFT
        cells.insert((6, 2), mk_formula(6, 2, "LEFT(A1,3)&\"-\"&ROUND(12.345,1)"));
        // C8: 日期函数
        cells.insert((7, 2), mk_formula(7, 2, "YEAR(DATE(2026,11,29))"));

        evaluate_sheet_cells(&mut cells);

        assert_eq!(cells[&(0, 2)].value, XlsxCellValue::Number(250.0));
        assert_eq!(cells[&(1, 2)].value, XlsxCellValue::Number(80.0));
        assert_eq!(cells[&(2, 2)].value, XlsxCellValue::Text("高客单".into()));
        assert_eq!(cells[&(3, 2)].value, XlsxCellValue::Number(370.0));
        assert_eq!(cells[&(4, 2)].value, XlsxCellValue::Number(2.0));
        assert_eq!(cells[&(5, 2)].value, XlsxCellValue::Number(0.0));
        assert_eq!(cells[&(6, 2)].value, XlsxCellValue::Text("SKU-12.3".into()));
        assert_eq!(cells[&(7, 2)].value, XlsxCellValue::Number(2026.0));
    }
}
