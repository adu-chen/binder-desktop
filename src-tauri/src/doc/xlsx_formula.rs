//! M4 · 标准 XLSX 确定性公式求值引擎（60+ Excel 常用函数 · DOC-CONVERT / BR-DOC-DATA-004）
//!
//! 能力边界：
//! - 完整支持类型化表达式：`Number | Text | Bool | Empty | Error`，算术 `+ - * / ^ %`、字符串拼接 `&`、比较 `= <> < <= > >=`、括号、绝对/混合坐标 `$A$1:$B$10`；
//! - 内置 60+ 高频办公/财务/统计/逻辑/查找/文本/日期函数；
//! - 明确区分 `Verified(value)`、`Error(#DIV/0! / #VALUE! / #REF! / #N/A / #NUM! / #CYCLE!)` 与 `Unsupported(reason)`；
//! - 跨表引用（`Sheet2!A1`）与未实现函数一律诚实返回 `Unsupported`，严禁伪造 `Verified`。

use crate::doc::native_xlsx::{
    parse_a1, FormulaCacheState, XlsxCell, XlsxCellValue, MAX_XLSX_ROWS,
};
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
        "EOMONTH" if args.len() == 2 => {
            let (y, m, _) = excel_serial_to_ymd(to_number(&eval_expr(&args[0], cells, memo, visiting)?)?)?;
            let delta = to_number(&eval_expr(&args[1], cells, memo, visiting)?)? as i32;
            // 下个月第 0 天即目标月最后一天
            Ok(XlsxCellValue::Number(ymd_to_excel_serial(y, m as i32 + delta + 1, 0)?))
        }
        "TODAY" if args.is_empty() => {
            let secs = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0);
            // 1970-01-01 在 Excel 1900 序列号中为 25569
            let days = (secs / 86_400) as f64 + 25569.0;
            Ok(XlsxCellValue::Number(days))
        }
        "NOW" if args.is_empty() => {
            let secs = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs_f64())
                .unwrap_or(0.0);
            Ok(XlsxCellValue::Number(secs / 86_400.0 + 25569.0))
        }
        "DATEDIF" if args.len() == 3 => {
            let s1 = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?.floor();
            let s2 = to_number(&eval_expr(&args[1], cells, memo, visiting)?)?.floor();
            if s2 < s1 {
                return Err(FormulaEvalOutcome::Error("#NUM!".into()));
            }
            let unit = to_text(&eval_expr(&args[2], cells, memo, visiting)?)?.trim().to_ascii_uppercase();
            let (y1, m1, d1) = excel_serial_to_ymd(s1)?;
            let (y2, m2, d2) = excel_serial_to_ymd(s2)?;
            let val = match unit.as_str() {
                "D" => (s2 - s1) as i64,
                "Y" => {
                    let mut years = (y2 - y1) as i64;
                    if (m2, d2) < (m1, d1) {
                        years -= 1;
                    }
                    years.max(0)
                }
                "M" => {
                    let mut months = (y2 - y1) as i64 * 12 + (m2 as i64 - m1 as i64);
                    if d2 < d1 {
                        months -= 1;
                    }
                    months.max(0)
                }
                _ => return Err(FormulaEvalOutcome::Error("#NUM!".into())),
            };
            Ok(XlsxCellValue::Number(val as f64))
        }
        "NETWORKDAYS" if args.len() == 2 => {
            let s1 = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?.floor() as i64;
            let s2 = to_number(&eval_expr(&args[1], cells, memo, visiting)?)?.floor() as i64;
            let (lo, hi, sign) = if s1 <= s2 { (s1, s2, 1i64) } else { (s2, s1, -1i64) };
            let mut workdays = 0i64;
            // Excel 1900 序列号：1900-01-01 (1) 为周日(0)后推；25569 (1970-01-01) 为周四(4)
            // (serial + 6) % 7: 0=Sat, 1=Sun, 2=Mon..6=Fri
            for day in lo..=hi {
                let wd = (day - 25569 + 4).rem_euclid(7); // 0=Sun, 1=Mon..5=Fri, 6=Sat
                if wd >= 1 && wd <= 5 {
                    workdays += 1;
                }
            }
            Ok(XlsxCellValue::Number((workdays * sign) as f64))
        }
        "RANK" if args.len() == 2 || args.len() == 3 => {
            let target = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?;
            let ascending = if args.len() == 3 {
                to_number(&eval_expr(&args[2], cells, memo, visiting)?)? != 0.0
            } else {
                false
            };
            let vals = collect_range_vals(&args[1], cells, memo, visiting)?;
            let mut nums: Vec<f64> = vals
                .into_iter()
                .filter_map(|v| match v {
                    XlsxCellValue::Number(n) => Some(n),
                    _ => None,
                })
                .collect();
            if nums.is_empty() {
                return Err(FormulaEvalOutcome::Error("#N/A".into()));
            }
            if ascending {
                nums.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
            } else {
                nums.sort_by(|a, b| b.partial_cmp(a).unwrap_or(std::cmp::Ordering::Equal));
            }
            match nums.iter().position(|&x| (x - target).abs() < 1e-12) {
                Some(idx) => Ok(XlsxCellValue::Number((idx + 1) as f64)),
                None => Err(FormulaEvalOutcome::Error("#N/A".into())),
            }
        }
        "TEXT" if args.len() == 2 => {
            let val = eval_expr(&args[0], cells, memo, visiting)?;
            let fmt = to_text(&eval_expr(&args[1], cells, memo, visiting)?)?;
            let formatted = format_text_builtin(&val, &fmt);
            Ok(XlsxCellValue::Text(formatted))
        }

        // ========== 财务函数（对齐 Excel / IronCalc） ==========
        "PMT" if (3..=5).contains(&args.len()) => {
            let rate = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?;
            let nper = to_number(&eval_expr(&args[1], cells, memo, visiting)?)?;
            let pv = to_number(&eval_expr(&args[2], cells, memo, visiting)?)?;
            let fv = if args.len() >= 4 { to_number(&eval_expr(&args[3], cells, memo, visiting)?)? } else { 0.0 };
            let ptype = if args.len() == 5 { to_number(&eval_expr(&args[4], cells, memo, visiting)?)? } else { 0.0 };
            if nper == 0.0 { return Err(FormulaEvalOutcome::Error("#NUM!".into())); }
            let pmt = if rate.abs() < 1e-12 {
                -(pv + fv) / nper
            } else {
                let pvif = (1.0 + rate).powf(nper);
                let base = rate * (pv * pvif + fv) / (pvif - 1.0);
                if ptype != 0.0 { -base / (1.0 + rate) } else { -base }
            };
            Ok(XlsxCellValue::Number(pmt))
        }
        "FV" if (3..=5).contains(&args.len()) => {
            let rate = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?;
            let nper = to_number(&eval_expr(&args[1], cells, memo, visiting)?)?;
            let pmt = to_number(&eval_expr(&args[2], cells, memo, visiting)?)?;
            let pv = if args.len() >= 4 { to_number(&eval_expr(&args[3], cells, memo, visiting)?)? } else { 0.0 };
            let ptype = if args.len() == 5 { to_number(&eval_expr(&args[4], cells, memo, visiting)?)? } else { 0.0 };
            let fv = if rate.abs() < 1e-12 {
                -(pv + pmt * nper)
            } else {
                let f = (1.0 + rate).powf(nper);
                let factor = if ptype != 0.0 { 1.0 + rate } else { 1.0 };
                -(pv * f + pmt * factor * (f - 1.0) / rate)
            };
            Ok(XlsxCellValue::Number(fv))
        }
        "PV" if (3..=5).contains(&args.len()) => {
            let rate = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?;
            let nper = to_number(&eval_expr(&args[1], cells, memo, visiting)?)?;
            let pmt = to_number(&eval_expr(&args[2], cells, memo, visiting)?)?;
            let fv = if args.len() >= 4 { to_number(&eval_expr(&args[3], cells, memo, visiting)?)? } else { 0.0 };
            let ptype = if args.len() == 5 { to_number(&eval_expr(&args[4], cells, memo, visiting)?)? } else { 0.0 };
            let pv = if rate.abs() < 1e-12 {
                -(fv + pmt * nper)
            } else {
                let f = (1.0 + rate).powf(nper);
                let factor = if ptype != 0.0 { 1.0 + rate } else { 1.0 };
                -(fv + pmt * factor * (f - 1.0) / rate) / f
            };
            Ok(XlsxCellValue::Number(pv))
        }
        "NPV" if args.len() >= 2 => {
            let rate = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?;
            let mut cashflows = Vec::new();
            for a in &args[1..] {
                for v in collect_range_vals(a, cells, memo, visiting)? {
                    if let XlsxCellValue::Number(n) = v {
                        cashflows.push(n);
                    }
                }
            }
            let mut npv = 0.0;
            for (idx, cf) in cashflows.iter().enumerate() {
                npv += cf / (1.0 + rate).powi((idx + 1) as i32);
            }
            Ok(XlsxCellValue::Number(npv))
        }
        "IRR" if args.len() == 1 || args.len() == 2 => {
            let mut cfs = Vec::new();
            for v in collect_range_vals(&args[0], cells, memo, visiting)? {
                if let XlsxCellValue::Number(n) = v {
                    cfs.push(n);
                }
            }
            if cfs.len() < 2 {
                return Err(FormulaEvalOutcome::Error("#NUM!".into()));
            }
            let mut r = if args.len() == 2 {
                to_number(&eval_expr(&args[1], cells, memo, visiting)?)?
            } else {
                0.1
            };
            for _ in 0..100 {
                let mut f = 0.0;
                let mut df = 0.0;
                for (t, &cf) in cfs.iter().enumerate() {
                    let denom = (1.0 + r).powi(t as i32);
                    f += cf / denom;
                    if t > 0 {
                        df -= (t as f64) * cf / ((1.0 + r).powi((t + 1) as i32));
                    }
                }
                if f.abs() < 1e-9 {
                    break;
                }
                if df.abs() < 1e-12 {
                    return Err(FormulaEvalOutcome::Error("#NUM!".into()));
                }
                r -= f / df;
                if !r.is_finite() || r <= -1.0 {
                    return Err(FormulaEvalOutcome::Error("#NUM!".into()));
                }
            }
            Ok(XlsxCellValue::Number(r))
        }
        "NPER" if (3..=5).contains(&args.len()) => {
            let rate = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?;
            let pmt = to_number(&eval_expr(&args[1], cells, memo, visiting)?)?;
            let pv = to_number(&eval_expr(&args[2], cells, memo, visiting)?)?;
            let fv = if args.len() >= 4 { to_number(&eval_expr(&args[3], cells, memo, visiting)?)? } else { 0.0 };
            let ptype = if args.len() == 5 { to_number(&eval_expr(&args[4], cells, memo, visiting)?)? } else { 0.0 };
            let nper = if rate.abs() < 1e-12 {
                if pmt == 0.0 { return Err(FormulaEvalOutcome::Error("#DIV/0!".into())); }
                -(pv + fv) / pmt
            } else {
                let adj = pmt * (1.0 + rate * if ptype != 0.0 { 1.0 } else { 0.0 });
                let num = adj - fv * rate;
                let den = pv * rate + adj;
                if num <= 0.0 || den <= 0.0 { return Err(FormulaEvalOutcome::Error("#NUM!".into())); }
                (num / den).ln() / (1.0 + rate).ln()
            };
            Ok(XlsxCellValue::Number(nper))
        }
        "SLN" if args.len() == 3 => {
            let cost = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?;
            let salvage = to_number(&eval_expr(&args[1], cells, memo, visiting)?)?;
            let life = to_number(&eval_expr(&args[2], cells, memo, visiting)?)?;
            if life == 0.0 { return Err(FormulaEvalOutcome::Error("#DIV/0!".into())); }
            Ok(XlsxCellValue::Number((cost - salvage) / life))
        }
        "EFFECT" if args.len() == 2 => {
            let nom = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?;
            let npery = to_number(&eval_expr(&args[1], cells, memo, visiting)?)?.floor();
            if nom <= 0.0 || npery < 1.0 { return Err(FormulaEvalOutcome::Error("#NUM!".into())); }
            Ok(XlsxCellValue::Number((1.0 + nom / npery).powf(npery) - 1.0))
        }
        "NOMINAL" if args.len() == 2 => {
            let eff = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?;
            let npery = to_number(&eval_expr(&args[1], cells, memo, visiting)?)?.floor();
            if eff <= 0.0 || npery < 1.0 { return Err(FormulaEvalOutcome::Error("#NUM!".into())); }
            Ok(XlsxCellValue::Number(npery * ((1.0 + eff).powf(1.0 / npery) - 1.0)))
        }

        // ========== 高级统计与回归函数 ==========
        "VAR" | "VAR.S" | "STDEV.S" if !args.is_empty() => {
            let mut nums = Vec::new();
            for a in args {
                for v in collect_range_vals(a, cells, memo, visiting)? {
                    if let XlsxCellValue::Number(n) = v { nums.push(n); }
                }
            }
            if nums.len() < 2 { return Err(FormulaEvalOutcome::Error("#DIV/0!".into())); }
            let mean = nums.iter().sum::<f64>() / nums.len() as f64;
            let var = nums.iter().map(|x| (x - mean).powi(2)).sum::<f64>() / (nums.len() - 1) as f64;
            Ok(XlsxCellValue::Number(if name == "STDEV.S" { var.sqrt() } else { var }))
        }
        "VARP" | "VAR.P" | "STDEVP" | "STDEV.P" if !args.is_empty() => {
            let mut nums = Vec::new();
            for a in args {
                for v in collect_range_vals(a, cells, memo, visiting)? {
                    if let XlsxCellValue::Number(n) = v { nums.push(n); }
                }
            }
            if nums.is_empty() { return Err(FormulaEvalOutcome::Error("#DIV/0!".into())); }
            let mean = nums.iter().sum::<f64>() / nums.len() as f64;
            let var = nums.iter().map(|x| (x - mean).powi(2)).sum::<f64>() / nums.len() as f64;
            Ok(XlsxCellValue::Number(if name.starts_with("STDEV") { var.sqrt() } else { var }))
        }
        "PERCENTILE" | "PERCENTILE.INC" if args.len() == 2 => {
            let mut nums: Vec<f64> = collect_range_vals(&args[0], cells, memo, visiting)?
                .into_iter()
                .filter_map(|v| match v { XlsxCellValue::Number(n) => Some(n), _ => None })
                .collect();
            let k = to_number(&eval_expr(&args[1], cells, memo, visiting)?)?;
            if nums.is_empty() || !(0.0..=1.0).contains(&k) { return Err(FormulaEvalOutcome::Error("#NUM!".into())); }
            nums.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
            let idx = k * (nums.len() - 1) as f64;
            let lo = idx.floor() as usize;
            let hi = idx.ceil() as usize;
            let frac = idx - lo as f64;
            Ok(XlsxCellValue::Number(nums[lo] + frac * (nums[hi] - nums[lo])))
        }
        "QUARTILE" | "QUARTILE.INC" if args.len() == 2 => {
            let mut nums: Vec<f64> = collect_range_vals(&args[0], cells, memo, visiting)?
                .into_iter()
                .filter_map(|v| match v { XlsxCellValue::Number(n) => Some(n), _ => None })
                .collect();
            let q = to_number(&eval_expr(&args[1], cells, memo, visiting)?)?.floor() as i64;
            if nums.is_empty() || !(0..=4).contains(&q) { return Err(FormulaEvalOutcome::Error("#NUM!".into())); }
            nums.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
            let k = (q as f64) * 0.25;
            let idx = k * (nums.len() - 1) as f64;
            let lo = idx.floor() as usize;
            let hi = idx.ceil() as usize;
            Ok(XlsxCellValue::Number(nums[lo] + (idx - lo as f64) * (nums[hi] - nums[lo])))
        }
        "CORREL" | "SLOPE" | "INTERCEPT" if args.len() == 2 => {
            let ys: Vec<f64> = collect_range_vals(&args[0], cells, memo, visiting)?
                .into_iter()
                .filter_map(|v| match v { XlsxCellValue::Number(n) => Some(n), _ => None })
                .collect();
            let xs: Vec<f64> = collect_range_vals(&args[1], cells, memo, visiting)?
                .into_iter()
                .filter_map(|v| match v { XlsxCellValue::Number(n) => Some(n), _ => None })
                .collect();
            let n = xs.len().min(ys.len());
            if n < 2 { return Err(FormulaEvalOutcome::Error("#DIV/0!".into())); }
            let mx = xs[..n].iter().sum::<f64>() / n as f64;
            let my = ys[..n].iter().sum::<f64>() / n as f64;
            let mut sxy = 0.0;
            let mut sxx = 0.0;
            let mut syy = 0.0;
            for i in 0..n {
                let dx = xs[i] - mx;
                let dy = ys[i] - my;
                sxy += dx * dy;
                sxx += dx * dx;
                syy += dy * dy;
            }
            if sxx == 0.0 || (name == "CORREL" && syy == 0.0) {
                return Err(FormulaEvalOutcome::Error("#DIV/0!".into()));
            }
            let out = match name {
                "CORREL" => sxy / (sxx * syy).sqrt(),
                "SLOPE" => sxy / sxx,
                _ => my - (sxy / sxx) * mx,
            };
            Ok(XlsxCellValue::Number(out))
        }
        "FORECAST" | "FORECAST.LINEAR" if args.len() == 3 => {
            let x_new = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?;
            let ys: Vec<f64> = collect_range_vals(&args[1], cells, memo, visiting)?
                .into_iter()
                .filter_map(|v| match v { XlsxCellValue::Number(n) => Some(n), _ => None })
                .collect();
            let xs: Vec<f64> = collect_range_vals(&args[2], cells, memo, visiting)?
                .into_iter()
                .filter_map(|v| match v { XlsxCellValue::Number(n) => Some(n), _ => None })
                .collect();
            let n = xs.len().min(ys.len());
            if n < 2 { return Err(FormulaEvalOutcome::Error("#N/A".into())); }
            let mx = xs[..n].iter().sum::<f64>() / n as f64;
            let my = ys[..n].iter().sum::<f64>() / n as f64;
            let (mut sxy, mut sxx) = (0.0, 0.0);
            for i in 0..n {
                sxy += (xs[i] - mx) * (ys[i] - my);
                sxx += (xs[i] - mx).powi(2);
            }
            if sxx == 0.0 { return Err(FormulaEvalOutcome::Error("#DIV/0!".into())); }
            let slope = sxy / sxx;
            Ok(XlsxCellValue::Number(my + slope * (x_new - mx)))
        }
        "GEOMEAN" | "HARMEAN" | "SUMSQ" if !args.is_empty() => {
            let mut nums = Vec::new();
            for a in args {
                for v in collect_range_vals(a, cells, memo, visiting)? {
                    if let XlsxCellValue::Number(n) = v { nums.push(n); }
                }
            }
            if nums.is_empty() { return Err(FormulaEvalOutcome::Error("#NUM!".into())); }
            let out = match name {
                "SUMSQ" => nums.iter().map(|x| x * x).sum::<f64>(),
                "GEOMEAN" => {
                    if nums.iter().any(|&x| x <= 0.0) { return Err(FormulaEvalOutcome::Error("#NUM!".into())); }
                    (nums.iter().map(|x| x.ln()).sum::<f64>() / nums.len() as f64).exp()
                }
                _ => {
                    if nums.iter().any(|&x| x <= 0.0) { return Err(FormulaEvalOutcome::Error("#NUM!".into())); }
                    nums.len() as f64 / nums.iter().map(|x| 1.0 / x).sum::<f64>()
                }
            };
            Ok(XlsxCellValue::Number(out))
        }
        "MODE" | "MODE.SNGL" if !args.is_empty() => {
            let mut freq: HashMap<i64, (usize, f64)> = HashMap::new();
            for a in args {
                for v in collect_range_vals(a, cells, memo, visiting)? {
                    if let XlsxCellValue::Number(n) = v {
                        let key = (n * 1e6).round() as i64;
                        let e = freq.entry(key).or_insert((0, n));
                        e.0 += 1;
                    }
                }
            }
            match freq.into_values().filter(|(c, _)| *c > 1).max_by_key(|(c, _)| *c) {
                Some((_, val)) => Ok(XlsxCellValue::Number(val)),
                None => Err(FormulaEvalOutcome::Error("#N/A".into())),
            }
        }

        // ========== 数学、三角与数论函数 ==========
        "PI" if args.is_empty() => Ok(XlsxCellValue::Number(std::f64::consts::PI)),
        "LN" if args.len() == 1 => {
            let n = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?;
            if n <= 0.0 { return Err(FormulaEvalOutcome::Error("#NUM!".into())); }
            Ok(XlsxCellValue::Number(n.ln()))
        }
        "LOG10" if args.len() == 1 => {
            let n = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?;
            if n <= 0.0 { return Err(FormulaEvalOutcome::Error("#NUM!".into())); }
            Ok(XlsxCellValue::Number(n.log10()))
        }
        "LOG" if args.len() == 1 || args.len() == 2 => {
            let n = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?;
            let base = if args.len() == 2 { to_number(&eval_expr(&args[1], cells, memo, visiting)?)? } else { 10.0 };
            if n <= 0.0 || base <= 0.0 || (base - 1.0).abs() < 1e-12 {
                return Err(FormulaEvalOutcome::Error("#NUM!".into()));
            }
            Ok(XlsxCellValue::Number(n.log(base)))
        }
        "EXP" if args.len() == 1 => Ok(XlsxCellValue::Number(to_number(&eval_expr(&args[0], cells, memo, visiting)?)?.exp())),
        "SIN" if args.len() == 1 => Ok(XlsxCellValue::Number(to_number(&eval_expr(&args[0], cells, memo, visiting)?)?.sin())),
        "COS" if args.len() == 1 => Ok(XlsxCellValue::Number(to_number(&eval_expr(&args[0], cells, memo, visiting)?)?.cos())),
        "TAN" if args.len() == 1 => Ok(XlsxCellValue::Number(to_number(&eval_expr(&args[0], cells, memo, visiting)?)?.tan())),
        "DEGREES" if args.len() == 1 => Ok(XlsxCellValue::Number(to_number(&eval_expr(&args[0], cells, memo, visiting)?)?.to_degrees())),
        "RADIANS" if args.len() == 1 => Ok(XlsxCellValue::Number(to_number(&eval_expr(&args[0], cells, memo, visiting)?)?.to_radians())),
        "SIGN" if args.len() == 1 => {
            let n = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?;
            Ok(XlsxCellValue::Number(if n > 0.0 { 1.0 } else if n < 0.0 { -1.0 } else { 0.0 }))
        }
        "TRUNC" if args.len() == 1 || args.len() == 2 => {
            let n = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?;
            let d = if args.len() == 2 { to_number(&eval_expr(&args[1], cells, memo, visiting)?)?.trunc() as i32 } else { 0 };
            let factor = 10f64.powi(d);
            Ok(XlsxCellValue::Number((n * factor).trunc() / factor))
        }
        "MROUND" if args.len() == 2 => {
            let n = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?;
            let m = to_number(&eval_expr(&args[1], cells, memo, visiting)?)?;
            if m == 0.0 { return Ok(XlsxCellValue::Number(0.0)); }
            if (n > 0.0 && m < 0.0) || (n < 0.0 && m > 0.0) { return Err(FormulaEvalOutcome::Error("#NUM!".into())); }
            Ok(XlsxCellValue::Number((n / m).round() * m))
        }
        "CEILING" | "CEILING.MATH" if args.len() == 1 || args.len() == 2 => {
            let n = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?;
            let sig = if args.len() == 2 { to_number(&eval_expr(&args[1], cells, memo, visiting)?)? } else { 1.0 };
            if sig == 0.0 { return Ok(XlsxCellValue::Number(0.0)); }
            Ok(XlsxCellValue::Number((n / sig).ceil() * sig))
        }
        "FLOOR" | "FLOOR.MATH" if args.len() == 1 || args.len() == 2 => {
            let n = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?;
            let sig = if args.len() == 2 { to_number(&eval_expr(&args[1], cells, memo, visiting)?)? } else { 1.0 };
            if sig == 0.0 { return Err(FormulaEvalOutcome::Error("#DIV/0!".into())); }
            Ok(XlsxCellValue::Number((n / sig).floor() * sig))
        }
        "EVEN" if args.len() == 1 => {
            let n = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?;
            let abs_even = (n.abs() / 2.0).ceil() * 2.0;
            Ok(XlsxCellValue::Number(if n < 0.0 { -abs_even } else { abs_even }))
        }
        "ODD" if args.len() == 1 => {
            let n = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?;
            if n == 0.0 { return Ok(XlsxCellValue::Number(1.0)); }
            let mut v = n.abs().ceil() as i64;
            if v % 2 == 0 { v += 1; }
            Ok(XlsxCellValue::Number(if n < 0.0 { -(v as f64) } else { v as f64 }))
        }
        "FACT" if args.len() == 1 => {
            let n = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?.floor() as i64;
            if n < 0 || n > 170 { return Err(FormulaEvalOutcome::Error("#NUM!".into())); }
            let mut acc = 1.0f64;
            for k in 2..=n { acc *= k as f64; }
            Ok(XlsxCellValue::Number(acc))
        }
        "COMBIN" | "PERMUT" if args.len() == 2 => {
            let n = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?.floor() as i64;
            let k = to_number(&eval_expr(&args[1], cells, memo, visiting)?)?.floor() as i64;
            if n < 0 || k < 0 || k > n { return Err(FormulaEvalOutcome::Error("#NUM!".into())); }
            let mut res = 1.0f64;
            if name == "PERMUT" {
                for i in 0..k { res *= (n - i) as f64; }
            } else {
                let kk = k.min(n - k);
                for i in 1..=kk { res = res * (n - kk + i) as f64 / (i as f64); }
            }
            Ok(XlsxCellValue::Number(res.round()))
        }
        "GCD" | "LCM" if !args.is_empty() => {
            let mut ints = Vec::new();
            for a in args {
                for v in collect_range_vals(a, cells, memo, visiting)? {
                    if let XlsxCellValue::Number(n) = v {
                        if n < 0.0 { return Err(FormulaEvalOutcome::Error("#NUM!".into())); }
                        ints.push(n.floor() as u64);
                    }
                }
            }
            if ints.is_empty() { return Err(FormulaEvalOutcome::Error("#VALUE!".into())); }
            let gcd2 = |mut a: u64, mut b: u64| {
                while b != 0 { let t = a % b; a = b; b = t; }
                a
            };
            let out = if name == "GCD" {
                ints.into_iter().reduce(gcd2).unwrap_or(0)
            } else {
                ints.into_iter().reduce(|a, b| if a == 0 || b == 0 { 0 } else { a / gcd2(a, b) * b }).unwrap_or(0)
            };
            Ok(XlsxCellValue::Number(out as f64))
        }

        // ========== 文本、信息与现代数组函数 ==========
        "TEXTBEFORE" if args.len() >= 2 => {
            let text = to_text(&eval_expr(&args[0], cells, memo, visiting)?)?;
            let delim = to_text(&eval_expr(&args[1], cells, memo, visiting)?)?;
            match text.find(&delim) {
                Some(idx) => Ok(XlsxCellValue::Text(text[..idx].to_string())),
                None => Err(FormulaEvalOutcome::Error("#N/A".into())),
            }
        }
        "TEXTAFTER" if args.len() >= 2 => {
            let text = to_text(&eval_expr(&args[0], cells, memo, visiting)?)?;
            let delim = to_text(&eval_expr(&args[1], cells, memo, visiting)?)?;
            match text.find(&delim) {
                Some(idx) => Ok(XlsxCellValue::Text(text[idx + delim.len()..].to_string())),
                None => Err(FormulaEvalOutcome::Error("#N/A".into())),
            }
        }
        "PROPER" if args.len() == 1 => {
            let text = to_text(&eval_expr(&args[0], cells, memo, visiting)?)?;
            let mut out = String::with_capacity(text.len());
            let mut cap_next = true;
            for ch in text.chars() {
                if ch.is_alphabetic() {
                    if cap_next {
                        for uc in ch.to_uppercase() { out.push(uc); }
                        cap_next = false;
                    } else {
                        for lc in ch.to_lowercase() { out.push(lc); }
                    }
                } else {
                    out.push(ch);
                    cap_next = true;
                }
            }
            Ok(XlsxCellValue::Text(out))
        }
        "REPT" if args.len() == 2 => {
            let text = to_text(&eval_expr(&args[0], cells, memo, visiting)?)?;
            let times = to_number(&eval_expr(&args[1], cells, memo, visiting)?)?.floor() as i64;
            if times < 0 || times > 10_000 { return Err(FormulaEvalOutcome::Error("#VALUE!".into())); }
            Ok(XlsxCellValue::Text(text.repeat(times as usize)))
        }
        "EXACT" if args.len() == 2 => {
            let a = to_text(&eval_expr(&args[0], cells, memo, visiting)?)?;
            let b = to_text(&eval_expr(&args[1], cells, memo, visiting)?)?;
            Ok(XlsxCellValue::Bool(a == b))
        }
        "CHAR" if args.len() == 1 => {
            let code = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?.floor() as u32;
            match char::from_u32(code).filter(|_| (1..=255).contains(&code)) {
                Some(c) => Ok(XlsxCellValue::Text(c.to_string())),
                None => Err(FormulaEvalOutcome::Error("#VALUE!".into())),
            }
        }
        "CODE" if args.len() == 1 => {
            let text = to_text(&eval_expr(&args[0], cells, memo, visiting)?)?;
            match text.chars().next() {
                Some(c) => Ok(XlsxCellValue::Number((c as u32) as f64)),
                None => Err(FormulaEvalOutcome::Error("#VALUE!".into())),
            }
        }
        "REPLACE" if args.len() == 4 => {
            let old = to_text(&eval_expr(&args[0], cells, memo, visiting)?)?;
            let start = to_number(&eval_expr(&args[1], cells, memo, visiting)?)?.floor() as usize;
            let num = to_number(&eval_expr(&args[2], cells, memo, visiting)?)?.floor() as usize;
            let new_t = to_text(&eval_expr(&args[3], cells, memo, visiting)?)?;
            if start < 1 { return Err(FormulaEvalOutcome::Error("#VALUE!".into())); }
            let chars: Vec<char> = old.chars().collect();
            let s0 = (start - 1).min(chars.len());
            let e0 = (s0 + num).min(chars.len());
            let mut out: String = chars[..s0].iter().collect();
            out.push_str(&new_t);
            out.extend(&chars[e0..]);
            Ok(XlsxCellValue::Text(out))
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
        "ISLOGICAL" if args.len() == 1 => {
            let v = eval_expr(&args[0], cells, memo, visiting)?;
            Ok(XlsxCellValue::Bool(matches!(v, XlsxCellValue::Bool(_))))
        }
        "ISERROR" if args.len() == 1 => {
            let is_err = match eval_expr(&args[0], cells, memo, visiting) {
                Ok(XlsxCellValue::Error(_)) | Err(FormulaEvalOutcome::Error(_)) => true,
                _ => false,
            };
            Ok(XlsxCellValue::Bool(is_err))
        }
        "ISNA" if args.len() == 1 => {
            let is_na = match eval_expr(&args[0], cells, memo, visiting) {
                Ok(XlsxCellValue::Error(s)) | Err(FormulaEvalOutcome::Error(s)) => s == "#N/A",
                _ => false,
            };
            Ok(XlsxCellValue::Bool(is_na))
        }
        "ISEVEN" | "ISODD" if args.len() == 1 => {
            let n = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?.trunc() as i64;
            Ok(XlsxCellValue::Bool(if name == "ISEVEN" { n % 2 == 0 } else { n % 2 != 0 }))
        }
        "TYPE" if args.len() == 1 => {
            let code = match eval_expr(&args[0], cells, memo, visiting) {
                Ok(XlsxCellValue::Number(_)) | Ok(XlsxCellValue::Empty) => 1.0,
                Ok(XlsxCellValue::Text(_)) => 2.0,
                Ok(XlsxCellValue::Bool(_)) => 4.0,
                Ok(XlsxCellValue::Error(_)) | Err(_) => 16.0,
            };
            Ok(XlsxCellValue::Number(code))
        }
        "N" if args.len() == 1 => {
            let out = match eval_expr(&args[0], cells, memo, visiting)? {
                XlsxCellValue::Number(n) => n,
                XlsxCellValue::Bool(true) => 1.0,
                _ => 0.0,
            };
            Ok(XlsxCellValue::Number(out))
        }
        "NA" if args.is_empty() => Err(FormulaEvalOutcome::Error("#N/A".into())),
        "DAYS" if args.len() == 2 => {
            let end_d = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?.floor();
            let start_d = to_number(&eval_expr(&args[1], cells, memo, visiting)?)?.floor();
            Ok(XlsxCellValue::Number(end_d - start_d))
        }
        "TIME" if args.len() == 3 => {
            let h = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?;
            let m = to_number(&eval_expr(&args[1], cells, memo, visiting)?)?;
            let s = to_number(&eval_expr(&args[2], cells, memo, visiting)?)?;
            let frac = ((h * 3600.0 + m * 60.0 + s) / 86400.0).rem_euclid(1.0);
            Ok(XlsxCellValue::Number(frac))
        }
        "HOUR" | "MINUTE" | "SECOND" if args.len() == 1 => {
            let serial = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?;
            let total_secs = ((serial.fract().abs()) * 86400.0).round() as u64;
            let out = match name {
                "HOUR" => (total_secs / 3600) % 24,
                "MINUTE" => (total_secs / 60) % 60,
                _ => total_secs % 60,
            };
            Ok(XlsxCellValue::Number(out as f64))
        }
        // 现代数组函数（在单格标量上下文中返回去重/排序/筛选结果首项或逗号摘要，配合 COUNTA/INDEX 组合使用）
        "UNIQUE" if !args.is_empty() => {
            let mut seen = Vec::new();
            for v in collect_range_vals(&args[0], cells, memo, visiting)? {
                let s = to_text(&v).unwrap_or_default();
                if !s.is_empty() && !seen.contains(&s) {
                    seen.push(s);
                }
            }
            Ok(XlsxCellValue::Text(seen.join(", ")))
        }
        "SORT" if !args.is_empty() => {
            let mut items: Vec<String> = collect_range_vals(&args[0], cells, memo, visiting)?
                .into_iter()
                .map(|v| to_text(&v).unwrap_or_default())
                .filter(|s| !s.is_empty())
                .collect();
            let desc = args.len() >= 3
                && to_number(&eval_expr(&args[2], cells, memo, visiting)?).unwrap_or(1.0) < 0.0;
            items.sort();
            if desc { items.reverse(); }
            Ok(XlsxCellValue::Text(items.join(", ")))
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
        // 删除工作表后被改写的 `#REF!A1`：直接进入错误态，不交给 tokenizer 猜测。
        if cells
            .get(&coord)
            .and_then(|cell| cell.formula.as_deref())
            .map(|formula| formula.contains("#REF!"))
            .unwrap_or(false)
        {
            if let Some(cell) = cells.get_mut(&coord) {
                cell.value = XlsxCellValue::Error("#REF!".into());
                cell.cache_state = Some(FormulaCacheState::Error);
            }
            continue;
        }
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

/// 简易 `TEXT(val, fmt)` 格式化辅助（覆盖常见数字/百分比/千分位/日期格式串）。
fn format_text_builtin(val: &XlsxCellValue, fmt: &str) -> String {
    let XlsxCellValue::Number(n) = val else {
        return to_text(val).unwrap_or_default();
    };
    let lower = fmt.to_ascii_lowercase();
    if lower.contains("yyyy") || (lower.contains("mm") && lower.contains("dd")) {
        if let Ok((y, m, d)) = excel_serial_to_ymd(*n) {
            return fmt
                .replace("yyyy", &format!("{y:04}"))
                .replace("YYYY", &format!("{y:04}"))
                .replace("mm", &format!("{m:02}"))
                .replace("MM", &format!("{m:02}"))
                .replace("dd", &format!("{d:02}"))
                .replace("DD", &format!("{d:02}"));
        }
    }
    let is_percent = fmt.contains('%');
    let scaled = if is_percent { n * 100.0 } else { *n };
    let decimals = fmt
        .split('.')
        .nth(1)
        .map(|dec| dec.chars().filter(|&c| c == '0' || c == '#').count())
        .unwrap_or(0);
    let raw = format!("{scaled:.decimals$}");
    let with_commas = if fmt.contains(',') {
        let mut parts = raw.split('.');
        let int_part = parts.next().unwrap_or("");
        let frac_part = parts.next();
        let neg = int_part.starts_with('-');
        let digits = int_part.trim_start_matches('-');
        let mut out = String::new();
        for (i, ch) in digits.chars().rev().enumerate() {
            if i > 0 && i % 3 == 0 {
                out.push(',');
            }
            out.push(ch);
        }
        let rev: String = out.chars().rev().collect();
        match frac_part {
            Some(f) => format!("{}{rev}.{f}", if neg { "-" } else { "" }),
            None => format!("{}{rev}", if neg { "-" } else { "" }),
        }
    } else {
        raw
    };
    if is_percent {
        format!("{with_commas}%")
    } else {
        with_commas
    }
}

/// 将单格或区域跨表引用（如 `Sheet2!A1`、`'收入表'!B2:B4`）展开为等价字面量，供求值器在多表上下文中确定性求值。
pub(crate) fn expand_cross_sheet_refs(
    formula: &str,
    other_sheets: &HashMap<String, HashMap<(u32, u32), XlsxCell>>,
) -> String {
    if !formula.contains('!') || other_sheets.is_empty() {
        return formula.to_string();
    }
    let chars: Vec<char> = formula.chars().collect();
    let mut out = String::with_capacity(formula.len() + 32);
    let mut i = 0usize;
    let mut in_str = false;

    while i < chars.len() {
        let ch = chars[i];
        if ch == '"' {
            in_str = !in_str;
            out.push(ch);
            i += 1;
            continue;
        }
        if in_str {
            out.push(ch);
            i += 1;
            continue;
        }

        // 尝试匹配 `'Sheet Name'!Ref` 或 `SheetName!Ref`
        let start_i = i;
        let sheet_name_opt: Option<(String, usize)> = if ch == '\'' {
            let mut j = i + 1;
            let mut name = String::new();
            while j < chars.len() {
                if chars[j] == '\'' {
                    if j + 1 < chars.len() && chars[j + 1] == '\'' {
                        name.push('\'');
                        j += 2;
                    } else {
                        j += 1;
                        break;
                    }
                } else {
                    name.push(chars[j]);
                    j += 1;
                }
            }
            if j < chars.len() && chars[j] == '!' {
                Some((name, j + 1))
            } else {
                None
            }
        } else if ch.is_alphabetic() || ch == '_' || !ch.is_ascii() {
            let mut j = i;
            let mut name = String::new();
            while j < chars.len()
                && (chars[j].is_alphanumeric() || chars[j] == '_' || !chars[j].is_ascii())
            {
                name.push(chars[j]);
                j += 1;
            }
            if j < chars.len() && chars[j] == '!' {
                Some((name, j + 1))
            } else {
                None
            }
        } else {
            None
        };

        if let Some((sheet_name, after_bang)) = sheet_name_opt {
            let target_map = other_sheets.get(&sheet_name).or_else(|| {
                other_sheets
                    .iter()
                    .find(|(name, _)| name.eq_ignore_ascii_case(&sheet_name))
                    .map(|(_, map)| map)
            });
            if let Some(target_map) = target_map {
                let mut k = after_bang;
                let mut ref_buf = String::new();
                while k < chars.len()
                    && (chars[k].is_ascii_alphanumeric() || chars[k] == '$' || chars[k] == ':')
                {
                    ref_buf.push(chars[k]);
                    k += 1;
                }
                let val_to_lit = |v: &XlsxCellValue| -> String {
                    match v {
                        XlsxCellValue::Number(n) => format!("{n}"),
                        XlsxCellValue::Bool(b) => if *b { "TRUE".into() } else { "FALSE".into() },
                        XlsxCellValue::Text(s) => format!("\"{}\"", s.replace('"', "\"\"")),
                        XlsxCellValue::Empty => "0".into(),
                        XlsxCellValue::Error(e) => e.clone(),
                    }
                };
                if let Some((lhs, rhs)) = ref_buf.split_once(':') {
                    if let (Some((r0, c0)), Some((r1, c1))) = (
                        parse_a1(&lhs.replace('$', "")),
                        parse_a1(&rhs.replace('$', "")),
                    ) {
                        let (ra, rb) = (r0.min(r1), r0.max(r1));
                        let (ca, cb) = (c0.min(c1), c0.max(c1));
                        if ((rb - ra + 1) as usize) * ((cb - ca + 1) as usize) <= 500 {
                            let mut lits = Vec::new();
                            for r in ra..=rb {
                                for c in ca..=cb {
                                    let v = target_map
                                        .get(&(r, c))
                                        .map(|cell| &cell.value)
                                        .unwrap_or(&XlsxCellValue::Empty);
                                    lits.push(val_to_lit(v));
                                }
                            }
                            out.push_str(&lits.join(","));
                            i = k;
                            continue;
                        }
                    }
                } else if let Some((r, c)) = parse_a1(&ref_buf.replace('$', "")) {
                    let v = target_map
                        .get(&(r, c))
                        .map(|cell| &cell.value)
                        .unwrap_or(&XlsxCellValue::Empty);
                    out.push_str(&val_to_lit(v));
                    i = k;
                    continue;
                }
            }
        }
        out.push(chars[start_i]);
        i = start_i + 1;
    }
    out
}

fn quote_sheet_name_for_formula(name: &str) -> String {
    let needs_quote = name.is_empty()
        || name
            .chars()
            .next()
            .map(|ch| ch.is_ascii_digit())
            .unwrap_or(true)
        || !name
            .chars()
            .all(|ch| ch.is_alphanumeric() || ch == '_' || ch == '.');
    if needs_quote {
        format!("'{}'", name.replace('\'', "''"))
    } else {
        name.to_string()
    }
}

/// 把公式中指向 `old_name` 的跨表引用前缀替换为 `replacement`（新工作表名或 `#REF!`）。
/// 仅处理 `Sheet1!A1` / `'带 空格'!B2:D10` 这类限定引用，跳过字符串字面量。
/**
 * @GOV
 * codes:    BR-DOC-DATA-004-EFFECT-DOC-DOC-CONVERT-322
 * type:     EFFECT
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-004
 * boundary: in=FormulaTextOldSheetNameAndReplacement | out=FormulaTextWithRewrittenSheetQualifier | effect=none | does_not=rewriteStringLiteralsOrUnrelatedSheets
 */
pub fn replace_cross_sheet_name_in_formula(
    formula: &str,
    old_name: &str,
    replacement: &str,
) -> Option<String> {
    if !formula.contains('!') {
        return None;
    }
    let target_lower = old_name.to_lowercase();
    let replacement_prefix = if replacement == "#REF!" {
        "#REF!".to_string()
    } else {
        format!("{}!", quote_sheet_name_for_formula(replacement))
    };
    let chars: Vec<char> = formula.chars().collect();
    let mut out = String::with_capacity(formula.len() + 16);
    let mut i = 0usize;
    let mut in_str = false;
    let mut changed = false;
    while i < chars.len() {
        if chars[i] == '"' {
            in_str = !in_str;
            out.push('"');
            i += 1;
            continue;
        }
        if in_str {
            out.push(chars[i]);
            i += 1;
            continue;
        }
        let start = i;
        let mut parsed: Option<(String, usize)> = None;
        if chars[i] == '\'' {
            let mut j = i + 1;
            let mut name = String::new();
            let mut closed = false;
            while j < chars.len() {
                if chars[j] == '\'' {
                    if j + 1 < chars.len() && chars[j + 1] == '\'' {
                        name.push('\'');
                        j += 2;
                    } else {
                        closed = true;
                        j += 1;
                        break;
                    }
                } else {
                    name.push(chars[j]);
                    j += 1;
                }
            }
            if closed && j < chars.len() && chars[j] == '!' {
                parsed = Some((name, j + 1));
            }
        } else if chars[i].is_alphabetic() || chars[i] == '_' || !chars[i].is_ascii() {
            let prev_ok = i == 0
                || !(chars[i - 1].is_alphanumeric()
                    || chars[i - 1] == '_'
                    || chars[i - 1] == '.');
            if prev_ok {
                let mut j = i;
                while j < chars.len()
                    && (chars[j].is_alphanumeric()
                        || chars[j] == '_'
                        || chars[j] == '.'
                        || !chars[j].is_ascii())
                {
                    j += 1;
                }
                if j < chars.len() && chars[j] == '!' {
                    let name: String = chars[i..j].iter().collect();
                    parsed = Some((name, j + 1));
                }
            }
        }
        if let Some((name, after_bang)) = parsed {
            if name.to_lowercase() == target_lower {
                out.push_str(&replacement_prefix);
                i = after_bang;
                changed = true;
                continue;
            }
        }
        out.push(chars[start]);
        i = start + 1;
    }
    changed.then_some(out)
}

/// 跨表联动移位：当 `target_sheet_name` 插入或删除行/列时，重写其他工作表公式中指向该表的 `SheetA!B3` / `'表名'!E6` 引用。
pub fn shift_cross_sheet_formula_for_row_col_edit(
    formula: &str,
    target_sheet_name: &str,
    is_row: bool,
    at_index: u32,
    delta: i32,
) -> String {
    if delta == 0 || !formula.contains('!') {
        return formula.to_string();
    }
    let target_lower = target_sheet_name.to_lowercase();
    let chars: Vec<char> = formula.chars().collect();
    let mut out = String::with_capacity(formula.len() + 16);
    let mut i = 0usize;
    let mut in_str = false;

    while i < chars.len() {
        if chars[i] == '"' {
            in_str = !in_str;
            out.push('"');
            i += 1;
            continue;
        }
        if in_str {
            out.push(chars[i]);
            i += 1;
            continue;
        }
        // 解析 Sheet! 或 'Sheet Name'!
        let start_i = i;
        let mut parsed_sheet: Option<(String, usize)> = None;
        if chars[i] == '\'' {
            let mut j = i + 1;
            let mut sname = String::new();
            while j < chars.len() {
                if chars[j] == '\'' {
                    if j + 1 < chars.len() && chars[j + 1] == '\'' {
                        sname.push('\'');
                        j += 2;
                        continue;
                    }
                    j += 1;
                    break;
                }
                sname.push(chars[j]);
                j += 1;
            }
            if j < chars.len() && chars[j] == '!' {
                parsed_sheet = Some((sname, j + 1));
            }
        } else if chars[i].is_alphabetic() || chars[i] == '_' || !chars[i].is_ascii() {
            let prev_ok = i == 0 || !(chars[i - 1].is_alphanumeric() || chars[i - 1] == '_');
            if prev_ok {
                let mut j = i;
                while j < chars.len() && (chars[j].is_alphanumeric() || chars[j] == '_' || !chars[j].is_ascii()) {
                    j += 1;
                }
                if j < chars.len() && chars[j] == '!' {
                    let sname: String = chars[i..j].iter().collect();
                    parsed_sheet = Some((sname, j + 1));
                }
            }
        }

        if let Some((sname, after_bang)) = parsed_sheet {
            if sname.to_lowercase() == target_lower {
                // 提取紧随 `!` 后的单格或区域（如 A1 或 $B$2:$E$6）并复用单表移位逻辑
                let mut k = after_bang;
                while k < chars.len()
                    && (chars[k].is_ascii_alphanumeric() || chars[k] == '$' || chars[k] == ':')
                {
                    k += 1;
                }
                let ref_slice: String = chars[after_bang..k].iter().collect();
                let shifted_ref = shift_formula_for_row_col_edit(&ref_slice, is_row, at_index, delta);
                for ch in &chars[start_i..after_bang] {
                    out.push(*ch);
                }
                out.push_str(&shifted_ref);
                i = k;
                continue;
            }
        }
        out.push(chars[start_i]);
        i = start_i + 1;
    }
    out
}

/// 在插入或删除行/列时自动重写公式中的单元格引用（保持 `$` 绝对锁与字符串字面量不被破坏；被删除的引用标为 `#REF!`）。
pub fn shift_formula_for_row_col_edit(
    formula: &str,
    is_row: bool,
    at_index: u32,
    delta: i32,
) -> String {
    if delta == 0 {
        return formula.to_string();
    }
    let chars: Vec<char> = formula.chars().collect();
    let mut out = String::with_capacity(formula.len() + 8);
    let mut i = 0usize;
    let mut in_str = false;

    while i < chars.len() {
        let ch = chars[i];
        if ch == '"' {
            in_str = !in_str;
            out.push(ch);
            i += 1;
            continue;
        }
        if in_str {
            out.push(ch);
            i += 1;
            continue;
        }
        // 识别单元格坐标：前驱不能是字母/数字/下划线/叹号（跨表引用不移位目标表坐标）
        let prev_ok = i == 0
            || !(chars[i - 1].is_ascii_alphanumeric()
                || chars[i - 1] == '_'
                || chars[i - 1] == '!');
        if prev_ok && (ch == '$' || ch.is_ascii_alphabetic()) {
            let mut j = i;
            let col_abs = if j < chars.len() && chars[j] == '$' {
                j += 1;
                true
            } else {
                false
            };
            let col_start = j;
            while j < chars.len() && chars[j].is_ascii_alphabetic() {
                j += 1;
            }
            let col_end = j;
            let row_abs = if j < chars.len() && chars[j] == '$' {
                j += 1;
                true
            } else {
                false
            };
            let row_start = j;
            while j < chars.len() && chars[j].is_ascii_digit() {
                j += 1;
            }
            let row_end = j;
            let next_ok = j >= chars.len()
                || !(chars[j].is_ascii_alphanumeric()
                    || chars[j] == '_'
                    || chars[j] == '('
                    || chars[j] == '!');
            if col_end > col_start && row_end > row_start && next_ok {
                let col_str: String = chars[col_start..col_end].iter().collect();
                let row_str: String = chars[row_start..row_end].iter().collect();
                if let Some((row0, col0)) = parse_a1(&format!("{col_str}{row_str}")) {
                    let mut next_r = row0 as i64;
                    let mut next_c = col0 as i64;
                    let mut broken = false;
                    if is_row {
                        if delta > 0 && row0 >= at_index {
                            next_r += delta as i64;
                        } else if delta < 0 {
                            let del_end = at_index as i64 + (-delta) as i64;
                            if (row0 as i64) >= at_index as i64 && (row0 as i64) < del_end {
                                broken = true;
                            } else if (row0 as i64) >= del_end {
                                next_r += delta as i64;
                            }
                        }
                    } else if delta > 0 && col0 >= at_index {
                        next_c += delta as i64;
                    } else if delta < 0 {
                        let del_end = at_index as i64 + (-delta) as i64;
                        if (col0 as i64) >= at_index as i64 && (col0 as i64) < del_end {
                            broken = true;
                        } else if (col0 as i64) >= del_end {
                            next_c += delta as i64;
                        }
                    }
                    if broken || next_r < 0 || next_c < 0 {
                        out.push_str("#REF!");
                    } else {
                        let c_letters = crate::doc::native_xlsx::col_to_letters(next_c as u32);
                        if col_abs {
                            out.push('$');
                        }
                        out.push_str(&c_letters);
                        if row_abs {
                            out.push('$');
                        }
                        out.push_str(&(next_r + 1).to_string());
                    }
                    i = j;
                    continue;
                }
            }
        }
        out.push(ch);
        i += 1;
    }
    out
}

/// 整行移动（排序、剪切/粘贴）时平移公式中的相对行引用（BR-ED-DATA-011）。
///
/// 与插入/删除行的 `shift_formula_for_row_col_edit` 语义不同：行移动是「整体搬运」，
/// 因此所有**未被 `$` 锁定**的行号都按移动偏移整体平移，而不是只处理插入点之后的行。
/// - 字符串字面量内的内容不改写；
/// - 列号与列锁（`$A`）保持不变；
/// - 跨表引用 `Sheet2!A1`、`'Sheet 2'!A1:B5` 的目标行号同样按相对引用平移；
/// - 平移后行号越界（< 1 或超过 Excel 行上限）时写成 `#REF!`。
pub fn shift_formula_rows_for_move(formula: &str, delta_row: i32) -> String {
    if delta_row == 0 {
        return formula.to_string();
    }
    let chars: Vec<char> = formula.chars().collect();
    let mut out = String::with_capacity(formula.len() + 8);
    let mut i = 0usize;
    let mut in_str = false;

    while i < chars.len() {
        let ch = chars[i];
        if ch == '"' {
            in_str = !in_str;
            out.push(ch);
            i += 1;
            continue;
        }
        if in_str {
            out.push(ch);
            i += 1;
            continue;
        }
        // 前驱不能是字母/数字/下划线；允许 `!`（跨表目标坐标）与 `:`（区域端点）。
        let prev_ok = i == 0 || !(chars[i - 1].is_ascii_alphanumeric() || chars[i - 1] == '_');
        if prev_ok && (ch == '$' || ch.is_ascii_alphabetic()) {
            let mut j = i;
            let col_abs = if j < chars.len() && chars[j] == '$' {
                j += 1;
                true
            } else {
                false
            };
            let col_start = j;
            while j < chars.len() && chars[j].is_ascii_alphabetic() {
                j += 1;
            }
            let col_end = j;
            let row_abs = if j < chars.len() && chars[j] == '$' {
                j += 1;
                true
            } else {
                false
            };
            let row_start = j;
            while j < chars.len() && chars[j].is_ascii_digit() {
                j += 1;
            }
            let row_end = j;
            let next_ok = j >= chars.len()
                || !(chars[j].is_ascii_alphanumeric() || chars[j] == '_' || chars[j] == '(');
            if col_end > col_start && row_end > row_start && next_ok {
                let col_str: String = chars[col_start..col_end].iter().collect();
                let row_str: String = chars[row_start..row_end].iter().collect();
                if let Some((row0, _col0)) = parse_a1(&format!("{col_str}{row_str}")) {
                    if row_abs {
                        // 绝对行锁定：原样输出，仅补回 `$` 前缀。
                        if col_abs {
                            out.push('$');
                        }
                        out.push_str(&col_str);
                        out.push('$');
                        out.push_str(&row_str);
                    } else {
                        let next_row = row0 as i64 + delta_row as i64;
                        if next_row < 0 || next_row >= MAX_XLSX_ROWS as i64 {
                            out.push_str("#REF!");
                        } else {
                            if col_abs {
                                out.push('$');
                            }
                            out.push_str(&col_str);
                            out.push_str(&(next_row + 1).to_string());
                        }
                    }
                    i = j;
                    continue;
                }
            }
        }
        out.push(ch);
        i += 1;
    }
    out
}

/// 在多工作表上下文中执行公式求值（支持 `Sheet2!A1` / `'Sheet 2'!A1:B5` 跨表引用）。
pub fn evaluate_sheet_cells_with_workbook(
    cells: &mut HashMap<(u32, u32), XlsxCell>,
    other_sheets: &HashMap<String, HashMap<(u32, u32), XlsxCell>>,
) {
    if !other_sheets.is_empty() {
        let mut orig_formulas: HashMap<(u32, u32), String> = HashMap::new();
        for (&coord, cell) in cells.iter_mut() {
            if let Some(ref f) = cell.formula {
                if f.contains('!') {
                    let expanded = expand_cross_sheet_refs(f, other_sheets);
                    if expanded != *f {
                        orig_formulas.insert(coord, f.clone());
                        cell.formula = Some(expanded);
                    }
                }
            }
        }
        evaluate_sheet_cells(cells);
        for (coord, orig) in orig_formulas {
            if let Some(cell) = cells.get_mut(&coord) {
                cell.formula = Some(orig);
            }
        }
    } else {
        evaluate_sheet_cells(cells);
    }
}

/// S4 · 工作表级公式 DAG 依赖图（支持下游拓扑排序与增量重算）。
#[derive(Debug, Default, Clone)]
pub struct FormulaDepGraph {
    /// `cell -> 所依赖的上游单元格集合`
    pub deps: HashMap<(u32, u32), Vec<(u32, u32)>>,
    /// `cell -> 依赖它的下游公式单元格集合`
    pub dependents: HashMap<(u32, u32), Vec<(u32, u32)>>,
}

fn collect_ast_refs(expr: &Expr, out: &mut Vec<(u32, u32)>) {
    match expr {
        Expr::Val(_) => {}
        Expr::CellRef(r, c) => out.push((*r, *c)),
        Expr::RangeRef((r0, c0), (r1, c1)) => {
            let (ra, rb) = ((*r0).min(*r1), (*r0).max(*r1));
            let (ca, cb) = ((*c0).min(*c1), (*c0).max(*c1));
            if ((rb - ra + 1) as usize) * ((cb - ca + 1) as usize) <= 5_000 {
                for r in ra..=rb {
                    for c in ca..=cb {
                        out.push((r, c));
                    }
                }
            }
        }
        Expr::UnaryNeg(inner) | Expr::Percent(inner) => collect_ast_refs(inner, out),
        Expr::Binary(_, l, r) => {
            collect_ast_refs(l, out);
            collect_ast_refs(r, out);
        }
        Expr::FuncCall(_, args) => {
            for a in args {
                collect_ast_refs(a, out);
            }
        }
    }
}

impl FormulaDepGraph {
    pub fn build(cells: &HashMap<(u32, u32), XlsxCell>) -> Self {
        let mut graph = Self::default();
        for (&coord, cell) in cells {
            let Some(ref formula) = cell.formula else {
                continue;
            };
            let Ok(tokens) = tokenize(formula) else {
                continue;
            };
            let mut parser = Parser { tokens: &tokens, pos: 0 };
            let Ok(ast) = parser.parse_comparison() else {
                continue;
            };
            let mut refs = Vec::new();
            collect_ast_refs(&ast, &mut refs);
            refs.sort_unstable();
            refs.dedup();
            for &dep in &refs {
                graph.dependents.entry(dep).or_default().push(coord);
            }
            graph.deps.insert(coord, refs);
        }
        graph
    }

    /// 计算受 `changed` 影响的下游公式单元格的拓扑重算顺序（仅覆盖受影响子图）。
    pub fn downstream_topo_order(&self, changed: &[(u32, u32)]) -> Vec<(u32, u32)> {
        let mut reachable: HashSet<(u32, u32)> = HashSet::new();
        let mut queue: std::collections::VecDeque<(u32, u32)> = std::collections::VecDeque::new();
        for &c in changed {
            if let Some(ds) = self.dependents.get(&c) {
                for &d in ds {
                    if reachable.insert(d) {
                        queue.push_back(d);
                    }
                }
            }
        }
        while let Some(cur) = queue.pop_front() {
            if let Some(ds) = self.dependents.get(&cur) {
                for &d in ds {
                    if reachable.insert(d) {
                        queue.push_back(d);
                    }
                }
            }
        }
        if reachable.is_empty() {
            return Vec::new();
        }
        // Kahn 拓扑排序（环节点留在末尾由 eval_cell_recursive 检测 #CYCLE!）
        let mut indegree: HashMap<(u32, u32), usize> = HashMap::new();
        for &n in &reachable {
            let deg = self
                .deps
                .get(&n)
                .map(|ds| ds.iter().filter(|d| reachable.contains(d)).count())
                .unwrap_or(0);
            indegree.insert(n, deg);
        }
        let mut ready: std::collections::VecDeque<(u32, u32)> = indegree
            .iter()
            .filter(|(_, &deg)| deg == 0)
            .map(|(&k, _)| k)
            .collect();
        let mut order = Vec::with_capacity(reachable.len());
        while let Some(u) = ready.pop_front() {
            order.push(u);
            if let Some(ds) = self.dependents.get(&u) {
                for &v in ds {
                    if let Some(deg) = indegree.get_mut(&v) {
                        *deg = deg.saturating_sub(1);
                        if *deg == 0 {
                            ready.push_back(v);
                        }
                    }
                }
            }
        }
        // 补入任何位于循环引用中的可达节点以便标记 #CYCLE!
        for n in reachable {
            if !order.contains(&n) {
                order.push(n);
            }
        }
        order
    }
}

/// 工作簿级单元格坐标：`(sheet_id, row, col)` 是跨表公式依赖图的唯一节点标识。
#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct WorkbookCellCoord {
    pub sheet_id: String,
    pub row: u32,
    pub col: u32,
}

fn is_sheet_name_start(ch: char) -> bool {
    ch.is_alphabetic() || ch == '_' || !ch.is_ascii()
}

fn is_sheet_name_char(ch: char) -> bool {
    ch.is_alphanumeric() || ch == '_' || ch == '.' || !ch.is_ascii()
}

/// 解析 A1 引用片段（允许 `$`），校验 Excel 行列上限。
fn parse_ref_token(token: &str) -> Option<(u32, u32)> {
    let cleaned = token.replace('$', "");
    if cleaned.is_empty() {
        return None;
    }
    let split = cleaned.find(|ch: char| ch.is_ascii_digit())?;
    let (col_part, row_part) = cleaned.split_at(split);
    if col_part.is_empty() || col_part.len() > 3 || !col_part.chars().all(|ch| ch.is_ascii_alphabetic()) {
        return None;
    }
    if row_part.is_empty() || row_part.len() > 7 || !row_part.chars().all(|ch| ch.is_ascii_digit()) {
        return None;
    }
    let col = col_part
        .chars()
        .fold(0u32, |acc, ch| acc * 26 + (ch.to_ascii_uppercase() as u32 - 64))
        .saturating_sub(1);
    let row = row_part.parse::<u32>().ok()?.saturating_sub(1);
    if col >= 16_384 || row >= 1_048_576 {
        return None;
    }
    Some((row, col))
}

/// 从公式文本提取工作簿引用（不执行公式语义，仅用于依赖图）：
/// - 支持 `Sheet2!A1`、`'带空格表名'!B2:D10`、同表 `A1` / `A1:B2`；
/// - 跳过字符串字面量与函数名（如 `LOG10(`）；
/// - 区域展开上限 5000 格，避免超大 range 撑爆依赖图。
/**
 * @GOV
 * codes:    BR-DOC-DATA-004-QUERY-DOC-DOC-CONVERT-320
 * type:     QUERY
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-004
 * boundary: in=FormulaTextAndWorkbookSheetNames | out=WorkbookQualifiedCellReferences | effect=none | does_not=evaluateFormulaOrMutateCells
 */
pub fn collect_workbook_refs(formula: &str) -> Vec<(Option<String>, u32, u32)> {
    let chars: Vec<char> = formula.chars().collect();
    let mut out = Vec::new();
    let mut i = 0usize;
    let mut in_str = false;
    while i < chars.len() {
        let ch = chars[i];
        if ch == '"' {
            in_str = !in_str;
            i += 1;
            continue;
        }
        if in_str {
            i += 1;
            continue;
        }

        let sheet_name: Option<String>;
        let ref_start: usize;
        if ch == '\'' {
            let mut k = i + 1;
            let mut name = String::new();
            let mut closed = false;
            while k < chars.len() {
                if chars[k] == '\'' {
                    if k + 1 < chars.len() && chars[k + 1] == '\'' {
                        name.push('\'');
                        k += 2;
                    } else {
                        closed = true;
                        k += 1;
                        break;
                    }
                } else {
                    name.push(chars[k]);
                    k += 1;
                }
            }
            if closed && k < chars.len() && chars[k] == '!' {
                sheet_name = Some(name);
                ref_start = k + 1;
            } else {
                i += 1;
                continue;
            }
        } else if is_sheet_name_start(ch) {
            let mut k = i;
            let mut token = String::new();
            while k < chars.len() && is_sheet_name_char(chars[k]) {
                token.push(chars[k]);
                k += 1;
            }
            if k < chars.len() && chars[k] == '!' {
                sheet_name = Some(token);
                ref_start = k + 1;
            } else if k < chars.len() && chars[k] == '(' {
                // 函数名，不是单元格引用。
                i = k;
                continue;
            } else {
                // 裸引用或裸区域。
                let mut end = k;
                if end < chars.len() && chars[end] == ':' {
                    let mut m = end + 1;
                    while m < chars.len()
                        && (chars[m].is_ascii_alphanumeric() || chars[m] == '$')
                    {
                        m += 1;
                    }
                    end = m;
                }
                let mut ref_text: String = chars[i..end].iter().collect();
                if let Some((lhs, rhs)) = ref_text.split_once(':') {
                    if let (Some((r0, c0)), Some((r1, c1))) =
                        (parse_ref_token(lhs), parse_ref_token(rhs))
                    {
                        expand_ref_rect(r0, c0, r1, c1, &mut out, None);
                    }
                } else if let Some((row, col)) = parse_ref_token(&ref_text) {
                    out.push((None, row, col));
                }
                ref_text.clear();
                i = end.max(i + 1);
                continue;
            }
        } else {
            i += 1;
            continue;
        }

        // 解析 `Sheet!` 后的引用（单元格或区域）。
        let mut end = ref_start;
        while end < chars.len()
            && (chars[end].is_ascii_alphanumeric() || chars[end] == '$' || chars[end] == ':')
        {
            end += 1;
        }
        if end == ref_start {
            i = ref_start.max(i + 1);
            continue;
        }
        let ref_text: String = chars[ref_start..end].iter().collect();
        if let Some((lhs, rhs)) = ref_text.split_once(':') {
            if let (Some((r0, c0)), Some((r1, c1))) =
                (parse_ref_token(lhs), parse_ref_token(rhs))
            {
                expand_ref_rect(
                    r0,
                    c0,
                    r1,
                    c1,
                    &mut out,
                    sheet_name.clone(),
                );
            }
        } else if let Some((row, col)) = parse_ref_token(&ref_text) {
            out.push((sheet_name.clone(), row, col));
        }
        i = end.max(i + 1);
    }
    out.sort();
    out.dedup();
    out
}

fn expand_ref_rect(
    r0: u32,
    c0: u32,
    r1: u32,
    c1: u32,
    out: &mut Vec<(Option<String>, u32, u32)>,
    sheet: Option<String>,
) {
    let (ra, rb) = (r0.min(r1), r0.max(r1));
    let (ca, cb) = (c0.min(c1), c0.max(c1));
    if ((rb - ra + 1) as usize).saturating_mul((cb - ca + 1) as usize) > 5_000 {
        return;
    }
    for row in ra..=rb {
        for col in ca..=cb {
            out.push((sheet.clone(), row, col));
        }
    }
}

/// 工作簿级公式依赖图（跨工作表）。
#[derive(Debug, Default, Clone)]
/**
 * @GOV
 * codes:    BR-DOC-DATA-004-RB-DOC-DOC-CONVERT-321
 * type:     RB
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-004
 * boundary: in=WorkbookSheetCellMaps | out=WorkbookDependencyGraphTopoOrderAndCycleSet | effect=none | does_not=mutateCellsOrWriteWorkbook
 */
pub struct WorkbookDepGraph {
    pub deps: HashMap<WorkbookCellCoord, Vec<WorkbookCellCoord>>,
    pub dependents: HashMap<WorkbookCellCoord, Vec<WorkbookCellCoord>>,
    /// 引用了不存在工作表的公式单元格（删除工作表后应标记为 `#REF!`）。
    pub broken: Vec<WorkbookCellCoord>,
}

impl WorkbookDepGraph {
    pub fn build(sheets: &[(String, String, &HashMap<(u32, u32), XlsxCell>)]) -> Self {
        let mut graph = Self::default();
        let id_by_name: HashMap<String, String> = sheets
            .iter()
            .map(|(id, name, _)| (name.to_lowercase(), id.clone()))
            .collect();
        for (sheet_id, _name, cells) in sheets {
            for (&(row, col), cell) in cells.iter() {
                let Some(formula) = cell.formula.as_deref() else {
                    continue;
                };
                let coord = WorkbookCellCoord {
                    sheet_id: sheet_id.clone(),
                    row,
                    col,
                };
                graph.deps.entry(coord.clone()).or_default();
                for (target_sheet_name, target_row, target_col) in
                    collect_workbook_refs(formula)
                {
                    let target_sheet_id = match target_sheet_name {
                        Some(name) => {
                            let resolved = id_by_name.get(&name.to_lowercase()).cloned();
                            if resolved.is_none() {
                                graph.broken.push(coord.clone());
                            }
                            resolved
                        }
                        None => Some(sheet_id.clone()),
                    };
                    let Some(target_sheet_id) = target_sheet_id else {
                        continue;
                    };
                    let target = WorkbookCellCoord {
                        sheet_id: target_sheet_id,
                        row: target_row,
                        col: target_col,
                    };
                    graph
                        .deps
                        .entry(coord.clone())
                        .or_default()
                        .push(target.clone());
                    graph
                        .dependents
                        .entry(target)
                        .or_default()
                        .push(coord.clone());
                }
            }
        }
        for deps in graph.deps.values_mut() {
            deps.sort();
            deps.dedup();
        }
        for dependents in graph.dependents.values_mut() {
            dependents.sort();
            dependents.dedup();
        }
        graph
    }

    /// 返回 `(可拓扑排序的受影响节点, 环/环下游节点)`；环节点不得进入求值顺序。
    pub fn downstream_topo_order(
        &self,
        changed: &[WorkbookCellCoord],
    ) -> (Vec<WorkbookCellCoord>, Vec<WorkbookCellCoord>) {
        let mut reachable: HashSet<WorkbookCellCoord> = HashSet::new();
        let mut queue: std::collections::VecDeque<WorkbookCellCoord> =
            std::collections::VecDeque::new();
        for coord in changed {
            if let Some(dependents) = self.dependents.get(coord) {
                for dependent in dependents {
                    if reachable.insert(dependent.clone()) {
                        queue.push_back(dependent.clone());
                    }
                }
            }
        }
        while let Some(current) = queue.pop_front() {
            if let Some(dependents) = self.dependents.get(&current) {
                for dependent in dependents {
                    if reachable.insert(dependent.clone()) {
                        queue.push_back(dependent.clone());
                    }
                }
            }
        }
        if reachable.is_empty() {
            return (Vec::new(), Vec::new());
        }
        let mut indegree: HashMap<WorkbookCellCoord, usize> = HashMap::new();
        for node in &reachable {
            let degree = self
                .deps
                .get(node)
                .map(|deps| deps.iter().filter(|dep| reachable.contains(*dep)).count())
                .unwrap_or(0);
            indegree.insert(node.clone(), degree);
        }
        let mut ready: Vec<WorkbookCellCoord> = indegree
            .iter()
            .filter(|(_, degree)| **degree == 0)
            .map(|(node, _)| node.clone())
            .collect();
        ready.sort();
        let mut order = Vec::with_capacity(reachable.len());
        let mut cursor = 0usize;
        while cursor < ready.len() {
            let node = ready[cursor].clone();
            cursor += 1;
            order.push(node.clone());
            if let Some(dependents) = self.dependents.get(&node) {
                let mut newly_ready = Vec::new();
                for dependent in dependents {
                    if let Some(degree) = indegree.get_mut(dependent) {
                        *degree = degree.saturating_sub(1);
                        if *degree == 0 {
                            newly_ready.push(dependent.clone());
                        }
                    }
                }
                newly_ready.sort();
                ready.extend(newly_ready);
            }
        }
        let ordered_set: HashSet<WorkbookCellCoord> = order.iter().cloned().collect();
        let mut cyclic: Vec<WorkbookCellCoord> = reachable
            .into_iter()
            .filter(|node| !ordered_set.contains(node))
            .collect();
        cyclic.sort();
        (order, cyclic)
    }
}

/// S4 · 基于 DAG 依赖图的增量下游重算：仅重算 `changed` 的拓扑下游公式节点，不重算无关公式。
pub fn recalculate_dependents(
    cells: &mut HashMap<(u32, u32), XlsxCell>,
    changed: &[(u32, u32)],
) -> Vec<(u32, u32)> {
    let graph = FormulaDepGraph::build(cells);
    let targets = graph.downstream_topo_order(changed);
    if targets.is_empty() {
        return Vec::new();
    }
    let snapshot = cells.clone();
    let mut memo: HashMap<(u32, u32), FormulaEvalOutcome> = HashMap::new();
    let mut visiting: HashSet<(u32, u32)> = HashSet::new();
    for &coord in &targets {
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
                FormulaEvalOutcome::Unsupported(_) => {}
            }
        }
    }
    targets
}

/// 仅对指定坐标中的公式单元格求值（供「本次直接修改的公式格」纳入增量重算）。
/// 下游依赖由 `recalculate_dependents` 负责；本函数只补齐直接修改格自身的显示值。
pub(crate) fn evaluate_cells_at(
    cells: &mut HashMap<(u32, u32), XlsxCell>,
    coords: &[(u32, u32)],
) -> Vec<(u32, u32)> {
    if coords.is_empty() {
        return Vec::new();
    }
    let snapshot = cells.clone();
    let mut memo: HashMap<(u32, u32), FormulaEvalOutcome> = HashMap::new();
    let mut visiting: HashSet<(u32, u32)> = HashSet::new();
    let mut evaluated = Vec::new();
    for &coord in coords {
        if cells.get(&coord).and_then(|c| c.formula.as_deref()).is_none() {
            continue;
        }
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
                FormulaEvalOutcome::Unsupported(_) => {}
            }
            evaluated.push(coord);
        }
    }
    evaluated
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

    // covers: BR-DOC-DATA-004
    #[test]
    fn evaluates_s2_new_functions_cross_sheet_and_ref_shift() {
        let mut cells: HashMap<(u32, u32), XlsxCell> = HashMap::new();
        cells.insert((0, 0), mk_num(0, 0, 100.0));
        cells.insert((1, 0), mk_num(1, 0, 250.0));
        cells.insert((2, 0), mk_num(2, 0, 150.0));

        // RANK / TEXT / EOMONTH / DATEDIF / NETWORKDAYS / TODAY
        cells.insert((0, 1), mk_formula(0, 1, "RANK(150,A1:A3)"));
        cells.insert((1, 1), mk_formula(1, 1, "TEXT(1234.5,\"#,##0.00\")"));
        cells.insert((2, 1), mk_formula(2, 1, "DAY(EOMONTH(DATE(2026,2,10),0))"));
        cells.insert((3, 1), mk_formula(3, 1, "DATEDIF(DATE(2026,1,1),DATE(2026,1,11),\"D\")"));
        cells.insert((4, 1), mk_formula(4, 1, "NETWORKDAYS(DATE(2026,1,5),DATE(2026,1,11))"));
        cells.insert((5, 1), mk_formula(5, 1, "TODAY()>40000"));

        // 跨工作表引用：Sheet2!A1 + '收入表'!A1:A2
        cells.insert((6, 1), mk_formula(6, 1, "Sheet2!A1+SUM('收入表'!A1:A2)"));
        let mut other_sheets: HashMap<String, HashMap<(u32, u32), XlsxCell>> = HashMap::new();
        let mut s2 = HashMap::new();
        s2.insert((0, 0), mk_num(0, 0, 42.0));
        other_sheets.insert("Sheet2".into(), s2);
        let mut rev = HashMap::new();
        rev.insert((0, 0), mk_num(0, 0, 10.0));
        rev.insert((1, 0), mk_num(1, 0, 20.0));
        other_sheets.insert("收入表".into(), rev);

        evaluate_sheet_cells_with_workbook(&mut cells, &other_sheets);

        assert_eq!(cells[&(0, 1)].value, XlsxCellValue::Number(2.0));
        assert_eq!(cells[&(1, 1)].value, XlsxCellValue::Text("1,234.50".into()));
        assert_eq!(cells[&(2, 1)].value, XlsxCellValue::Number(28.0));
        assert_eq!(cells[&(3, 1)].value, XlsxCellValue::Number(10.0));
        assert_eq!(cells[&(4, 1)].value, XlsxCellValue::Number(5.0));
        assert_eq!(cells[&(5, 1)].value, XlsxCellValue::Bool(true));
        assert_eq!(cells[&(6, 1)].value, XlsxCellValue::Number(72.0));
        assert_eq!(
            cells[&(6, 1)].formula.as_deref(),
            Some("Sheet2!A1+SUM('收入表'!A1:A2)")
        );

        // 公式引用移位（插入行 / 删除行触发 #REF! / 插入列）
        assert_eq!(
            shift_formula_for_row_col_edit("SUM(A1:A3)+$B$2", true, 1, 1),
            "SUM(A1:A4)+$B$3"
        );
        assert_eq!(
            shift_formula_for_row_col_edit("A2+B5", true, 1, -1),
            "#REF!+B4"
        );
        assert_eq!(
            shift_formula_for_row_col_edit("SUM(B1:C2)", false, 1, 2),
            "SUM(D1:E2)"
        );

        // S4 · DAG 拓扑增量重算：修改 A1 时仅重算下游 B1 -> C1，不触碰无关公式 D1
        let mut dag_cells: HashMap<(u32, u32), XlsxCell> = HashMap::new();
        dag_cells.insert((0, 0), mk_num(0, 0, 10.0));
        dag_cells.insert((0, 1), mk_formula(0, 1, "A1*2"));
        dag_cells.insert((0, 2), mk_formula(0, 2, "B1+5"));
        dag_cells.insert((0, 3), mk_formula(0, 3, "100+200"));
        evaluate_sheet_cells(&mut dag_cells);
        assert_eq!(dag_cells[&(0, 2)].value, XlsxCellValue::Number(25.0));

        // 仅改 A1 = 30，调用 DAG 增量重算
        dag_cells.get_mut(&(0, 0)).unwrap().value = XlsxCellValue::Number(30.0);
        let recalculated = recalculate_dependents(&mut dag_cells, &[(0, 0)]);
        assert_eq!(recalculated, vec![(0, 1), (0, 2)]);
        assert_eq!(dag_cells[&(0, 1)].value, XlsxCellValue::Number(60.0));
        assert_eq!(dag_cells[&(0, 2)].value, XlsxCellValue::Number(65.0));
    }

    // covers: BR-DOC-DATA-004
    #[test]
    fn evaluates_stage2_financial_statistical_math_text_info_array_and_cross_sheet_shift() {
        let mut cells: HashMap<(u32, u32), XlsxCell> = HashMap::new();
        // A1:A4 现金流（IRR 测试：-1000, 400, 400, 400 -> IRR ≈ 9.701%）
        cells.insert((0, 0), mk_num(0, 0, -1000.0));
        cells.insert((1, 0), mk_num(1, 0, 400.0));
        cells.insert((2, 0), mk_num(2, 0, 400.0));
        cells.insert((3, 0), mk_num(3, 0, 400.0));
        // B1:B4 X序列；C1:C4 Y序列（完全正相关 y = 2x + 1）
        for i in 0..4u32 {
            let x = (i + 1) as f64;
            cells.insert((i, 1), mk_num(i, 1, x));
            cells.insert((i, 2), mk_num(i, 2, 2.0 * x + 1.0));
        }
        // D1:D4 文本去重测试
        cells.insert((0, 3), mk_text(0, 3, "华东"));
        cells.insert((1, 3), mk_text(1, 3, "华北"));
        cells.insert((2, 3), mk_text(2, 3, "华东"));
        cells.insert((3, 3), mk_text(3, 3, "华南"));

        // 财务
        cells.insert((0, 4), mk_formula(0, 4, "ROUND(PMT(0.06/12,12,-12000),2)"));
        cells.insert((1, 4), mk_formula(1, 4, "ROUND(FV(0.05,10,0,-1000),2)"));
        cells.insert((2, 4), mk_formula(2, 4, "SLN(10000,1000,5)"));
        cells.insert((3, 4), mk_formula(3, 4, "ROUND(IRR(A1:A4)*100,2)"));
        // 统计
        cells.insert((4, 4), mk_formula(4, 4, "ROUND(CORREL(B1:B4,C1:C4),4)"));
        cells.insert((5, 4), mk_formula(5, 4, "ROUND(SLOPE(C1:C4,B1:B4),4)"));
        cells.insert((6, 4), mk_formula(6, 4, "PERCENTILE(B1:B4,0.5)"));
        // 数学
        cells.insert((7, 4), mk_formula(7, 4, "FACT(5)+GCD(12,18)+LCM(4,6)"));
        cells.insert((8, 4), mk_formula(8, 4, "MROUND(13,5)+CEILING(12.2,5)+FLOOR(12.8,5)"));
        // 文本 / 信息 / 日期 / 现代数组
        cells.insert((9, 4), mk_formula(9, 4, "TEXTBEFORE(\"a-b-c\",\"-\")&\":\"&TEXTAFTER(\"a-b-c\",\"-\")"));
        cells.insert((10, 4), mk_formula(10, 4, "PROPER(\"hello binder\")"));
        cells.insert((11, 4), mk_formula(11, 4, "IF(AND(ISNUMBER(B1),ISBLANK(Z99)),DAYS(DATE(2026,1,11),DATE(2026,1,1)),0)"));
        cells.insert((12, 4), mk_formula(12, 4, "UNIQUE(D1:D4)"));

        evaluate_sheet_cells(&mut cells);

        assert_eq!(cells[&(0, 4)].value, XlsxCellValue::Number(1032.8));
        assert_eq!(cells[&(1, 4)].value, XlsxCellValue::Number(1628.89));
        assert_eq!(cells[&(2, 4)].value, XlsxCellValue::Number(1800.0));
        assert_eq!(cells[&(3, 4)].value, XlsxCellValue::Number(9.7));
        assert_eq!(cells[&(4, 4)].value, XlsxCellValue::Number(1.0));
        assert_eq!(cells[&(5, 4)].value, XlsxCellValue::Number(2.0));
        assert_eq!(cells[&(6, 4)].value, XlsxCellValue::Number(2.5));
        assert_eq!(cells[&(7, 4)].value, XlsxCellValue::Number(138.0));
        assert_eq!(cells[&(8, 4)].value, XlsxCellValue::Number(40.0));
        assert_eq!(cells[&(9, 4)].value, XlsxCellValue::Text("a:b-c".into()));
        assert_eq!(cells[&(10, 4)].value, XlsxCellValue::Text("Hello Binder".into()));
        assert_eq!(cells[&(11, 4)].value, XlsxCellValue::Number(10.0));
        assert_eq!(cells[&(12, 4)].value, XlsxCellValue::Text("华东, 华北, 华南".into()));

        // 跨工作表公式引用联动移位：只移位目标表 Sheet1 的引用，不动 Sheet2
        assert_eq!(
            shift_cross_sheet_formula_for_row_col_edit(
                "SUM(Sheet1!A1:A3)+'Sheet1'!$B$2+Sheet2!A2",
                "Sheet1",
                true,
                1,
                2
            ),
            "SUM(Sheet1!A1:A5)+'Sheet1'!$B$4+Sheet2!A2"
        );
    }
    // covers: BR-DOC-DATA-004
    #[test]
    fn workbook_graph_links_cross_sheet_chain_and_marks_cycles() {
        let mut s1 = HashMap::new();
        s1.insert((0, 0), mk_num(0, 0, 10.0));
        let mut s2 = HashMap::new();
        s2.insert((0, 1), mk_formula(0, 1, "Sheet1!A1*2"));
        let mut s3 = HashMap::new();
        s3.insert((0, 2), mk_formula(0, 2, "Sheet2!B1+5"));
        let sheets = vec![
            ("1".to_string(), "Sheet1".to_string(), &s1),
            ("2".to_string(), "Sheet2".to_string(), &s2),
            ("3".to_string(), "Sheet3".to_string(), &s3),
        ];
        let graph = WorkbookDepGraph::build(&sheets);
        let changed = vec![WorkbookCellCoord {
            sheet_id: "1".into(),
            row: 0,
            col: 0,
        }];
        let (order, cyclic) = graph.downstream_topo_order(&changed);
        assert!(cyclic.is_empty());
        assert_eq!(
            order,
            vec![
                WorkbookCellCoord { sheet_id: "2".into(), row: 0, col: 1 },
                WorkbookCellCoord { sheet_id: "3".into(), row: 0, col: 2 },
            ]
        );

        let mut c1 = HashMap::new();
        c1.insert((0, 0), mk_formula(0, 0, "Sheet2!A1"));
        let mut c2 = HashMap::new();
        c2.insert((0, 0), mk_formula(0, 0, "Sheet1!A1+1"));
        let cyclic_sheets = vec![
            ("1".to_string(), "Sheet1".to_string(), &c1),
            ("2".to_string(), "Sheet2".to_string(), &c2),
        ];
        let cyclic_graph = WorkbookDepGraph::build(&cyclic_sheets);
        let (_, cyclic_nodes) = cyclic_graph.downstream_topo_order(&[WorkbookCellCoord {
            sheet_id: "1".into(),
            row: 0,
            col: 0,
        }]);
        assert_eq!(cyclic_nodes.len(), 2, "跨表环必须被识别: {cyclic_nodes:?}");
    }

    // covers: BR-DOC-DATA-004
    #[test]
    fn workbook_ref_scanner_handles_quoted_names_dollar_signs_and_ranges() {
        let refs = collect_workbook_refs("SUM('带 空格'!$B$2:$C$3)+Sheet2!A1+A1+LOG10(100)");
        assert!(refs.contains(&(Some("带 空格".into()), 1, 1)));
        assert!(refs.contains(&(Some("带 空格".into()), 1, 2)));
        assert!(refs.contains(&(Some("带 空格".into()), 2, 1)));
        assert!(refs.contains(&(Some("带 空格".into()), 2, 2)));
        assert!(refs.contains(&(Some("Sheet2".into()), 0, 0)));
        assert!(refs.contains(&(None, 0, 0)));
        assert!(
            refs.iter().all(|(_, r, c)| !(*r == 9 && *c > 0)),
            "LOG10 函数名不得被当成单元格引用"
        );
    }

}
