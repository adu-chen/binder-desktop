//! PI-DOC-01/03 · 转换生命周期 SM-DOC-01 + 转换管线边界 · DOC-CONVERT
//! 规则：BR-DOC-STATE-001（转换生命周期）/ BR-DOC-DATA-001（管线必经/双链分离/依赖缺失明确报错）
//!
//! 承接 A-DOC-M-S-01 SM-DOC-01：打开转换失败→OpenError **不建立编辑会话**（对接 SM-ED-01 loadFail/
//! parseFail）；保存转换/落盘失败→SaveError **原 docx 保持不变**（原子经 WS BR-WS-PERSIST-001）、无半成品；
//! 失败可重试；Idle 为起止态（循环生命周期）。BR-DOC-DATA-001：docx 解析/生成必经 DOC 管线——**编辑链
//! （NativeOoxml 纯 Rust 引擎）与预览链（NativePreview 只读引擎）完全分离**、不共享中间态；转换全程本地不上行；
//! **异常回统一错误形状、不静默降级**。

/// SM-DOC-01 状态（A-DOC-M-S-01）。Idle 为起止态（循环，无破坏性残留）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DocConvertState {
    Idle,
    OpenConverting,
    Ready,
    OpenError,
    SaveConverting,
    SaveError,
}

/// SM-DOC-01 事件。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DocConvertEvent {
    OpenDocx,
    ConvertOk,
    ConvertFail,
    SaveDocx,
    SaveConvertOk,
    SaveConvertFail,
    Retry,
    Close,
}

/// 转换链（双链分离：编辑链 NativeOoxml / 预览链 NativePreview，不共享中间态）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ConvertChain {
    Edit,    // 编辑链 → NativeOoxml
    Preview, // 预览链 → NativePreview
}

/// 转换工具。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ConvertTool {
    NativeOoxml,
    NativePreview,
}

/// 是否回到起止态（Idle）。
pub fn is_idle(state: DocConvertState) -> bool {
    matches!(state, DocConvertState::Idle)
}

/**
 * @GOV
 * codes:    BR-DOC-STATE-001-RB-DOC-DOC-CONVERT-001
 * type:     RB
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-STATE-001
 * boundary: in=DocConvertEvent | out=DocConvertState(convertFailNoSessionSaveFailOriginalIntactRetryable)
 */
/// SM-DOC-01 转移引擎（BR-DOC-STATE-001）：openDocx→OpenConverting；convertFail→OpenError（**不建编辑
/// 会话**）；convertOk→Ready；saveDocx→SaveConverting；saveConvertFail→SaveError（**原 docx 不变、无半
/// 成品**）；OpenError/SaveError 可 retry 或 close 回 Idle。返回 `None` = 无合法转移（含：未经转换不得
/// Ready/落盘成功，失败态不直接成功）。
pub fn transition(state: DocConvertState, event: DocConvertEvent) -> Option<DocConvertState> {
    use DocConvertEvent::*;
    use DocConvertState::*;
    let next = match (state, event) {
        (Idle, OpenDocx) => OpenConverting,
        (OpenConverting, ConvertOk) => Ready,
        (OpenConverting, ConvertFail) => OpenError, // 不建立编辑会话
        (OpenError, Retry) => OpenConverting,
        (OpenError, Close) => Idle,
        (Ready, SaveDocx) => SaveConverting,
        (SaveConverting, SaveConvertOk) => Ready, // 原子替换完成
        (SaveConverting, SaveConvertFail) => SaveError, // 原 docx 保持不变
        (SaveError, Retry) => SaveConverting,
        (SaveError, Close) => Idle, // 经用户确认（脏态处置归 SM-ED-01）
        (Ready, Close) => Idle,
        // 其余无合法转移（未经 OpenConverting+convertOk 不得 Ready；失败态不直接成功；Idle 不直接 Ready）。
        _ => return None,
    };
    Some(next)
}

/**
 * @GOV
 * codes:    BR-DOC-DATA-001-GUARD-DOC-DOC-CONVERT-001
 * type:     GUARD
 * chain:    DOC-CONVERT
 * rules:    BR-DOC-DATA-001
 * boundary: in=ConvertChain | out=ConvertTool(editNativeOoxmlPreviewNativePreviewZeroSilentFallback)
 */
/// 双链分离的工具映射（BR-DOC-DATA-001）：编辑链 NativeOoxml、预览链 NativePreview，职责唯一对应、互不共享。
pub fn tool_for(chain: ConvertChain) -> ConvertTool {
    match chain {
        ConvertChain::Edit => ConvertTool::NativeOoxml,
        ConvertChain::Preview => ConvertTool::NativePreview,
    }
}

#[cfg(test)]
mod tests {
    use super::DocConvertEvent::*;
    use super::DocConvertState::*;
    use super::*;

    // covers: BR-DOC-STATE-001
    // 打开转换失败不建会话；保存转换失败原文件不变；失败可重试/关闭；正路往返。
    #[test]
    fn lifecycle_fail_isolation_and_retry() {
        assert_eq!(transition(Idle, OpenDocx), Some(OpenConverting));
        // 打开失败 → OpenError（不建编辑会话），可重试/放弃
        assert_eq!(transition(OpenConverting, ConvertFail), Some(OpenError));
        assert_eq!(transition(OpenError, Retry), Some(OpenConverting));
        assert_eq!(transition(OpenError, Close), Some(Idle));
        // 正路：打开成功 → Ready → 保存
        assert_eq!(transition(OpenConverting, ConvertOk), Some(Ready));
        assert_eq!(transition(Ready, SaveDocx), Some(SaveConverting));
        assert_eq!(transition(SaveConverting, SaveConvertOk), Some(Ready));
        // 保存失败 → SaveError（原 docx 不变），可重试
        assert_eq!(transition(SaveConverting, SaveConvertFail), Some(SaveError));
        assert_eq!(transition(SaveError, Retry), Some(SaveConverting));
        assert_eq!(transition(Ready, Close), Some(Idle));
        assert!(is_idle(Idle) && !is_idle(Ready));
    }

    // covers: BR-DOC-STATE-001
    // forbidden：未经 OpenConverting+convertOk 不得 Ready；失败态不直接成功；Idle 不直达 Ready。
    #[test]
    fn forbidden_transitions_return_none() {
        assert_eq!(transition(Idle, ConvertOk), None, "Idle 不得直达 Ready");
        assert_eq!(transition(OpenError, ConvertOk), None, "失败态不直接成功");
        assert_eq!(transition(SaveError, SaveConvertOk), None);
        assert_eq!(transition(Ready, ConvertOk), None);
        assert_eq!(transition(Idle, SaveDocx), None);
    }

    // covers: BR-DOC-DATA-001
    // 双链分离：编辑链→NativeOoxml、预览链→NativePreview，互不共享。
    #[test]
    fn chain_separation_routes_edit_and_preview_independently() {
        assert_eq!(tool_for(ConvertChain::Edit), ConvertTool::NativeOoxml);
        assert_eq!(tool_for(ConvertChain::Preview), ConvertTool::NativePreview);
        assert_ne!(
            tool_for(ConvertChain::Edit),
            tool_for(ConvertChain::Preview)
        );
    }
}
