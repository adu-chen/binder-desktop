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
use std::sync::Arc;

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
    /// 跨表前缀（如 `Sheet2!` / `'收入表'!` 解析出的纯表名，不含 `!`）
    SheetPrefix(String),
    /// 内嵌错误字面量（如 `#REF!` / `#N/A` / `#DIV/0!` / `#VALUE!` / `#NUM!` / `#NAME?`）
    ErrorLit(String),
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
            '#' => {
                // 解析 Excel 错误字面量（#REF! / #DIV/0! / #VALUE! / #N/A / #NUM! / #NAME? / #NULL!）
                let start = i;
                i += 1;
                while i < chars.len()
                    && (chars[i].is_ascii_alphanumeric()
                        || matches!(chars[i], '/' | '!' | '?' | '_'))
                {
                    let c = chars[i];
                    i += 1;
                    if c == '!' || c == '?' {
                        break;
                    }
                }
                let raw: String = chars[start..i].iter().collect();
                let upper = raw.to_ascii_uppercase();
                // 兼容删表后形成的 `#REF!A1` 残余坐标
                if upper == "#REF!" {
                    while i < chars.len()
                        && (chars[i].is_ascii_alphanumeric() || chars[i] == '$' || chars[i] == ':')
                    {
                        i += 1;
                    }
                }
                tokens.push(Token::ErrorLit(upper));
            }
            '\'' => {
                // 单引号跨表前缀：`'带空格表名'!`（内部 `''` 转义为单引号 `'`）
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
                    tokens.push(Token::SheetPrefix(name));
                    i = k + 1;
                } else {
                    return Err(FormulaEvalOutcome::Error("#VALUE!".into()));
                }
            }
            '!' => return Err(FormulaEvalOutcome::Error("#VALUE!".into())),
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
            c if c.is_alphabetic() || c == '$' || c == '_' || !c.is_ascii() => {
                let start = i;
                while i < chars.len()
                    && (chars[i].is_alphanumeric()
                        || chars[i] == '$'
                        || chars[i] == '_'
                        || chars[i] == '.'
                        || !chars[i].is_ascii())
                {
                    i += 1;
                }
                let raw: String = chars[start..i].iter().collect();
                if i < chars.len() && chars[i] == '!' {
                    tokens.push(Token::SheetPrefix(raw));
                    i += 1;
                } else {
                    tokens.push(Token::Ident(raw));
                }
            }
            _ => return Err(FormulaEvalOutcome::Unsupported("unsupported_syntax".into())),
        }
    }
    Ok(tokens)
}

#[derive(Debug, Clone, PartialEq)]
pub enum Expr {
    Val(XlsxCellValue),
    CellRef {
        sheet: Option<String>,
        row: u32,
        col: u32,
        abs_row: bool,
        abs_col: bool,
    },
    RangeRef {
        sheet: Option<String>,
        start: (u32, u32),
        end: (u32, u32),
    },
    UnaryNeg(Box<Expr>),
    Percent(Box<Expr>),
    Binary(BinOp, Box<Expr>, Box<Expr>),
    FuncCall(String, Vec<Expr>),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BinOp {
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

/// 解析带可选 `$` 绝对锁的单元格引用，返回 `(row, col, abs_row, abs_col)`。
fn parse_cell_ref_with_abs(raw: &str) -> Option<(u32, u32, bool, bool)> {
    let bytes = raw.as_bytes();
    if bytes.is_empty() {
        return None;
    }
    let mut i = 0usize;
    let abs_col = if bytes.get(i) == Some(&b'$') {
        i += 1;
        true
    } else {
        false
    };
    let col_start = i;
    while i < bytes.len() && bytes[i].is_ascii_alphabetic() {
        i += 1;
    }
    if i == col_start {
        return None;
    }
    let abs_row = if bytes.get(i) == Some(&b'$') {
        i += 1;
        true
    } else {
        false
    };
    let row_start = i;
    while i < bytes.len() && bytes[i].is_ascii_digit() {
        i += 1;
    }
    if i == row_start || i != bytes.len() {
        return None;
    }
    let cleaned = raw.replace('$', "");
    let (r, c) = parse_a1(&cleaned)?;
    Some((r, c, abs_row, abs_col))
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

    fn parse_ref_after_sheet(&mut self, sheet: Option<String>, raw: &str) -> Result<Expr, FormulaEvalOutcome> {
        let Some((r1, c1, abs_row, abs_col)) = parse_cell_ref_with_abs(raw) else {
            return if sheet.is_some() {
                Err(FormulaEvalOutcome::Error("#REF!".into()))
            } else {
                Err(FormulaEvalOutcome::Unsupported(format!("ident:{raw}")))
            };
        };
        if matches!(self.peek(), Some(Token::Colon)) {
            self.next();
            // 兼容可选重复表名前缀（如 Sheet2!A1:Sheet2!B5）
            if matches!(self.peek(), Some(Token::SheetPrefix(_))) {
                self.next();
            }
            let Some(Token::Ident(raw2)) = self.next() else {
                return Err(FormulaEvalOutcome::Error("#REF!".into()));
            };
            let Some((r2, c2, _, _)) = parse_cell_ref_with_abs(raw2) else {
                return Err(FormulaEvalOutcome::Error("#REF!".into()));
            };
            Ok(Expr::RangeRef {
                sheet,
                start: (r1.min(r2), c1.min(c2)),
                end: (r1.max(r2), c1.max(c2)),
            })
        } else {
            Ok(Expr::CellRef {
                sheet,
                row: r1,
                col: c1,
                abs_row,
                abs_col,
            })
        }
    }

    fn parse_primary(&mut self) -> Result<Expr, FormulaEvalOutcome> {
        match self.next() {
            Some(Token::Number(n)) => Ok(Expr::Val(XlsxCellValue::Number(*n))),
            Some(Token::Text(s)) => Ok(Expr::Val(XlsxCellValue::Text(s.clone()))),
            Some(Token::ErrorLit(e)) => Ok(Expr::Val(XlsxCellValue::Error(e.clone()))),
            Some(Token::LParen) => {
                let inner = self.parse_comparison()?;
                if !matches!(self.next(), Some(Token::RParen)) {
                    return Err(FormulaEvalOutcome::Error("#VALUE!".into()));
                }
                Ok(inner)
            }
            Some(Token::SheetPrefix(sheet_name)) => {
                let sheet_name = sheet_name.clone();
                let Some(Token::Ident(raw)) = self.next() else {
                    return Err(FormulaEvalOutcome::Error("#REF!".into()));
                };
                self.parse_ref_after_sheet(Some(sheet_name), raw)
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

                self.parse_ref_after_sheet(None, raw)
            }
            _ => Err(FormulaEvalOutcome::Error("#VALUE!".into())),
        }
    }
}

/// 一次解析产出缓存友好的 AST + 精确点依赖与大区间观察器依赖。
#[derive(Debug, Clone)]
pub struct ParsedFormula {
    pub ast: Expr,
    pub point_deps: Vec<(Option<String>, u32, u32)>,
    pub range_deps: Vec<(Option<String>, (u32, u32), (u32, u32))>,
}

fn collect_parsed_deps(
    expr: &Expr,
    point_deps: &mut Vec<(Option<String>, u32, u32)>,
    range_deps: &mut Vec<(Option<String>, (u32, u32), (u32, u32))>,
) {
    match expr {
        Expr::Val(_) => {}
        Expr::CellRef { sheet, row, col, .. } => {
            point_deps.push((sheet.clone(), *row, *col));
        }
        Expr::RangeRef { sheet, start, end } => {
            let (ra, rb) = (start.0.min(end.0), start.0.max(end.0));
            let (ca, cb) = (start.1.min(end.1), start.1.max(end.1));
            let area = ((rb - ra + 1) as usize).saturating_mul((cb - ca + 1) as usize);
            if area <= 5_000 {
                for r in ra..=rb {
                    for c in ca..=cb {
                        point_deps.push((sheet.clone(), r, c));
                    }
                }
            } else {
                // > 5,000 格大区间不逐格展开，转入 RangeDepWatcher
                range_deps.push((sheet.clone(), (ra, ca), (rb, cb)));
            }
        }
        Expr::UnaryNeg(inner) | Expr::Percent(inner) => {
            collect_parsed_deps(inner, point_deps, range_deps);
        }
        Expr::Binary(_, l, r) => {
            collect_parsed_deps(l, point_deps, range_deps);
            collect_parsed_deps(r, point_deps, range_deps);
        }
        Expr::FuncCall(_, args) => {
            for a in args {
                collect_parsed_deps(a, point_deps, range_deps);
            }
        }
    }
}

/// 一次解析公式为缓存友好的 `ParsedFormula`（AST + 点依赖 + 大区间观察器依赖）。
pub fn parse_formula_ast(formula: &str) -> Result<ParsedFormula, FormulaEvalOutcome> {
    let tokens = tokenize(formula)?;
    let mut parser = Parser {
        tokens: &tokens,
        pos: 0,
    };
    let ast = parser.parse_comparison()?;
    if parser.pos != tokens.len() {
        return Err(FormulaEvalOutcome::Error("#VALUE!".into()));
    }
    let mut point_deps = Vec::new();
    let mut range_deps = Vec::new();
    collect_parsed_deps(&ast, &mut point_deps, &mut range_deps);
    point_deps.sort();
    point_deps.dedup();
    range_deps.sort();
    range_deps.dedup();
    Ok(ParsedFormula {
        ast,
        point_deps,
        range_deps,
    })
}

/// 跨工作表单元格查找抽象（WP-1.2：支持单表模式与全工作簿跨表一等求值、大小写不敏感表名解析与 `date1904` 纪元）。
pub trait WorkbookCellLookup {
    fn current_sheet(&self) -> &str;
    fn date1904(&self) -> bool;
    /// 是否持有完整工作簿多表上下文（单表模式为 `false`，遇跨表引用诚实返回 `Unsupported("cross_sheet_ref")`）。
    fn has_workbook_context(&self) -> bool;
    fn resolve_sheet_name<'a>(&'a self, name: &str) -> Option<&'a str>;
    fn get_cell(&self, sheet: &str, row: u32, col: u32) -> Option<&XlsxCell>;
}

struct SingleSheetLookup<'a> {
    sheet_name: &'a str,
    cells: &'a HashMap<(u32, u32), XlsxCell>,
    date1904: bool,
}

impl<'a> WorkbookCellLookup for SingleSheetLookup<'a> {
    fn current_sheet(&self) -> &str {
        self.sheet_name
    }
    fn date1904(&self) -> bool {
        self.date1904
    }
    fn has_workbook_context(&self) -> bool {
        false
    }
    fn resolve_sheet_name<'b>(&'b self, name: &str) -> Option<&'b str> {
        if name.eq_ignore_ascii_case(self.sheet_name) {
            Some(self.sheet_name)
        } else {
            None
        }
    }
    fn get_cell(&self, sheet: &str, row: u32, col: u32) -> Option<&XlsxCell> {
        if sheet == self.sheet_name {
            self.cells.get(&(row, col))
        } else {
            None
        }
    }
}

struct MultiSheetLookup<'a> {
    current: String,
    sheets: HashMap<String, &'a HashMap<(u32, u32), XlsxCell>>,
    lower_to_canonical: HashMap<String, String>,
    date1904: bool,
}

impl<'a> MultiSheetLookup<'a> {
    fn new(
        current: &str,
        sheets_iter: impl IntoIterator<Item = (String, &'a HashMap<(u32, u32), XlsxCell>)>,
        date1904: bool,
    ) -> Self {
        let mut sheets = HashMap::new();
        let mut lower_to_canonical = HashMap::new();
        for (name, map) in sheets_iter {
            lower_to_canonical.insert(name.to_lowercase(), name.clone());
            sheets.insert(name, map);
        }
        Self {
            current: current.to_string(),
            sheets,
            lower_to_canonical,
            date1904,
        }
    }
}

impl<'a> WorkbookCellLookup for MultiSheetLookup<'a> {
    fn current_sheet(&self) -> &str {
        &self.current
    }
    fn date1904(&self) -> bool {
        self.date1904
    }
    fn has_workbook_context(&self) -> bool {
        true
    }
    fn resolve_sheet_name<'b>(&'b self, name: &str) -> Option<&'b str> {
        self.lower_to_canonical
            .get(&name.to_lowercase())
            .map(String::as_str)
    }
    fn get_cell(&self, sheet: &str, row: u32, col: u32) -> Option<&XlsxCell> {
        self.sheets.get(sheet).and_then(|m| m.get(&(row, col)))
    }
}

/// 递归求值上下文状态：承载跨表结果备忘录、AST 缓存、当前活动表名与当前求值格坐标（供 `ROW()`/`COLUMN()`）。
struct EvalMemo<'a> {
    outcomes: HashMap<(String, u32, u32), FormulaEvalOutcome>,
    ast_cache: &'a mut HashMap<(String, u32, u32), Arc<ParsedFormula>>,
    active_sheet: String,
    active_coord: Option<(u32, u32)>,
}

impl<'a> EvalMemo<'a> {
    fn new(
        active_sheet: String,
        ast_cache: &'a mut HashMap<(String, u32, u32), Arc<ParsedFormula>>,
    ) -> Self {
        Self {
            outcomes: HashMap::new(),
            ast_cache,
            active_sheet,
            active_coord: None,
        }
    }
}

fn resolve_target_sheet(
    sheet_opt: &Option<String>,
    lookup: &dyn WorkbookCellLookup,
    memo: &EvalMemo<'_>,
) -> Result<String, FormulaEvalOutcome> {
    match sheet_opt {
        None => Ok(memo.active_sheet.clone()),
        Some(name) => {
            if !lookup.has_workbook_context() {
                if let Some(canon) = lookup.resolve_sheet_name(name) {
                    return Ok(canon.to_string());
                }
                return Err(FormulaEvalOutcome::Unsupported("cross_sheet_ref".into()));
            }
            lookup
                .resolve_sheet_name(name)
                .map(str::to_string)
                .ok_or_else(|| FormulaEvalOutcome::Error("#REF!".into()))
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
    cells: &dyn WorkbookCellLookup,
    memo: &mut EvalMemo<'_>,
    visiting: &mut HashSet<(String, u32, u32)>,
) -> Result<Vec<XlsxCellValue>, FormulaEvalOutcome> {
    match expr {
        Expr::RangeRef {
            sheet,
            start: (r0, c0),
            end: (r1, c1),
        } => {
            let target_sheet = resolve_target_sheet(sheet, cells, memo)?;
            let area = ((r1 - r0 + 1) as usize).saturating_mul((c1 - c0 + 1) as usize);
            if area > 50_000 {
                return Err(FormulaEvalOutcome::Unsupported("range_too_large".into()));
            }
            let mut out = Vec::with_capacity(area);
            for r in *r0..=*r1 {
                for c in *c0..=*c1 {
                    out.push(eval_cell_val(&target_sheet, (r, c), cells, memo, visiting)?);
                }
            }
            Ok(out)
        }
        other => Ok(vec![eval_expr(other, cells, memo, visiting)?]),
    }
}

fn collect_range_grid(
    expr: &Expr,
    cells: &dyn WorkbookCellLookup,
    memo: &mut EvalMemo<'_>,
    visiting: &mut HashSet<(String, u32, u32)>,
) -> Result<(usize, usize, Vec<XlsxCellValue>), FormulaEvalOutcome> {
    match expr {
        Expr::RangeRef {
            sheet,
            start: (r0, c0),
            end: (r1, c1),
        } => {
            let target_sheet = resolve_target_sheet(sheet, cells, memo)?;
            let rows = (r1 - r0 + 1) as usize;
            let cols = (c1 - c0 + 1) as usize;
            if rows.saturating_mul(cols) > 50_000 {
                return Err(FormulaEvalOutcome::Unsupported("range_too_large".into()));
            }
            let mut out = Vec::with_capacity(rows * cols);
            for r in *r0..=*r1 {
                for c in *c0..=*c1 {
                    out.push(eval_cell_val(&target_sheet, (r, c), cells, memo, visiting)?);
                }
            }
            Ok((rows, cols, out))
        }
        other => Ok((1, 1, vec![eval_expr(other, cells, memo, visiting)?])),
    }
}

const EXCEL_1904_EPOCH_OFFSET: f64 = 1462.0;

fn days_in_month(year: i32, month: u32) -> u32 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => {
            if (year % 4 == 0 && year % 100 != 0) || year % 400 == 0 {
                29
            } else {
                28
            }
        }
        _ => 30,
    }
}

fn ymd_to_excel_serial_for_epoch(
    year: i32,
    month: i32,
    day: i32,
    date1904: bool,
) -> Result<f64, FormulaEvalOutcome> {
    let serial_1900 = ymd_to_excel_serial(year, month, day)?;
    if date1904 {
        let s = serial_1900 - EXCEL_1904_EPOCH_OFFSET;
        if s < 0.0 {
            return Err(FormulaEvalOutcome::Error("#NUM!".into()));
        }
        Ok(s)
    } else {
        Ok(serial_1900)
    }
}

fn excel_serial_to_ymd_for_epoch(
    serial: f64,
    date1904: bool,
) -> Result<(i32, u32, u32), FormulaEvalOutcome> {
    if !serial.is_finite() || serial < 0.0 {
        return Err(FormulaEvalOutcome::Error("#NUM!".into()));
    }
    let adjusted = if date1904 {
        serial + EXCEL_1904_EPOCH_OFFSET
    } else {
        serial
    };
    excel_serial_to_ymd(adjusted)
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
    cells: &dyn WorkbookCellLookup,
    memo: &mut EvalMemo<'_>,
    visiting: &mut HashSet<(String, u32, u32)>,
) -> Result<XlsxCellValue, FormulaEvalOutcome> {
    let mut collect_nums = |exprs: &[Expr]| -> Result<Vec<f64>, FormulaEvalOutcome> {
        let mut nums = Vec::new();
        for arg in exprs {
            match arg {
                Expr::RangeRef { .. } => {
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
            let start_num = if args.len() == 3 {
                let raw = to_number(&eval_expr(&args[2], cells, memo, visiting)?)?.floor() as i64;
                if raw < 1 {
                    return Err(FormulaEvalOutcome::Error("#VALUE!".into()));
                }
                (raw - 1) as usize
            } else {
                0
            };
            let hay_chars: Vec<char> = hay.chars().collect();
            if start_num > hay_chars.len() {
                return Err(FormulaEvalOutcome::Error("#VALUE!".into()));
            }
            let slice = &hay_chars[start_num..];
            if name == "FIND" {
                let needle_chars: Vec<char> = needle.chars().collect();
                if needle_chars.is_empty() {
                    return Ok(XlsxCellValue::Number((start_num + 1) as f64));
                }
                if needle_chars.len() > slice.len() {
                    return Err(FormulaEvalOutcome::Error("#VALUE!".into()));
                }
                for pos in 0..=slice.len() - needle_chars.len() {
                    if slice[pos..pos + needle_chars.len()] == needle_chars[..] {
                        return Ok(XlsxCellValue::Number((start_num + pos + 1) as f64));
                    }
                }
                Err(FormulaEvalOutcome::Error("#VALUE!".into()))
            } else {
                // SEARCH：严格按字符切片逐字符大小写折迭匹配（彻底消除变长 Unicode 字节切分 panic），支持 * / ? / ~ 转义
                #[derive(Clone)]
                enum PatAtom {
                    AnySeq,
                    AnyOne,
                    Literal(String),
                }
                let mut atoms: Vec<PatAtom> = Vec::new();
                let mut nchars = needle.chars().peekable();
                while let Some(c) = nchars.next() {
                    match c {
                        '~' => {
                            if let Some(next_c) = nchars.next() {
                                atoms.push(PatAtom::Literal(next_c.to_lowercase().to_string()));
                            } else {
                                atoms.push(PatAtom::Literal("~".to_string()));
                            }
                        }
                        '*' => {
                            if !matches!(atoms.last(), Some(PatAtom::AnySeq)) {
                                atoms.push(PatAtom::AnySeq);
                            }
                        }
                        '?' => atoms.push(PatAtom::AnyOne),
                        other => atoms.push(PatAtom::Literal(other.to_lowercase().to_string())),
                    }
                }
                if atoms.is_empty() {
                    return Ok(XlsxCellValue::Number((start_num + 1) as f64));
                }
                let slice_lower: Vec<String> =
                    slice.iter().map(|c| c.to_lowercase().to_string()).collect();

                fn match_at(hay: &[String], pat: &[PatAtom], hi: usize, pi: usize) -> bool {
                    if pi == pat.len() {
                        return true;
                    }
                    match &pat[pi] {
                        PatAtom::AnySeq => {
                            for skip in hi..=hay.len() {
                                if match_at(hay, pat, skip, pi + 1) {
                                    return true;
                                }
                            }
                            false
                        }
                        PatAtom::AnyOne => {
                            hi < hay.len() && match_at(hay, pat, hi + 1, pi + 1)
                        }
                        PatAtom::Literal(lit) => {
                            hi < hay.len()
                                && hay[hi] == *lit
                                && match_at(hay, pat, hi + 1, pi + 1)
                        }
                    }
                }

                for pos in 0..=slice_lower.len() {
                    if match_at(&slice_lower, &atoms, pos, 0) {
                        return Ok(XlsxCellValue::Number((start_num + pos + 1) as f64));
                    }
                }
                Err(FormulaEvalOutcome::Error("#VALUE!".into()))
            }
        }
        "VALUE" if args.len() == 1 => {
            let n = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?;
            Ok(XlsxCellValue::Number(n))
        }
        "REPT" if args.len() == 2 => {
            let s = to_text(&eval_expr(&args[0], cells, memo, visiting)?)?;
            let times = to_number(&eval_expr(&args[1], cells, memo, visiting)?)?.floor() as i64;
            if !(0..=10_000).contains(&times) {
                return Err(FormulaEvalOutcome::Error("#VALUE!".into()));
            }
            Ok(XlsxCellValue::Text(s.repeat(times as usize)))
        }

        // ---- 日期函数（全系支持 date1904 纪元）----
        "DATE" if args.len() == 3 => {
            let y = to_number(&eval_expr(&args[0], cells, memo, visiting)?)? as i32;
            let m = to_number(&eval_expr(&args[1], cells, memo, visiting)?)? as i32;
            let d = to_number(&eval_expr(&args[2], cells, memo, visiting)?)? as i32;
            Ok(XlsxCellValue::Number(ymd_to_excel_serial_for_epoch(
                y,
                m,
                d,
                cells.date1904(),
            )?))
        }
        "YEAR" if args.len() == 1 => {
            let (y, _, _) = excel_serial_to_ymd_for_epoch(
                to_number(&eval_expr(&args[0], cells, memo, visiting)?)?,
                cells.date1904(),
            )?;
            Ok(XlsxCellValue::Number(y as f64))
        }
        "MONTH" if args.len() == 1 => {
            let (_, m, _) = excel_serial_to_ymd_for_epoch(
                to_number(&eval_expr(&args[0], cells, memo, visiting)?)?,
                cells.date1904(),
            )?;
            Ok(XlsxCellValue::Number(m as f64))
        }
        "DAY" if args.len() == 1 => {
            let (_, _, d) = excel_serial_to_ymd_for_epoch(
                to_number(&eval_expr(&args[0], cells, memo, visiting)?)?,
                cells.date1904(),
            )?;
            Ok(XlsxCellValue::Number(d as f64))
        }
        "EDATE" if args.len() == 2 => {
            let (y, m, d) = excel_serial_to_ymd_for_epoch(
                to_number(&eval_expr(&args[0], cells, memo, visiting)?)?,
                cells.date1904(),
            )?;
            let delta = to_number(&eval_expr(&args[1], cells, memo, visiting)?)?.trunc() as i32;
            // WP-1.2 修复：目标月月末钳制（如 2026-01-31 + 1 月 == 2026-02-28，2024-01-31 + 1 月 == 2024-02-29）
            let total_months = y * 12 + (m as i32 - 1) + delta;
            let target_y = total_months.div_euclid(12);
            let target_m = (total_months.rem_euclid(12) + 1) as u32;
            let clamped_d = d.min(days_in_month(target_y, target_m));
            Ok(XlsxCellValue::Number(ymd_to_excel_serial_for_epoch(
                target_y,
                target_m as i32,
                clamped_d as i32,
                cells.date1904(),
            )?))
        }
        "EOMONTH" if args.len() == 2 => {
            let (y, m, _) = excel_serial_to_ymd_for_epoch(
                to_number(&eval_expr(&args[0], cells, memo, visiting)?)?,
                cells.date1904(),
            )?;
            let delta = to_number(&eval_expr(&args[1], cells, memo, visiting)?)?.trunc() as i32;
            let total_months = y * 12 + (m as i32 - 1) + delta;
            let target_y = total_months.div_euclid(12);
            let target_m = (total_months.rem_euclid(12) + 1) as u32;
            let last_d = days_in_month(target_y, target_m);
            Ok(XlsxCellValue::Number(ymd_to_excel_serial_for_epoch(
                target_y,
                target_m as i32,
                last_d as i32,
                cells.date1904(),
            )?))
        }
        "TODAY" if args.is_empty() => {
            let secs = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0);
            let epoch_1970 = if cells.date1904() {
                25569.0 - EXCEL_1904_EPOCH_OFFSET
            } else {
                25569.0
            };
            let days = (secs / 86_400) as f64 + epoch_1970;
            Ok(XlsxCellValue::Number(days))
        }
        "NOW" if args.is_empty() => {
            let secs = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs_f64())
                .unwrap_or(0.0);
            let epoch_1970 = if cells.date1904() {
                25569.0 - EXCEL_1904_EPOCH_OFFSET
            } else {
                25569.0
            };
            Ok(XlsxCellValue::Number(secs / 86_400.0 + epoch_1970))
        }
        "DATEDIF" if args.len() == 3 => {
            let s1 = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?.floor();
            let s2 = to_number(&eval_expr(&args[1], cells, memo, visiting)?)?.floor();
            if s2 < s1 {
                return Err(FormulaEvalOutcome::Error("#NUM!".into()));
            }
            let unit = to_text(&eval_expr(&args[2], cells, memo, visiting)?)?
                .trim()
                .to_ascii_uppercase();
            let (y1, m1, d1) = excel_serial_to_ymd_for_epoch(s1, cells.date1904())?;
            let (y2, m2, d2) = excel_serial_to_ymd_for_epoch(s2, cells.date1904())?;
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
                "YM" => {
                    let mut months = (m2 as i64 - m1 as i64).rem_euclid(12);
                    if d2 < d1 {
                        months = (months - 1).rem_euclid(12);
                    }
                    months
                }
                _ => return Err(FormulaEvalOutcome::Error("#NUM!".into())),
            };
            Ok(XlsxCellValue::Number(val as f64))
        }
        "NETWORKDAYS" if args.len() == 2 || args.len() == 3 => {
            let s1 = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?.floor() as i64;
            let s2 = to_number(&eval_expr(&args[1], cells, memo, visiting)?)?.floor() as i64;
            let mut holidays: HashSet<i64> = HashSet::new();
            if args.len() == 3 {
                for v in collect_range_vals(&args[2], cells, memo, visiting)? {
                    if let XlsxCellValue::Number(n) = v {
                        holidays.insert(n.floor() as i64);
                    }
                }
            }
            let epoch_adj = if cells.date1904() {
                EXCEL_1904_EPOCH_OFFSET as i64
            } else {
                0
            };
            let (lo, hi, sign) = if s1 <= s2 { (s1, s2, 1i64) } else { (s2, s1, -1i64) };
            let mut workdays = 0i64;
            for day in lo..=hi {
                let wd = (day + epoch_adj - 25569 + 4).rem_euclid(7); // 0=Sun, 1=Mon..5=Fri, 6=Sat
                if (1..=5).contains(&wd) && !holidays.contains(&day) {
                    workdays += 1;
                }
            }
            Ok(XlsxCellValue::Number((workdays * sign) as f64))
        }
        "RANK" | "RANK.EQ" if args.len() == 2 || args.len() == 3 => {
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
            if cfs.len() < 2
                || !cfs.iter().any(|&v| v > 0.0)
                || !cfs.iter().any(|&v| v < 0.0)
            {
                return Err(FormulaEvalOutcome::Error("#NUM!".into()));
            }
            let npv_at = |rate: f64| -> (f64, f64) {
                let mut f = 0.0;
                let mut df = 0.0;
                for (t, &cf) in cfs.iter().enumerate() {
                    let denom = (1.0 + rate).powi(t as i32);
                    f += cf / denom;
                    if t > 0 {
                        df -= (t as f64) * cf / (1.0 + rate).powi((t + 1) as i32);
                    }
                }
                (f, df)
            };
            let mut r = if args.len() == 2 {
                to_number(&eval_expr(&args[1], cells, memo, visiting)?)?
            } else {
                0.1
            };
            let mut converged = false;
            if r.is_finite() && r > -1.0 {
                for _ in 0..100 {
                    let (f, df) = npv_at(r);
                    if f.is_finite() && f.abs() < 1e-9 {
                        converged = true;
                        break;
                    }
                    if !df.is_finite() || df.abs() < 1e-12 {
                        break;
                    }
                    let next_r = r - f / df;
                    if !next_r.is_finite() || next_r <= -1.0 {
                        break;
                    }
                    r = next_r;
                }
            }
            if !converged {
                // 二分回退：仅在找到明确变号区间并收敛时返回，绝不返回未收敛伪值
                let probes = [-0.99, -0.8, -0.5, -0.2, 0.0, 0.1, 0.5, 1.0, 2.0, 5.0, 10.0];
                'bracket: for win in probes.windows(2) {
                    let (mut lo, mut hi) = (win[0], win[1]);
                    let mut flo = npv_at(lo).0;
                    let fhi = npv_at(hi).0;
                    if !flo.is_finite() || !fhi.is_finite() {
                        continue;
                    }
                    if flo.abs() < 1e-9 {
                        r = lo;
                        converged = true;
                        break 'bracket;
                    }
                    if flo.signum() == fhi.signum() {
                        continue;
                    }
                    for _ in 0..120 {
                        let mid = 0.5 * (lo + hi);
                        let fmid = npv_at(mid).0;
                        if !fmid.is_finite() {
                            break;
                        }
                        if fmid.abs() < 1e-9 || (hi - lo) < 1e-12 {
                            r = mid;
                            converged = true;
                            break 'bracket;
                        }
                        if flo.signum() == fmid.signum() {
                            lo = mid;
                            flo = fmid;
                        } else {
                            hi = mid;
                        }
                    }
                }
            }
            if !converged || !r.is_finite() {
                return Err(FormulaEvalOutcome::Error("#NUM!".into()));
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
                if 1.0 + rate <= 0.0 {
                    return Err(FormulaEvalOutcome::Error("#NUM!".into()));
                }
                let adj = pmt * (1.0 + rate * if ptype != 0.0 { 1.0 } else { 0.0 });
                let num = adj - fv * rate;
                let den = pv * rate + adj;
                if den == 0.0 {
                    return Err(FormulaEvalOutcome::Error("#NUM!".into()));
                }
                // WP-1.2 修复：允许分子分母同正或同负（只要 ratio = num/den > 0 即合法）
                let ratio = num / den;
                if !ratio.is_finite() || ratio <= 0.0 {
                    return Err(FormulaEvalOutcome::Error("#NUM!".into()));
                }
                ratio.ln() / (1.0 + rate).ln()
            };
            if !nper.is_finite() {
                return Err(FormulaEvalOutcome::Error("#NUM!".into()));
            }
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
        "VAR" | "VAR.S" | "STDEV" | "STDEV.S" if !args.is_empty() => {
            let mut nums = Vec::new();
            for a in args {
                for v in collect_range_vals(a, cells, memo, visiting)? {
                    if let XlsxCellValue::Number(n) = v { nums.push(n); }
                }
            }
            if nums.len() < 2 { return Err(FormulaEvalOutcome::Error("#DIV/0!".into())); }
            let mean = nums.iter().sum::<f64>() / nums.len() as f64;
            let var = nums.iter().map(|x| (x - mean).powi(2)).sum::<f64>() / (nums.len() - 1) as f64;
            Ok(XlsxCellValue::Number(if name.starts_with("STDEV") { var.sqrt() } else { var }))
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
            let raw_y = collect_range_vals(&args[0], cells, memo, visiting)?;
            let raw_x = collect_range_vals(&args[1], cells, memo, visiting)?;
            if raw_y.len() != raw_x.len() {
                return Err(FormulaEvalOutcome::Error("#N/A".into()));
            }
            // WP-1.2 修复：成对对齐过滤，任一侧为空/非数值时同步跳过该对样本，严禁索引错位
            let mut pairs: Vec<(f64, f64)> = Vec::new();
            for (yv, xv) in raw_y.into_iter().zip(raw_x.into_iter()) {
                if let (XlsxCellValue::Number(y), XlsxCellValue::Number(x)) = (yv, xv) {
                    pairs.push((x, y));
                }
            }
            let n = pairs.len();
            if n < 2 { return Err(FormulaEvalOutcome::Error("#DIV/0!".into())); }
            let mx = pairs.iter().map(|(x, _)| *x).sum::<f64>() / n as f64;
            let my = pairs.iter().map(|(_, y)| *y).sum::<f64>() / n as f64;
            let mut sxy = 0.0;
            let mut sxx = 0.0;
            let mut syy = 0.0;
            for (x, y) in pairs {
                let dx = x - mx;
                let dy = y - my;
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
            let raw_y = collect_range_vals(&args[1], cells, memo, visiting)?;
            let raw_x = collect_range_vals(&args[2], cells, memo, visiting)?;
            if raw_y.len() != raw_x.len() {
                return Err(FormulaEvalOutcome::Error("#N/A".into()));
            }
            let mut pairs: Vec<(f64, f64)> = Vec::new();
            for (yv, xv) in raw_y.into_iter().zip(raw_x.into_iter()) {
                if let (XlsxCellValue::Number(y), XlsxCellValue::Number(x)) = (yv, xv) {
                    pairs.push((x, y));
                }
            }
            let n = pairs.len();
            if n < 2 { return Err(FormulaEvalOutcome::Error("#N/A".into())); }
            let mx = pairs.iter().map(|(x, _)| *x).sum::<f64>() / n as f64;
            let my = pairs.iter().map(|(_, y)| *y).sum::<f64>() / n as f64;
            let (mut sxy, mut sxx) = (0.0, 0.0);
            for (x, y) in pairs {
                sxy += (x - mx) * (y - my);
                sxx += (x - mx).powi(2);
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

        // ========== 数学、三角与数论函数（已清除 PI/LN/LOG10/EXP/SIGN 重复死分支）==========
        "LOG" if args.len() == 1 || args.len() == 2 => {
            let n = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?;
            let base = if args.len() == 2 { to_number(&eval_expr(&args[1], cells, memo, visiting)?)? } else { 10.0 };
            if n <= 0.0 || base <= 0.0 || (base - 1.0).abs() < 1e-12 {
                return Err(FormulaEvalOutcome::Error("#NUM!".into()));
            }
            Ok(XlsxCellValue::Number(n.log(base)))
        }
        "SIN" if args.len() == 1 => Ok(XlsxCellValue::Number(to_number(&eval_expr(&args[0], cells, memo, visiting)?)?.sin())),
        "COS" if args.len() == 1 => Ok(XlsxCellValue::Number(to_number(&eval_expr(&args[0], cells, memo, visiting)?)?.cos())),
        "TAN" if args.len() == 1 => Ok(XlsxCellValue::Number(to_number(&eval_expr(&args[0], cells, memo, visiting)?)?.tan())),
        "DEGREES" if args.len() == 1 => Ok(XlsxCellValue::Number(to_number(&eval_expr(&args[0], cells, memo, visiting)?)?.to_degrees())),
        "RADIANS" if args.len() == 1 => Ok(XlsxCellValue::Number(to_number(&eval_expr(&args[0], cells, memo, visiting)?)?.to_radians())),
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
        "ISLOGICAL" if args.len() == 1 => {
            let v = eval_expr(&args[0], cells, memo, visiting)?;
            Ok(XlsxCellValue::Bool(matches!(v, XlsxCellValue::Bool(_))))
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

        // ========== WP-1.2 补齐商业/财务/引用 16 项刚需函数（STDEV / RANK.EQ 已在上方注册）==========
        "SWITCH" if args.len() >= 3 => {
            let target = eval_expr(&args[0], cells, memo, visiting)?;
            let rest = &args[1..];
            let pair_count = rest.len() / 2;
            for i in 0..pair_count {
                let candidate = eval_expr(&rest[i * 2], cells, memo, visiting)?;
                if compare_values(&target, &candidate)
                    .map(|ord| ord == std::cmp::Ordering::Equal)
                    .unwrap_or(false)
                {
                    return eval_expr(&rest[i * 2 + 1], cells, memo, visiting);
                }
            }
            if rest.len() % 2 == 1 {
                eval_expr(&rest[rest.len() - 1], cells, memo, visiting)
            } else {
                Err(FormulaEvalOutcome::Error("#N/A".into()))
            }
        }
        "WEEKDAY" if args.len() == 1 || args.len() == 2 => {
            let serial = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?.floor() as i64;
            let ret_type = if args.len() == 2 {
                to_number(&eval_expr(&args[1], cells, memo, visiting)?)?.trunc() as i32
            } else {
                1
            };
            let epoch_adj = if cells.date1904() {
                EXCEL_1904_EPOCH_OFFSET as i64
            } else {
                0
            };
            // 0=Sun, 1=Mon, 2=Tue, 3=Wed, 4=Thu, 5=Fri, 6=Sat
            let sun0 = (serial + epoch_adj - 25569 + 4).rem_euclid(7) as i32;
            let out = match ret_type {
                1 | 17 => sun0 + 1,                             // Sun=1..Sat=7
                2 | 11 => if sun0 == 0 { 7 } else { sun0 },     // Mon=1..Sun=7
                3 => if sun0 == 0 { 6 } else { sun0 - 1 },      // Mon=0..Sun=6
                12 => ((sun0 - 2).rem_euclid(7)) + 1,           // Tue=1..Mon=7
                13 => ((sun0 - 3).rem_euclid(7)) + 1,           // Wed=1..Tue=7
                14 => ((sun0 - 4).rem_euclid(7)) + 1,           // Thu=1..Wed=7
                15 => ((sun0 - 5).rem_euclid(7)) + 1,           // Fri=1..Thu=7
                16 => ((sun0 - 6).rem_euclid(7)) + 1,           // Sat=1..Fri=7
                _ => return Err(FormulaEvalOutcome::Error("#NUM!".into())),
            };
            Ok(XlsxCellValue::Number(out as f64))
        }
        "ROW" if args.len() <= 1 => {
            if args.is_empty() {
                let (r, _) = memo
                    .active_coord
                    .ok_or_else(|| FormulaEvalOutcome::Error("#REF!".into()))?;
                Ok(XlsxCellValue::Number((r + 1) as f64))
            } else {
                match &args[0] {
                    Expr::CellRef { row, .. } => Ok(XlsxCellValue::Number((*row + 1) as f64)),
                    Expr::RangeRef { start: (r0, _), .. } => {
                        Ok(XlsxCellValue::Number((*r0 + 1) as f64))
                    }
                    _ => Err(FormulaEvalOutcome::Error("#VALUE!".into())),
                }
            }
        }
        "COLUMN" if args.len() <= 1 => {
            if args.is_empty() {
                let (_, c) = memo
                    .active_coord
                    .ok_or_else(|| FormulaEvalOutcome::Error("#REF!".into()))?;
                Ok(XlsxCellValue::Number((c + 1) as f64))
            } else {
                match &args[0] {
                    Expr::CellRef { col, .. } => Ok(XlsxCellValue::Number((*col + 1) as f64)),
                    Expr::RangeRef { start: (_, c0), .. } => {
                        Ok(XlsxCellValue::Number((*c0 + 1) as f64))
                    }
                    _ => Err(FormulaEvalOutcome::Error("#VALUE!".into())),
                }
            }
        }
        "ROWS" if args.len() == 1 => match &args[0] {
            Expr::RangeRef {
                start: (r0, _),
                end: (r1, _),
                ..
            } => Ok(XlsxCellValue::Number((r1.abs_diff(*r0) + 1) as f64)),
            Expr::CellRef { .. } => Ok(XlsxCellValue::Number(1.0)),
            other => {
                let _ = eval_expr(other, cells, memo, visiting)?;
                Ok(XlsxCellValue::Number(1.0))
            }
        },
        "COLUMNS" if args.len() == 1 => match &args[0] {
            Expr::RangeRef {
                start: (_, c0),
                end: (_, c1),
                ..
            } => Ok(XlsxCellValue::Number((c1.abs_diff(*c0) + 1) as f64)),
            Expr::CellRef { .. } => Ok(XlsxCellValue::Number(1.0)),
            other => {
                let _ = eval_expr(other, cells, memo, visiting)?;
                Ok(XlsxCellValue::Number(1.0))
            }
        },
        "HYPERLINK" if args.len() == 1 || args.len() == 2 => {
            let link = to_text(&eval_expr(&args[0], cells, memo, visiting)?)?;
            if args.len() == 2 {
                let friendly = eval_expr(&args[1], cells, memo, visiting)?;
                if matches!(friendly, XlsxCellValue::Empty) {
                    Ok(XlsxCellValue::Text(link))
                } else {
                    Ok(XlsxCellValue::Text(to_text(&friendly)?))
                }
            } else {
                Ok(XlsxCellValue::Text(link))
            }
        }
        "SUBTOTAL" if args.len() >= 2 => {
            let code = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?.trunc() as i32;
            let op = if (1..=11).contains(&code) {
                code
            } else if (101..=111).contains(&code) {
                code - 100
            } else {
                return Err(FormulaEvalOutcome::Error("#VALUE!".into()));
            };
            let mut all_vals = Vec::new();
            let mut nums = Vec::new();
            for a in &args[1..] {
                for v in collect_range_vals(a, cells, memo, visiting)? {
                    if let XlsxCellValue::Number(n) = v {
                        nums.push(n);
                    }
                    all_vals.push(v);
                }
            }
            match op {
                1 => {
                    if nums.is_empty() {
                        Err(FormulaEvalOutcome::Error("#DIV/0!".into()))
                    } else {
                        Ok(XlsxCellValue::Number(nums.iter().sum::<f64>() / nums.len() as f64))
                    }
                }
                2 => Ok(XlsxCellValue::Number(nums.len() as f64)),
                3 => {
                    let non_empty = all_vals
                        .iter()
                        .filter(|v| !matches!(v, XlsxCellValue::Empty))
                        .count();
                    Ok(XlsxCellValue::Number(non_empty as f64))
                }
                4 => Ok(XlsxCellValue::Number(if nums.is_empty() {
                    0.0
                } else {
                    nums.into_iter().fold(f64::NEG_INFINITY, f64::max)
                })),
                5 => Ok(XlsxCellValue::Number(if nums.is_empty() {
                    0.0
                } else {
                    nums.into_iter().fold(f64::INFINITY, f64::min)
                })),
                6 => Ok(XlsxCellValue::Number(if nums.is_empty() {
                    0.0
                } else {
                    nums.into_iter().product()
                })),
                7 => {
                    if nums.len() < 2 {
                        return Err(FormulaEvalOutcome::Error("#DIV/0!".into()));
                    }
                    let mean = nums.iter().sum::<f64>() / nums.len() as f64;
                    let var = nums.iter().map(|x| (x - mean).powi(2)).sum::<f64>()
                        / (nums.len() - 1) as f64;
                    Ok(XlsxCellValue::Number(var.sqrt()))
                }
                8 => {
                    if nums.is_empty() {
                        return Err(FormulaEvalOutcome::Error("#DIV/0!".into()));
                    }
                    let mean = nums.iter().sum::<f64>() / nums.len() as f64;
                    let var =
                        nums.iter().map(|x| (x - mean).powi(2)).sum::<f64>() / nums.len() as f64;
                    Ok(XlsxCellValue::Number(var.sqrt()))
                }
                9 => Ok(XlsxCellValue::Number(nums.iter().sum())),
                10 => {
                    if nums.len() < 2 {
                        return Err(FormulaEvalOutcome::Error("#DIV/0!".into()));
                    }
                    let mean = nums.iter().sum::<f64>() / nums.len() as f64;
                    let var = nums.iter().map(|x| (x - mean).powi(2)).sum::<f64>()
                        / (nums.len() - 1) as f64;
                    Ok(XlsxCellValue::Number(var))
                }
                11 => {
                    if nums.is_empty() {
                        return Err(FormulaEvalOutcome::Error("#DIV/0!".into()));
                    }
                    let mean = nums.iter().sum::<f64>() / nums.len() as f64;
                    let var =
                        nums.iter().map(|x| (x - mean).powi(2)).sum::<f64>() / nums.len() as f64;
                    Ok(XlsxCellValue::Number(var))
                }
                _ => Err(FormulaEvalOutcome::Error("#VALUE!".into())),
            }
        }
        "AVERAGEIFS" | "MAXIFS" | "MINIFS" if args.len() >= 3 && args.len() % 2 == 1 => {
            let target_vals = collect_range_vals(&args[0], cells, memo, visiting)?;
            let pair_count = (args.len() - 1) / 2;
            let mut crit_ranges = Vec::with_capacity(pair_count);
            let mut crits = Vec::with_capacity(pair_count);
            for i in 0..pair_count {
                let range_vals = collect_range_vals(&args[1 + i * 2], cells, memo, visiting)?;
                if range_vals.len() != target_vals.len() {
                    return Err(FormulaEvalOutcome::Error("#VALUE!".into()));
                }
                crit_ranges.push(range_vals);
                crits.push(eval_expr(&args[2 + i * 2], cells, memo, visiting)?);
            }
            let mut matched = Vec::new();
            for idx in 0..target_vals.len() {
                let all_ok = (0..pair_count).all(|p| matches_criteria(&crit_ranges[p][idx], &crits[p]));
                if all_ok {
                    if let XlsxCellValue::Number(n) = target_vals[idx] {
                        matched.push(n);
                    }
                }
            }
            match name {
                "AVERAGEIFS" => {
                    if matched.is_empty() {
                        Err(FormulaEvalOutcome::Error("#DIV/0!".into()))
                    } else {
                        Ok(XlsxCellValue::Number(
                            matched.iter().sum::<f64>() / matched.len() as f64,
                        ))
                    }
                }
                "MAXIFS" => Ok(XlsxCellValue::Number(if matched.is_empty() {
                    0.0
                } else {
                    matched.into_iter().fold(f64::NEG_INFINITY, f64::max)
                })),
                _ => Ok(XlsxCellValue::Number(if matched.is_empty() {
                    0.0
                } else {
                    matched.into_iter().fold(f64::INFINITY, f64::min)
                })),
            }
        }
        "WORKDAY" if args.len() == 2 || args.len() == 3 => {
            let mut day = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?.floor() as i64;
            let delta = to_number(&eval_expr(&args[1], cells, memo, visiting)?)?.trunc() as i64;
            let mut holidays: HashSet<i64> = HashSet::new();
            if args.len() == 3 {
                for v in collect_range_vals(&args[2], cells, memo, visiting)? {
                    if let XlsxCellValue::Number(n) = v {
                        holidays.insert(n.floor() as i64);
                    }
                }
            }
            let epoch_adj = if cells.date1904() {
                EXCEL_1904_EPOCH_OFFSET as i64
            } else {
                0
            };
            let step = if delta >= 0 { 1i64 } else { -1i64 };
            let mut remaining = delta.unsigned_abs();
            if remaining > 1_000_000 {
                return Err(FormulaEvalOutcome::Error("#NUM!".into()));
            }
            while remaining > 0 {
                day += step;
                let wd = (day + epoch_adj - 25569 + 4).rem_euclid(7);
                if (1..=5).contains(&wd) && !holidays.contains(&day) {
                    remaining -= 1;
                }
            }
            if day < 0 {
                return Err(FormulaEvalOutcome::Error("#NUM!".into()));
            }
            Ok(XlsxCellValue::Number(day as f64))
        }
        "XNPV" if args.len() == 3 => {
            let rate = to_number(&eval_expr(&args[0], cells, memo, visiting)?)?;
            if rate <= -1.0 {
                return Err(FormulaEvalOutcome::Error("#NUM!".into()));
            }
            let raw_v = collect_range_vals(&args[1], cells, memo, visiting)?;
            let raw_d = collect_range_vals(&args[2], cells, memo, visiting)?;
            if raw_v.is_empty() || raw_v.len() != raw_d.len() {
                return Err(FormulaEvalOutcome::Error("#NUM!".into()));
            }
            let mut pairs = Vec::with_capacity(raw_v.len());
            for (vv, dv) in raw_v.into_iter().zip(raw_d.into_iter()) {
                let cf = to_number(&vv)?;
                let dt = to_number(&dv)?.floor();
                pairs.push((cf, dt));
            }
            let d0 = pairs[0].1;
            let mut xnpv = 0.0;
            for (cf, dt) in pairs {
                xnpv += cf / (1.0 + rate).powf((dt - d0) / 365.0);
            }
            if !xnpv.is_finite() {
                return Err(FormulaEvalOutcome::Error("#NUM!".into()));
            }
            Ok(XlsxCellValue::Number(xnpv))
        }
        "XIRR" if args.len() == 2 || args.len() == 3 => {
            let raw_v = collect_range_vals(&args[0], cells, memo, visiting)?;
            let raw_d = collect_range_vals(&args[1], cells, memo, visiting)?;
            if raw_v.len() < 2 || raw_v.len() != raw_d.len() {
                return Err(FormulaEvalOutcome::Error("#NUM!".into()));
            }
            let mut pairs = Vec::with_capacity(raw_v.len());
            for (vv, dv) in raw_v.into_iter().zip(raw_d.into_iter()) {
                let cf = to_number(&vv)?;
                let dt = to_number(&dv)?.floor();
                pairs.push((cf, dt));
            }
            if !pairs.iter().any(|(v, _)| *v > 0.0) || !pairs.iter().any(|(v, _)| *v < 0.0) {
                return Err(FormulaEvalOutcome::Error("#NUM!".into()));
            }
            let d0 = pairs[0].1;
            let xnpv_at = |rate: f64| -> (f64, f64) {
                let mut f = 0.0;
                let mut df = 0.0;
                for &(cf, dt) in &pairs {
                    let exp = (dt - d0) / 365.0;
                    let denom = (1.0 + rate).powf(exp);
                    f += cf / denom;
                    if exp != 0.0 {
                        df -= exp * cf / (1.0 + rate).powf(exp + 1.0);
                    }
                }
                (f, df)
            };
            let mut r = if args.len() == 3 {
                to_number(&eval_expr(&args[2], cells, memo, visiting)?)?
            } else {
                0.1
            };
            let mut converged = false;
            if r.is_finite() && r > -1.0 {
                for _ in 0..100 {
                    let (f, df) = xnpv_at(r);
                    if f.is_finite() && f.abs() < 1e-9 {
                        converged = true;
                        break;
                    }
                    if !df.is_finite() || df.abs() < 1e-12 {
                        break;
                    }
                    let next_r = r - f / df;
                    if !next_r.is_finite() || next_r <= -1.0 {
                        break;
                    }
                    r = next_r;
                }
            }
            if !converged {
                let probes = [-0.99, -0.8, -0.5, -0.2, 0.0, 0.1, 0.5, 1.0, 2.0, 5.0, 10.0];
                'bracket: for win in probes.windows(2) {
                    let (mut lo, mut hi) = (win[0], win[1]);
                    let mut flo = xnpv_at(lo).0;
                    let fhi = xnpv_at(hi).0;
                    if !flo.is_finite() || !fhi.is_finite() {
                        continue;
                    }
                    if flo.abs() < 1e-9 {
                        r = lo;
                        converged = true;
                        break 'bracket;
                    }
                    if flo.signum() == fhi.signum() {
                        continue;
                    }
                    for _ in 0..120 {
                        let mid = 0.5 * (lo + hi);
                        let fmid = xnpv_at(mid).0;
                        if !fmid.is_finite() {
                            break;
                        }
                        if fmid.abs() < 1e-9 || (hi - lo) < 1e-12 {
                            r = mid;
                            converged = true;
                            break 'bracket;
                        }
                        if flo.signum() == fmid.signum() {
                            lo = mid;
                            flo = fmid;
                        } else {
                            hi = mid;
                        }
                    }
                }
            }
            if !converged || !r.is_finite() {
                return Err(FormulaEvalOutcome::Error("#NUM!".into()));
            }
            Ok(XlsxCellValue::Number(r))
        }

        other => Err(FormulaEvalOutcome::Unsupported(format!("func:{other}"))),
    }
}

fn eval_cell_val(
    sheet: &str,
    coord: (u32, u32),
    cells: &dyn WorkbookCellLookup,
    memo: &mut EvalMemo<'_>,
    visiting: &mut HashSet<(String, u32, u32)>,
) -> Result<XlsxCellValue, FormulaEvalOutcome> {
    let Some(cell) = cells.get_cell(sheet, coord.0, coord.1) else {
        return Ok(XlsxCellValue::Empty);
    };
    if cell.formula.is_some() {
        match eval_cell_recursive(sheet, coord, cells, memo, visiting) {
            FormulaEvalOutcome::Verified(v) => Ok(v),
            other => Err(other),
        }
    } else {
        Ok(cell.value.clone())
    }
}

fn eval_expr(
    expr: &Expr,
    cells: &dyn WorkbookCellLookup,
    memo: &mut EvalMemo<'_>,
    visiting: &mut HashSet<(String, u32, u32)>,
) -> Result<XlsxCellValue, FormulaEvalOutcome> {
    match expr {
        Expr::Val(v) => Ok(v.clone()),
        Expr::CellRef { sheet, row, col, .. } => {
            let target_sheet = resolve_target_sheet(sheet, cells, memo)?;
            eval_cell_val(&target_sheet, (*row, *col), cells, memo, visiting)
        }
        Expr::RangeRef { .. } => Err(FormulaEvalOutcome::Error("#VALUE!".into())),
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
    sheet: &str,
    coord: (u32, u32),
    cells: &dyn WorkbookCellLookup,
    memo: &mut EvalMemo<'_>,
    visiting: &mut HashSet<(String, u32, u32)>,
) -> FormulaEvalOutcome {
    let key = (sheet.to_string(), coord.0, coord.1);
    if let Some(cached) = memo.outcomes.get(&key) {
        return cached.clone();
    }
    if !visiting.insert(key.clone()) {
        return FormulaEvalOutcome::Error("#CYCLE!".into());
    }
    let prev_sheet = std::mem::replace(&mut memo.active_sheet, sheet.to_string());
    let prev_coord = memo.active_coord.replace(coord);

    let outcome = match cells
        .get_cell(sheet, coord.0, coord.1)
        .and_then(|c| c.formula.as_deref())
    {
        None => FormulaEvalOutcome::Verified(
            cells
                .get_cell(sheet, coord.0, coord.1)
                .map(|c| c.value.clone())
                .unwrap_or(XlsxCellValue::Empty),
        ),
        Some(formula) => {
            let parsed_res = if let Some(cached_ast) = memo.ast_cache.get(&key) {
                Ok(Arc::clone(cached_ast))
            } else {
                parse_formula_ast(formula).map(|p| {
                    let arc = Arc::new(p);
                    memo.ast_cache.insert(key.clone(), Arc::clone(&arc));
                    arc
                })
            };
            match parsed_res {
                Err(e) => e,
                Ok(parsed) => match eval_expr(&parsed.ast, cells, memo, visiting) {
                    Ok(v) => FormulaEvalOutcome::Verified(v),
                    Err(e) => e,
                },
            }
        }
    };

    memo.active_sheet = prev_sheet;
    memo.active_coord = prev_coord;
    visiting.remove(&key);
    memo.outcomes.insert(key, outcome.clone());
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
/// 对工作表单元格映射执行确定性公式求值（BR-DOC-DATA-004 · 160+ Excel 函数引擎）：
/// - 支持的函数与表达式回填计算结果并标 `FormulaCacheState::Verified`；
/// - 算术/查找/循环错误标 `FormulaCacheState::Error` 与对应 Excel 错误码；
/// - 单表上下文下跨表引用与未实现函数保留原公式，绝不伪造 `Verified`。
pub fn evaluate_sheet_cells(cells: &mut HashMap<(u32, u32), XlsxCell>) {
    evaluate_sheet_cells_with_epoch(cells, false);
}

pub fn evaluate_sheet_cells_with_epoch(cells: &mut HashMap<(u32, u32), XlsxCell>, date1904: bool) {
    let formula_coords: Vec<(u32, u32)> = cells
        .iter()
        .filter(|(_, c)| c.formula.is_some())
        .map(|(&k, _)| k)
        .collect();
    if formula_coords.is_empty() {
        return;
    }
    let snapshot = cells.clone();
    let sheet_key = "__sheet__";
    let lookup = SingleSheetLookup {
        sheet_name: sheet_key,
        cells: &snapshot,
        date1904,
    };
    let mut ast_cache: HashMap<(String, u32, u32), Arc<ParsedFormula>> = HashMap::new();
    let mut memo = EvalMemo::new(sheet_key.to_string(), &mut ast_cache);
    let mut visiting: HashSet<(String, u32, u32)> = HashSet::new();

    for coord in formula_coords {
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
        let outcome = eval_cell_recursive(sheet_key, coord, &lookup, &mut memo, &mut visiting);
        if let Some(cell) = cells.get_mut(&coord) {
            match outcome {
                FormulaEvalOutcome::Verified(val) => {
                    cell.value = val;
                    cell.cache_state = Some(FormulaCacheState::Verified);
                }
                FormulaEvalOutcome::Error(err_code) => {
                    cell.value = XlsxCellValue::Error(err_code);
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

/// 在多工作表上下文中执行原生跨表一等 AST 求值（支持 `Sheet2!A1` / `'收入表'!$A$2:$D$600` 跨表 `VLOOKUP`/`SUMIFS`/`AVERAGE` 等，空格不被误转 0）。
pub fn evaluate_sheet_cells_with_workbook(
    cells: &mut HashMap<(u32, u32), XlsxCell>,
    other_sheets: &HashMap<String, HashMap<(u32, u32), XlsxCell>>,
) {
    evaluate_sheet_cells_with_workbook_epoch(cells, other_sheets, false);
}

pub fn evaluate_sheet_cells_with_workbook_epoch(
    cells: &mut HashMap<(u32, u32), XlsxCell>,
    other_sheets: &HashMap<String, HashMap<(u32, u32), XlsxCell>>,
    date1904: bool,
) {
    if other_sheets.is_empty() {
        evaluate_sheet_cells_with_epoch(cells, date1904);
        return;
    }
    let formula_coords: Vec<(u32, u32)> = cells
        .iter()
        .filter(|(_, c)| c.formula.is_some())
        .map(|(&k, _)| k)
        .collect();
    if formula_coords.is_empty() {
        return;
    }
    let snapshot = cells.clone();
    let cur_key = "__current_sheet__".to_string();
    let mut sheet_refs: Vec<(String, &HashMap<(u32, u32), XlsxCell>)> =
        Vec::with_capacity(other_sheets.len() + 1);
    sheet_refs.push((cur_key.clone(), &snapshot));
    for (name, map) in other_sheets {
        sheet_refs.push((name.clone(), map));
    }
    let lookup = MultiSheetLookup::new(&cur_key, sheet_refs, date1904);
    let mut ast_cache: HashMap<(String, u32, u32), Arc<ParsedFormula>> = HashMap::new();
    let mut memo = EvalMemo::new(cur_key.clone(), &mut ast_cache);
    let mut visiting: HashSet<(String, u32, u32)> = HashSet::new();

    for coord in formula_coords {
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
        let outcome = eval_cell_recursive(&cur_key, coord, &lookup, &mut memo, &mut visiting);
        if let Some(cell) = cells.get_mut(&coord) {
            match outcome {
                FormulaEvalOutcome::Verified(val) => {
                    cell.value = val;
                    cell.cache_state = Some(FormulaCacheState::Verified);
                }
                FormulaEvalOutcome::Error(err_code) => {
                    cell.value = XlsxCellValue::Error(err_code);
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

/// 大区间依赖观察器（> 5,000 格范围不逐格展开，按矩形边界精准匹配变更单元格）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RangeDepWatcher {
    pub formula_coord: WorkbookCellCoord,
    pub target_sheet_id: String,
    pub start: (u32, u32),
    pub end: (u32, u32),
}

impl RangeDepWatcher {
    pub fn matches(&self, coord: &WorkbookCellCoord) -> bool {
        coord.sheet_id == self.target_sheet_id
            && coord.row >= self.start.0
            && coord.row <= self.end.0
            && coord.col >= self.start.1
            && coord.col <= self.end.1
    }
}

/// S4 · 工作表级公式 DAG 依赖图（支持下游拓扑排序、大区间观察器与增量重算）。
#[derive(Debug, Default, Clone)]
pub struct FormulaDepGraph {
    /// `cell -> 所依赖的上游单元格集合`
    pub deps: HashMap<(u32, u32), Vec<(u32, u32)>>,
    /// `cell -> 依赖它的下游公式单元格集合`
    pub dependents: HashMap<(u32, u32), Vec<(u32, u32)>>,
    /// 超 5,000 格大区间观察器：`(formula_coord, start, end)`
    pub range_watchers: Vec<((u32, u32), (u32, u32), (u32, u32))>,
}

impl FormulaDepGraph {
    pub fn build(cells: &HashMap<(u32, u32), XlsxCell>) -> Self {
        let mut graph = Self::default();
        for (&coord, cell) in cells {
            let Some(ref formula) = cell.formula else {
                continue;
            };
            let Ok(parsed) = parse_formula_ast(formula) else {
                continue;
            };
            let mut refs: Vec<(u32, u32)> = parsed
                .point_deps
                .into_iter()
                .filter(|(sheet, _, _)| sheet.is_none())
                .map(|(_, r, c)| (r, c))
                .collect();
            refs.sort_unstable();
            refs.dedup();
            for &dep in &refs {
                graph.dependents.entry(dep).or_default().push(coord);
            }
            graph.deps.insert(coord, refs);
            for (sheet, start, end) in parsed.range_deps {
                if sheet.is_none() {
                    graph.range_watchers.push((coord, start, end));
                }
            }
        }
        graph
    }

    fn match_range_watchers(&self, coord: (u32, u32)) -> Vec<(u32, u32)> {
        self.range_watchers
            .iter()
            .filter(|(_, (r0, c0), (r1, c1))| {
                coord.0 >= *r0 && coord.0 <= *r1 && coord.1 >= *c0 && coord.1 <= *c1
            })
            .map(|(fc, _, _)| *fc)
            .collect()
    }

    /// 计算受 `changed` 影响的下游公式单元格的拓扑重算顺序（仅覆盖受影响子图，含大区间观察器命中）。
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
            for d in self.match_range_watchers(c) {
                if reachable.insert(d) {
                    queue.push_back(d);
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
            for d in self.match_range_watchers(cur) {
                if reachable.insert(d) {
                    queue.push_back(d);
                }
            }
        }
        if reachable.is_empty() {
            return Vec::new();
        }
        // Kahn 拓扑排序（环节点留在末尾由 eval_cell_recursive 检测 #CYCLE!）
        let mut indegree: HashMap<(u32, u32), usize> = HashMap::new();
        for &n in &reachable {
            let mut deg = self
                .deps
                .get(&n)
                .map(|ds| ds.iter().filter(|d| reachable.contains(d)).count())
                .unwrap_or(0);
            // 若 n 自身通过 range_watchers 依赖某个可达节点，计入入度
            for (fc, (r0, c0), (r1, c1)) in &self.range_watchers {
                if *fc == n {
                    deg += reachable
                        .iter()
                        .filter(|&&(r, c)| (r, c) != n && r >= *r0 && r <= *r1 && c >= *c0 && c <= *c1)
                        .count();
                }
            }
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
            for v in self.match_range_watchers(u) {
                if v != u {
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
    ch.is_alphabetic() || ch == '_' || ch == '$' || !ch.is_ascii()
}

fn is_sheet_name_char(ch: char) -> bool {
    ch.is_alphanumeric() || ch == '_' || ch == '.' || ch == '$' || !ch.is_ascii()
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
/// - 优先走 `parse_formula_ast` 一等 AST 提取（精确支持 `$A$1` / `Sheet2!A1` / `'带空格表名'!$B$2:$D$10`）；
/// - 对包含未支持语法的公式降级至词法扫描（同样支持 `$` 绝对锁）；
/// - 区域展开上限 5000 格，超上限区域交由 `RangeDepWatcher` 处理。
/**
 * @GOV
 * codes:    BR-DOC-DATA-004-QUERY-DOC-DOC-CONVERT-320
 * type:     QUERY
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-004
 * boundary: in=FormulaTextAndWorkbookSheetNames | out=WorkbookQualifiedCellReferences | effect=none | does_not=evaluateFormulaOrMutateCells
 */
pub fn collect_workbook_refs(formula: &str) -> Vec<(Option<String>, u32, u32)> {
    if let Ok(parsed) = parse_formula_ast(formula) {
        return parsed.point_deps;
    }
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
                i = k;
                continue;
            } else {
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
                let ref_text: String = chars[i..end].iter().collect();
                if let Some((lhs, rhs)) = ref_text.split_once(':') {
                    if let (Some((r0, c0)), Some((r1, c1))) =
                        (parse_ref_token(lhs), parse_ref_token(rhs))
                    {
                        expand_ref_rect(r0, c0, r1, c1, &mut out, None);
                    }
                } else if let Some((row, col)) = parse_ref_token(&ref_text) {
                    out.push((None, row, col));
                }
                i = end.max(i + 1);
                continue;
            }
        } else {
            i += 1;
            continue;
        }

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
                expand_ref_rect(r0, c0, r1, c1, &mut out, sheet_name.clone());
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

/// 工作簿级公式依赖图（跨工作表，含大区间 `RangeDepWatcher`）。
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
    /// 超 5,000 格大区间观察器列表（精准命中区间内任意改动而不撑爆点依赖图）。
    pub range_watchers: Vec<RangeDepWatcher>,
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
                let (point_deps, range_deps) = match parse_formula_ast(formula) {
                    Ok(parsed) => (parsed.point_deps, parsed.range_deps),
                    Err(_) => (collect_workbook_refs(formula), Vec::new()),
                };
                for (target_sheet_name, target_row, target_col) in point_deps {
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
                for (target_sheet_name, start, end) in range_deps {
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
                    if let Some(target_sheet_id) = target_sheet_id {
                        graph.range_watchers.push(RangeDepWatcher {
                            formula_coord: coord.clone(),
                            target_sheet_id,
                            start,
                            end,
                        });
                    }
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

    fn match_range_watchers(&self, coord: &WorkbookCellCoord) -> Vec<WorkbookCellCoord> {
        self.range_watchers
            .iter()
            .filter(|w| w.matches(coord))
            .map(|w| w.formula_coord.clone())
            .collect()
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
            for dependent in self.match_range_watchers(coord) {
                if reachable.insert(dependent.clone()) {
                    queue.push_back(dependent);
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
            for dependent in self.match_range_watchers(&current) {
                if reachable.insert(dependent.clone()) {
                    queue.push_back(dependent);
                }
            }
        }
        if reachable.is_empty() {
            return (Vec::new(), Vec::new());
        }
        let mut indegree: HashMap<WorkbookCellCoord, usize> = HashMap::new();
        for node in &reachable {
            let mut degree = self
                .deps
                .get(node)
                .map(|deps| deps.iter().filter(|dep| reachable.contains(*dep)).count())
                .unwrap_or(0);
            for watcher in &self.range_watchers {
                if &watcher.formula_coord == node {
                    degree += reachable
                        .iter()
                        .filter(|other| *other != node && watcher.matches(other))
                        .count();
                }
            }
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
            let mut newly_ready = Vec::new();
            if let Some(dependents) = self.dependents.get(&node) {
                for dependent in dependents {
                    if let Some(degree) = indegree.get_mut(dependent) {
                        *degree = degree.saturating_sub(1);
                        if *degree == 0 {
                            newly_ready.push(dependent.clone());
                        }
                    }
                }
            }
            for dependent in self.match_range_watchers(&node) {
                if dependent != node {
                    if let Some(degree) = indegree.get_mut(&dependent) {
                        *degree = degree.saturating_sub(1);
                        if *degree == 0 {
                            newly_ready.push(dependent);
                        }
                    }
                }
            }
            newly_ready.sort();
            newly_ready.dedup();
            ready.extend(newly_ready);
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

/// 跨工作表增量重算结果（WP-1.2）。
#[derive(Debug, Clone, Default)]
pub struct RecalcOutcome {
    pub evaluated_coords: Vec<(String, u32, u32)>,
    pub cyclic_coords: Vec<(String, u32, u32)>,
}

/// 工作簿级增量重算入口（WP-1.2：复用 `ast_cache` + `WorkbookDepGraph`（含 `RangeDepWatcher`）+ 原生跨表一等 AST + `date1904`）。
/// `sheets` 的键为工作表名（与公式中引用的表名一致）。
pub fn evaluate_workbook_incremental(
    sheets: &mut HashMap<String, HashMap<(u32, u32), XlsxCell>>,
    ast_cache: &mut HashMap<(String, u32, u32), Arc<ParsedFormula>>,
    changed_coords: &[(String, u32, u32)],
    date1904: bool,
) -> RecalcOutcome {
    let graph = {
        let graph_input: Vec<(String, String, &HashMap<(u32, u32), XlsxCell>)> = sheets
            .iter()
            .map(|(name, map)| (name.clone(), name.clone(), map))
            .collect();
        WorkbookDepGraph::build(&graph_input)
    };
    let changed: Vec<WorkbookCellCoord> = changed_coords
        .iter()
        .map(|(s, r, c)| WorkbookCellCoord {
            sheet_id: s.clone(),
            row: *r,
            col: *c,
        })
        .collect();
    let (ordered, cyclic) = graph.downstream_topo_order(&changed);

    // 同步纳入 changed 中自身就是公式格的坐标
    let mut targets: Vec<(String, u32, u32)> = Vec::new();
    let mut seen: HashSet<(String, u32, u32)> = HashSet::new();
    for (s, r, c) in changed_coords {
        let is_formula = sheets
            .get(s)
            .and_then(|m| m.get(&(*r, *c)))
            .map(|cell| cell.formula.is_some())
            .unwrap_or(false);
        if is_formula && seen.insert((s.clone(), *r, *c)) {
            targets.push((s.clone(), *r, *c));
        }
    }
    for node in &ordered {
        let key = (node.sheet_id.clone(), node.row, node.col);
        if seen.insert(key.clone()) {
            targets.push(key);
        }
    }
    let cyclic_coords: Vec<(String, u32, u32)> = cyclic
        .iter()
        .map(|n| (n.sheet_id.clone(), n.row, n.col))
        .collect();
    for key in &cyclic_coords {
        if let Some(cell) = sheets.get_mut(&key.0).and_then(|m| m.get_mut(&(key.1, key.2))) {
            cell.value = XlsxCellValue::Error("#CYCLE!".into());
            cell.cache_state = Some(FormulaCacheState::Error);
        }
    }

    if !targets.is_empty() {
        let snapshot = sheets.clone();
        let first_sheet = targets[0].0.clone();
        let lookup = MultiSheetLookup::new(
            &first_sheet,
            snapshot.iter().map(|(k, v)| (k.clone(), v)),
            date1904,
        );
        let mut memo = EvalMemo::new(first_sheet, ast_cache);
        let mut visiting: HashSet<(String, u32, u32)> = HashSet::new();

        for (sheet_name, row, col) in &targets {
            if let Some(formula) = snapshot
                .get(sheet_name)
                .and_then(|m| m.get(&(*row, *col)))
                .and_then(|c| c.formula.as_deref())
            {
                if formula.contains("#REF!") {
                    if let Some(cell) = sheets
                        .get_mut(sheet_name)
                        .and_then(|m| m.get_mut(&(*row, *col)))
                    {
                        cell.value = XlsxCellValue::Error("#REF!".into());
                        cell.cache_state = Some(FormulaCacheState::Error);
                    }
                    continue;
                }
            }
            let outcome = eval_cell_recursive(
                sheet_name,
                (*row, *col),
                &lookup,
                &mut memo,
                &mut visiting,
            );
            if let Some(cell) = sheets
                .get_mut(sheet_name)
                .and_then(|m| m.get_mut(&(*row, *col)))
            {
                match outcome {
                    FormulaEvalOutcome::Verified(val) => {
                        cell.value = val;
                        cell.cache_state = Some(FormulaCacheState::Verified);
                    }
                    FormulaEvalOutcome::Error(err_code) => {
                        cell.value = XlsxCellValue::Error(err_code);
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

    RecalcOutcome {
        evaluated_coords: targets,
        cyclic_coords,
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
    let sheet_key = "__sheet__";
    let lookup = SingleSheetLookup {
        sheet_name: sheet_key,
        cells: &snapshot,
        date1904: false,
    };
    let mut ast_cache: HashMap<(String, u32, u32), Arc<ParsedFormula>> = HashMap::new();
    let mut memo = EvalMemo::new(sheet_key.to_string(), &mut ast_cache);
    let mut visiting: HashSet<(String, u32, u32)> = HashSet::new();
    for &coord in &targets {
        let outcome = eval_cell_recursive(sheet_key, coord, &lookup, &mut memo, &mut visiting);
        if let Some(cell) = cells.get_mut(&coord) {
            match outcome {
                FormulaEvalOutcome::Verified(val) => {
                    cell.value = val;
                    cell.cache_state = Some(FormulaCacheState::Verified);
                }
                FormulaEvalOutcome::Error(err_code) => {
                    cell.value = XlsxCellValue::Error(err_code);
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
    let sheet_key = "__sheet__";
    let lookup = SingleSheetLookup {
        sheet_name: sheet_key,
        cells: &snapshot,
        date1904: false,
    };
    let mut ast_cache: HashMap<(String, u32, u32), Arc<ParsedFormula>> = HashMap::new();
    let mut memo = EvalMemo::new(sheet_key.to_string(), &mut ast_cache);
    let mut visiting: HashSet<(String, u32, u32)> = HashSet::new();
    let mut evaluated = Vec::new();
    for &coord in coords {
        if cells.get(&coord).and_then(|c| c.formula.as_deref()).is_none() {
            continue;
        }
        let outcome = eval_cell_recursive(sheet_key, coord, &lookup, &mut memo, &mut visiting);
        if let Some(cell) = cells.get_mut(&coord) {
            match outcome {
                FormulaEvalOutcome::Verified(val) => {
                    cell.value = val;
                    cell.cache_state = Some(FormulaCacheState::Verified);
                }
                FormulaEvalOutcome::Error(err_code) => {
                    cell.value = XlsxCellValue::Error(err_code);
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

    // covers: BR-DOC-DATA-004
    #[test]
    fn wp1_2_t_formula_01_cross_sheet_ast_dollar_deps_range_watcher_cycle_and_v_cache() {
        // 1. 3 表联动：汇总表含跨表 VLOOKUP / SUMIFS / AVERAGE（含空格不被当 0）/ $B$1 绝对锁 / 大区间 RangeDepWatcher / 跨表环
        let mut detail: HashMap<(u32, u32), XlsxCell> = HashMap::new();
        // 明细表 A2:D5 (rows 1..=4): 编码 | 分类 | 标签 | 金额（注意 row 3 的金额留空，检验 AVERAGE 不把空格当 0）
        detail.insert((1, 0), mk_text(1, 0, "SKU-1"));
        detail.insert((1, 1), mk_text(1, 1, "华东"));
        detail.insert((1, 3), mk_num(1, 3, 100.0));

        detail.insert((2, 0), mk_text(2, 0, "SKU-2"));
        detail.insert((2, 1), mk_text(2, 1, "华东"));
        detail.insert((2, 3), mk_num(2, 3, 200.0));

        detail.insert((3, 0), mk_text(3, 0, "SKU-3"));
        detail.insert((3, 1), mk_text(3, 1, "华南"));
        // (3, 3) 故意留空！AVERAGE(明细表!D2:D5) 应只对 3 个数值 (100, 200, 300) 求平均 = 200，绝不能误算为 150！

        detail.insert((4, 0), mk_text(4, 0, "SKU-4"));
        detail.insert((4, 1), mk_text(4, 1, "华东"));
        detail.insert((4, 3), mk_num(4, 3, 300.0));

        // 大区间远端格（row 6000 -> D6001）检验 > 5,000 格 RangeDepWatcher 增量触发
        detail.insert((6000, 3), mk_num(6000, 3, 400.0));

        let mut summary: HashMap<(u32, u32), XlsxCell> = HashMap::new();
        summary.insert((0, 1), mk_num(0, 1, 5.0)); // $B$1 = 5
        summary.insert((1, 0), mk_text(1, 0, "SKU-2")); // A2 = "SKU-2"
        // B2: 跨表 VLOOKUP（600 行大区，过去字符串展开直接失效）
        summary.insert(
            (1, 1),
            mk_formula(1, 1, "VLOOKUP(A2, 明细表!$A$2:$D$600, 4, FALSE)"),
        );
        // C2: 跨表 SUMIFS
        summary.insert(
            (1, 2),
            mk_formula(1, 2, "SUMIFS(明细表!$D$2:$D$600, 明细表!$B$2:$B$600, \"华东\")"),
        );
        // D2: 跨表 AVERAGE（含空格）
        summary.insert((1, 3), mk_formula(1, 3, "AVERAGE(明细表!D2:D5)"));
        // E2: 同表 $B$1 绝对锁依赖（过去 collect_workbook_refs 漏检 $ 前缀）
        summary.insert((1, 4), mk_formula(1, 4, "$B$1*10"));
        // F2: 跨表 > 5,000 格大区间观察器（D2:D7000 共 6,999 格）
        summary.insert((1, 5), mk_formula(1, 5, "SUM(明细表!D2:D7000)"));
        // G2: 跨表返回文本用于校验 <v> 缓存写回 t="str"（严禁 t="inlineStr"）
        summary.insert(
            (1, 6),
            mk_formula(1, 6, "INDEX(明细表!$B$2:$B$5, 1) & \"-合计\""),
        );

        // 第三张表：构造跨表循环引用（核对表!A1 <-> 汇总表!H2）
        summary.insert((1, 7), mk_formula(1, 7, "核对表!A1+1"));
        let mut audit_sheet: HashMap<(u32, u32), XlsxCell> = HashMap::new();
        audit_sheet.insert((0, 0), mk_formula(0, 0, "汇总表!H2+1"));

        let mut sheets: HashMap<String, HashMap<(u32, u32), XlsxCell>> = HashMap::new();
        sheets.insert("汇总表".into(), summary);
        sheets.insert("明细表".into(), detail);
        sheets.insert("核对表".into(), audit_sheet);

        let mut ast_cache: HashMap<(String, u32, u32), Arc<ParsedFormula>> = HashMap::new();
        // 首次修改明细表!D5 (row 4, col 3) 与汇总表!$B$1 (row 0, col 1) 及明细表!D6001 (row 6000, col 3) 与 核对表!A1
        let outcome = evaluate_workbook_incremental(
            &mut sheets,
            &mut ast_cache,
            &[
                ("明细表".into(), 4, 3),
                ("明细表".into(), 6000, 3),
                ("汇总表".into(), 0, 1),
                ("汇总表".into(), 1, 1),
                ("汇总表".into(), 1, 6),
                ("核对表".into(), 0, 0),
            ],
            false,
        );
        let sum_sheet = &sheets["汇总表"];
        assert_eq!(sum_sheet[&(1, 1)].value, XlsxCellValue::Number(200.0), "跨表 VLOOKUP 必须命中 SKU-2");
        assert_eq!(sum_sheet[&(1, 2)].value, XlsxCellValue::Number(600.0), "跨表 SUMIFS 华东合计 = 100+200+300");
        assert_eq!(sum_sheet[&(1, 3)].value, XlsxCellValue::Number(200.0), "跨表 AVERAGE 空格不得当 0");
        assert_eq!(sum_sheet[&(1, 4)].value, XlsxCellValue::Number(50.0), "$B$1 绝对锁必须触发增量重算");
        assert_eq!(sum_sheet[&(1, 5)].value, XlsxCellValue::Number(1000.0), ">5000 格 RangeDepWatcher 必须触发 SUM(D2:D7000)");
        assert_eq!(sum_sheet[&(1, 6)].value, XlsxCellValue::Text("华东-合计".into()));
        assert_eq!(sum_sheet[&(1, 7)].value, XlsxCellValue::Error("#CYCLE!".into()), "跨表循环引用必须标 #CYCLE!");
        assert!(!outcome.cyclic_coords.is_empty());
        assert!(!ast_cache.is_empty(), "AST 缓存必须命中并持久化解析结果");

        // 修改明细表!D6001 从 400 -> 900，再跑一次增量重算，验证 RangeDepWatcher 命中 F2 = 1500
        sheets
            .get_mut("明细表")
            .unwrap()
            .get_mut(&(6000, 3))
            .unwrap()
            .value = XlsxCellValue::Number(900.0);
        let outcome2 = evaluate_workbook_incremental(
            &mut sheets,
            &mut ast_cache,
            &[("明细表".into(), 6000, 3)],
            false,
        );
        assert!(outcome2.evaluated_coords.contains(&("汇总表".into(), 1, 5)));
        assert_eq!(sheets["汇总表"][&(1, 5)].value, XlsxCellValue::Number(1500.0));

        // 2. 验证公式 <v> 缓存写回（含字符串公式必须用 t="str" 严禁 t="inlineStr"，并通过 8 项严检门禁）
        let blank = crate::doc::native_xlsx::create_blank_xlsx_bytes(Some("汇总表")).unwrap();
        let (with_formulas, _) = crate::doc::native_xlsx::apply_cell_patches_to_bytes(
            &blank,
            &[
                crate::doc::native_xlsx::XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: 0,
                    col: 0,
                    action: crate::doc::native_xlsx::XlsxCellPatchOp::SetFormula {
                        formula: "100+200".into(),
                    },
                },
                crate::doc::native_xlsx::XlsxCellPatch {
                    sheet_id: "1".into(),
                    row: 0,
                    col: 1,
                    action: crate::doc::native_xlsx::XlsxCellPatchOp::SetFormula {
                        formula: "\"华东\"&\"-合计\"".into(),
                    },
                },
            ],
        )
        .unwrap();
        let mut caches = HashMap::new();
        caches.insert(("1".to_string(), 0, 0), XlsxCellValue::Number(300.0));
        caches.insert(("1".to_string(), 0, 1), XlsxCellValue::Text("华东-合计".into()));
        let cached_bytes =
            crate::doc::native_xlsx::write_verified_formula_caches_to_bytes(&with_formulas, &caches)
                .unwrap();
        crate::doc::xlsx_validator::validate_xlsx_bytes_strict(&cached_bytes).unwrap();
        // 读取磁盘 XML 确认 B1 使用 t="str" + <v>华东-合计</v> 且不含 inlineStr
        let mut z = zip::ZipArchive::new(std::io::Cursor::new(cached_bytes.as_slice())).unwrap();
        let mut s_xml = String::new();
        std::io::Read::read_to_string(&mut z.by_name("xl/worksheets/sheet1.xml").unwrap(), &mut s_xml).unwrap();
        assert!(s_xml.contains("<c r=\"A1\"><f>100+200</f><v>300</v></c>"), "A1 数值公式缓存缺失: {s_xml}");
        assert!(
            s_xml.contains("<c r=\"B1\" t=\"str\"><f>&quot;华东&quot;&amp;&quot;-合计&quot;</f><v>华东-合计</v></c>"),
            "B1 字符串公式缓存必须使用 t=\"str\" + <v>: {s_xml}"
        );
        assert!(!s_xml.contains("inlineStr"), "公式格严禁出现 t=\"inlineStr\"");
    }

    // covers: BR-DOC-DATA-004
    #[test]
    fn wp1_2_t_formula_02_five_bug_fixes_date1904_and_16_business_finance_functions() {
        let mut cells: HashMap<(u32, u32), XlsxCell> = HashMap::new();

        // 数据区（第 0~5 行）：
        // A1:A4 = 10, 20, (空), 40；B1:B4 = 1, 2, 999, 4 → CORREL(A1:A4, B1:B4) 必须跳过第 3 对并精确对齐得 1.0！
        cells.insert((0, 0), mk_num(0, 0, 10.0));
        cells.insert((1, 0), mk_num(1, 0, 20.0));
        // (2, 0) 空！
        cells.insert((3, 0), mk_num(3, 0, 40.0));
        cells.insert((0, 1), mk_num(0, 1, 1.0));
        cells.insert((1, 1), mk_num(1, 1, 2.0));
        cells.insert((2, 1), mk_num(2, 1, 999.0));
        cells.insert((3, 1), mk_num(3, 1, 4.0));

        // C1:C3 全正现金流（100, 200, 300）用于验证 IRR 必须报 #NUM!
        cells.insert((0, 2), mk_num(0, 2, 100.0));
        cells.insert((1, 2), mk_num(1, 2, 200.0));
        cells.insert((2, 2), mk_num(2, 2, 300.0));

        // D1:D3 分类 & E1:E3 金额用于 AVERAGEIFS / MAXIFS / MINIFS / SUBTOTAL / STDEV / RANK.EQ
        cells.insert((0, 3), mk_text(0, 3, "A"));
        cells.insert((1, 3), mk_text(1, 3, "A"));
        cells.insert((2, 3), mk_text(2, 3, "B"));
        cells.insert((0, 4), mk_num(0, 4, 10.0));
        cells.insert((1, 4), mk_num(1, 4, 30.0));
        cells.insert((2, 4), mk_num(2, 4, 50.0));

        // F1:F3 现金流与 G1:G3 日期用于 XIRR / XNPV（2026-01-01 投 -1000，2027-01-01 收 +1100 → XIRR == 10%）
        cells.insert((0, 5), mk_num(0, 5, -1000.0));
        cells.insert((1, 5), mk_num(1, 5, 1100.0));
        cells.insert((0, 6), mk_formula(0, 6, "DATE(2026,1,1)"));
        cells.insert((1, 6), mk_formula(1, 6, "DATE(2027,1,1)"));

        // --- 5 大算错修复断言 ---
        // 1. EDATE(2026-01-31, 1) == DATE(2026, 2, 28)（闰年 2024-01-31 +1月 == 2024-02-29）
        cells.insert((10, 0), mk_formula(10, 0, "EDATE(DATE(2026,1,31), 1) = DATE(2026,2,28)"));
        cells.insert((10, 1), mk_formula(10, 1, "EDATE(DATE(2024,1,31), 1) = DATE(2024,2,29)"));
        // 2. CORREL 含空对齐 == 1.0
        cells.insert((10, 2), mk_formula(10, 2, "CORREL(A1:A4, B1:B4)"));
        // 3. IRR 无变号/不收敛必须报 #NUM!
        cells.insert((10, 3), mk_formula(10, 3, "IRR(C1:C3)"));
        // 4. NPER 分子分母同负合法情形：NPER(0.05, -100, 0, 552.563125) ≈ 5（adj=-100, fv*r=27.63 -> num<0, den=-100<0）
        cells.insert((10, 4), mk_formula(10, 4, "NPER(0.05, -100, 0, 552.563125)"));
        // 5. SEARCH 变长 Unicode（土耳其语 İ / 中文）+ 通配符零 panic 且按字符计位
        cells.insert((10, 5), mk_formula(10, 5, "SEARCH(\"中*\", \"Aİ中文\")"));

        // --- 16 项刚需业务/财务函数断言 ---
        cells.insert((11, 0), mk_formula(11, 0, "SWITCH(\"B\", \"A\", 1, \"B\", 2, 99)"));
        cells.insert((11, 1), mk_formula(11, 1, "WEEKDAY(DATE(2026,1,5), 2)")); // 2026-01-05 是周一 -> 1
        cells.insert((11, 2), mk_formula(11, 2, "ROW()")); // row 11 -> 12
        cells.insert((11, 3), mk_formula(11, 3, "COLUMN()")); // col 3 -> 4
        cells.insert((11, 4), mk_formula(11, 4, "STDEV(E1:E3)")); // std_s(10,30,50) = 20
        cells.insert((11, 5), mk_formula(11, 5, "HYPERLINK(\"https://example.com\", \"官网\")"));
        cells.insert((11, 6), mk_formula(11, 6, "SUBTOTAL(9, E1:E3)")); // SUM = 90
        cells.insert((11, 7), mk_formula(11, 7, "AVERAGEIFS(E1:E3, D1:D3, \"A\")")); // 20
        cells.insert((12, 0), mk_formula(12, 0, "MAXIFS(E1:E3, D1:D3, \"A\")")); // 30
        cells.insert((12, 1), mk_formula(12, 1, "MINIFS(E1:E3, D1:D3, \"A\")")); // 10
        cells.insert((12, 2), mk_formula(12, 2, "WORKDAY(DATE(2026,1,2), 1) = DATE(2026,1,5)")); // 周五 + 1 工作日 = 下周一
        cells.insert((12, 3), mk_formula(12, 3, "XIRR(F1:F2, G1:G2)")); // 0.10
        cells.insert((12, 4), mk_formula(12, 4, "XNPV(0.1, F1:F2, G1:G2)")); // 0.0
        cells.insert((12, 5), mk_formula(12, 5, "RANK.EQ(30, E1:E3)")); // 2
        cells.insert((12, 6), mk_formula(12, 6, "ROWS(A1:D10)")); // 10
        cells.insert((12, 7), mk_formula(12, 7, "COLUMNS(A1:D10)")); // 4

        evaluate_sheet_cells(&mut cells);

        assert_eq!(cells[&(10, 0)].value, XlsxCellValue::Bool(true), "EDATE(2026-01-31,1) 必为 2026-02-28");
        assert_eq!(cells[&(10, 1)].value, XlsxCellValue::Bool(true), "EDATE(2024-01-31,1) 必为 2024-02-29");
        match cells[&(10, 2)].value {
            XlsxCellValue::Number(v) => assert!((v - 1.0).abs() < 1e-9, "CORREL 对齐后应为 1.0，实际 {v}"),
            ref other => panic!("CORREL 预期数值 1.0，实际 {other:?}"),
        }
        assert_eq!(cells[&(10, 3)].value, XlsxCellValue::Error("#NUM!".into()), "IRR 全正必须报 #NUM!");
        match cells[&(10, 4)].value {
            XlsxCellValue::Number(v) => assert!((v - 5.0).abs() < 1e-5, "NPER 同负应约等于 5.0，实际 {v}"),
            ref other => panic!("NPER 预期约 5.0，实际 {other:?}"),
        }
        assert_eq!(cells[&(10, 5)].value, XlsxCellValue::Number(3.0), "SEARCH 变长 Unicode 应返回第 3 个字符");

        assert_eq!(cells[&(11, 0)].value, XlsxCellValue::Number(2.0));
        assert_eq!(cells[&(11, 1)].value, XlsxCellValue::Number(1.0));
        assert_eq!(cells[&(11, 2)].value, XlsxCellValue::Number(12.0));
        assert_eq!(cells[&(11, 3)].value, XlsxCellValue::Number(4.0));
        match cells[&(11, 4)].value {
            XlsxCellValue::Number(v) => assert!((v - 20.0).abs() < 1e-9, "STDEV 预期 20.0，实际 {v}"),
            ref other => panic!("STDEV 预期 20.0，实际 {other:?}"),
        }
        assert_eq!(cells[&(11, 5)].value, XlsxCellValue::Text("官网".into()));
        assert_eq!(cells[&(11, 6)].value, XlsxCellValue::Number(90.0));
        assert_eq!(cells[&(11, 7)].value, XlsxCellValue::Number(20.0));
        assert_eq!(cells[&(12, 0)].value, XlsxCellValue::Number(30.0));
        assert_eq!(cells[&(12, 1)].value, XlsxCellValue::Number(10.0));
        assert_eq!(cells[&(12, 2)].value, XlsxCellValue::Bool(true));
        match cells[&(12, 3)].value {
            XlsxCellValue::Number(v) => assert!((v - 0.1).abs() < 1e-6, "XIRR 预期 0.10，实际 {v}"),
            ref other => panic!("XIRR 预期 0.10，实际 {other:?}"),
        }
        match cells[&(12, 4)].value {
            XlsxCellValue::Number(v) => assert!(v.abs() < 1e-6, "XNPV 预期 0.0，实际 {v}"),
            ref other => panic!("XNPV 预期 0.0，实际 {other:?}"),
        }
        assert_eq!(cells[&(12, 5)].value, XlsxCellValue::Number(2.0));
        assert_eq!(cells[&(12, 6)].value, XlsxCellValue::Number(10.0));
        assert_eq!(cells[&(12, 7)].value, XlsxCellValue::Number(4.0));

        // --- date1904 = true 纪元专项验证 ---
        let mut cells_1904: HashMap<(u32, u32), XlsxCell> = HashMap::new();
        cells_1904.insert((0, 0), mk_formula(0, 0, "DATE(1904, 1, 1)"));
        cells_1904.insert((0, 1), mk_formula(0, 1, "YEAR(0)"));
        cells_1904.insert((0, 2), mk_formula(0, 2, "EDATE(DATE(2026,1,31), 1) = DATE(2026,2,28)"));
        evaluate_sheet_cells_with_epoch(&mut cells_1904, true);
        assert_eq!(cells_1904[&(0, 0)].value, XlsxCellValue::Number(0.0), "1904 纪元下 1904-01-01 序列号必为 0");
        assert_eq!(cells_1904[&(0, 1)].value, XlsxCellValue::Number(1904.0), "1904 纪元下 YEAR(0) 必为 1904");
        assert_eq!(cells_1904[&(0, 2)].value, XlsxCellValue::Bool(true));
    }
}
