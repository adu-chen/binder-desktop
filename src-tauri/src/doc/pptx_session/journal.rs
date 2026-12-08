//! Tombstoneable transaction journal (PPT-1.1).
//!
//! Every applied batch becomes one [`PptxTransaction`]. The live package is a pure
//! function of `origin_bytes + journal[..cursor]` (minus tombstoned entries), so a
//! single proposal can be rejected by tombstoning only its transactions and replaying
//! the rest — sibling proposals and later manual edits survive, and the undo stack is
//! never destroyed.

use std::sync::atomic::{AtomicU64, Ordering};

use super::*;

static TX_SEQ: AtomicU64 = AtomicU64::new(1);

/// Who produced a transaction. `AgentAccepted` is stamped when the user accepts a card.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum PptxTxOrigin {
    Manual,
    AgentDraft,
    AgentAccepted,
}

/// One immutable journal entry.
#[derive(Debug, Clone)]
pub(crate) struct PptxTransaction {
    /// Monotonic id retained for journal forensics/receipts.
    #[allow(dead_code)]
    pub(crate) tx_id: u64,
    pub(crate) origin: PptxTxOrigin,
    pub(crate) proposal_id: Option<String>,
    pub(crate) tombstoned: bool,
    pub(crate) ops: Vec<PptxOp>,
    pub(crate) footprint: BTreeSet<String>,
}

impl PptxTransaction {
    fn new(origin: PptxTxOrigin, proposal_id: Option<String>, ops: &[PptxOp]) -> Self {
        let mut footprint = BTreeSet::new();
        for op in ops {
            footprint.extend(op_footprint(op));
        }
        Self {
            tx_id: TX_SEQ.fetch_add(1, Ordering::Relaxed),
            origin,
            proposal_id,
            tombstoned: false,
            ops: ops.to_vec(),
            footprint,
        }
    }
}

/// Slide parts (and `object:<slide>::<shape>` keys) touched by one op.
pub(crate) fn op_footprint(op: &PptxOp) -> BTreeSet<String> {
    let mut out = BTreeSet::new();
    let mut slide = |part: &str| {
        out.insert(part.to_owned());
    };
    match op {
        PptxOp::SetText { target, .. }
        | PptxOp::ReplaceTextRun { target, .. }
        | PptxOp::SetTextStyle { target, .. }
        | PptxOp::SetRunTextStyle { target, .. }
        | PptxOp::SetGeometry { target, .. }
        | PptxOp::SetShapeStyle { target, .. }
        | PptxOp::DeleteObject { target }
        | PptxOp::SetTableCell { target, .. }
        | PptxOp::SetChartPoint { target, .. }
        | PptxOp::SetPictureCrop { target, .. }
        | PptxOp::ReorderObject { target, .. }
        | PptxOp::UngroupObjects { target }
        | PptxOp::ReplacePicture { target, .. }
        | PptxOp::MergeTableCells { target, .. }
        | PptxOp::SplitTableCells { target, .. }
        | PptxOp::SetTableCellStyle { target, .. }
        | PptxOp::SetObjectAnimation { target, .. }
        | PptxOp::AddTableRow { target, .. }
        | PptxOp::DeleteTableRow { target, .. }
        | PptxOp::AddTableCol { target, .. }
        | PptxOp::DeleteTableCol { target, .. }
        | PptxOp::SetTableStyleFlags { target, .. } => {
            slide(&target.slide_part);
            out.insert(format!("object:{}::{}", target.slide_part, target.shape_id));
        }
        PptxOp::InsertPicture { slide_part, .. }
        | PptxOp::InsertTextbox { slide_part, .. }
        | PptxOp::InsertShape { slide_part, .. }
        | PptxOp::InsertTable { slide_part, .. }
        | PptxOp::AddSlide {
            insert_after_slide_part: Some(slide_part),
        }
        | PptxOp::AddSlideWithLayout {
            insert_after_slide_part: Some(slide_part),
            ..
        }
        | PptxOp::DuplicateSlide { slide_part }
        | PptxOp::DeleteSlide { slide_part }
        | PptxOp::SetSlideNotes { slide_part, .. }
        | PptxOp::SetSlideBackground { slide_part, .. }
        | PptxOp::SetSlideTransition { slide_part, .. }
        | PptxOp::SetSlideHidden { slide_part, .. }
        | PptxOp::InsertChart { slide_part, .. }
        | PptxOp::GroupObjects { slide_part, .. } => slide(slide_part),
        PptxOp::AddSlide {
            insert_after_slide_part: None,
        }
        | PptxOp::AddSlideWithLayout {
            insert_after_slide_part: None,
            ..
        }
        | PptxOp::ImportSlideFromBytes {
            insert_after_slide_part: None,
            ..
        } => {
            out.insert("deck".to_owned());
        }
        PptxOp::ImportSlideFromBytes {
            insert_after_slide_part: Some(part),
            ..
        }
        | PptxOp::SetSlideLayout {
            slide_part: part, ..
        } => slide(part),
        PptxOp::ReorderSlides { .. }
        | PptxOp::SetSlideSize { .. }
        | PptxOp::SetThemeAccentColor { .. }
        | PptxOp::GenerateOutlineSlides { .. }
        | PptxOp::ApplyDeckUniformStyle { .. } => {
            out.insert("deck".to_owned());
        }
    }
    out
}

impl Session {
    /// Apply a batch and record it as a journal transaction.
    pub(crate) fn apply_ops_with(
        &mut self,
        expected: u64,
        ops: &[PptxOp],
        origin: PptxTxOrigin,
        proposal_id: Option<String>,
    ) -> Result<ApplyOutcome> {
        if expected != self.revision {
            return Err("stale session revision".into());
        }
        if ops.is_empty() {
            return Ok(self.outcome(BTreeSet::new()));
        }
        let mut stage = self.live.clone();
        let mut affected = BTreeSet::new();
        for op in ops {
            apply_single_op(&mut stage, op, &mut affected)?;
        }
        self.commit_transaction(stage, ops, origin, proposal_id);
        Ok(self.outcome(affected))
    }

    fn commit_transaction(
        &mut self,
        stage: Package,
        ops: &[PptxOp],
        origin: PptxTxOrigin,
        proposal_id: Option<String>,
    ) {
        self.live = stage;
        self.journal.truncate(self.cursor);
        self.journal
            .push(PptxTransaction::new(origin, proposal_id, ops));
        self.cursor += 1;
        self.revision += 1;
    }

    fn outcome(&self, affected: BTreeSet<String>) -> ApplyOutcome {
        ApplyOutcome {
            revision: self.revision,
            affected_slide_parts: affected.into_iter().collect(),
            undo_depth: self.undo_depth(),
            redo_depth: self.redo_depth(),
        }
    }

    /// Rebuild the live package from `origin_bytes` by replaying `journal[..cursor]`.
    fn rebuild_live(&mut self) -> Result<()> {
        let mut replayed = Session::open(self.origin_bytes.to_vec())?;
        for tx in self.journal[..self.cursor].iter() {
            if tx.tombstoned {
                continue;
            }
            let mut affected = BTreeSet::new();
            for op in &tx.ops {
                apply_single_op(&mut replayed.live, op, &mut affected)?;
            }
        }
        self.live = replayed.live;
        Ok(())
    }

    pub(crate) fn undo_transaction(&mut self) -> Result<ApplyOutcome> {
        if self.cursor == 0 {
            return Err("nothing to undo".into());
        }
        self.cursor -= 1;
        self.rebuild_live()?;
        self.revision += 1;
        Ok(self.outcome(BTreeSet::new()))
    }

    pub(crate) fn redo_transaction(&mut self) -> Result<ApplyOutcome> {
        if self.cursor >= self.journal.len() {
            return Err("nothing to redo".into());
        }
        self.cursor += 1;
        self.rebuild_live()?;
        self.revision += 1;
        Ok(self.outcome(BTreeSet::new()))
    }

    /// Structural ops change the slide list/order; replaying them in place is not enough for an
    /// incremental page patch, so reject must ask the host for a full reload.
    fn op_changes_deck_structure(op: &PptxOp) -> bool {
        matches!(
            op,
            PptxOp::AddSlide { .. }
                | PptxOp::AddSlideWithLayout { .. }
                | PptxOp::DuplicateSlide { .. }
                | PptxOp::DeleteSlide { .. }
                | PptxOp::ReorderSlides { .. }
                | PptxOp::ImportSlideFromBytes { .. }
                | PptxOp::GenerateOutlineSlides { .. }
                | PptxOp::SetSlideSize { .. }
        )
    }

    /// Tombstone every transaction belonging to `proposal_id` and replay the survivors.
    /// Returns `(outcome, affected_slide_parts, full_reload_needed)`.
    pub(crate) fn reject_proposal(
        &mut self,
        proposal_id: &str,
    ) -> Result<(ApplyOutcome, BTreeSet<String>, bool)> {
        let mut affected = BTreeSet::new();
        let mut hit = false;
        let mut structural = false;
        for tx in self.journal.iter_mut().take(self.cursor) {
            if tx.proposal_id.as_deref() == Some(proposal_id) && !tx.tombstoned {
                tx.tombstoned = true;
                hit = true;
                if tx.ops.iter().any(Self::op_changes_deck_structure) {
                    structural = true;
                }
                affected.extend(tx.footprint.iter().filter(|k| !k.starts_with("object:")).cloned());
            }
        }
        if structural {
            affected.insert("deck".to_owned());
        }
        if hit {
            self.rebuild_live()?;
            self.revision += 1;
        }
        Ok((self.outcome(affected.clone()), affected, structural))
    }

    /// Proposal ids whose draft transactions are still active in the written package.
    pub(crate) fn active_agent_proposals(&self) -> Vec<String> {
        let mut out = BTreeSet::new();
        for tx in self.journal[..self.cursor].iter() {
            if tx.tombstoned {
                continue;
            }
            if matches!(tx.origin, PptxTxOrigin::AgentDraft) {
                if let Some(id) = &tx.proposal_id {
                    out.insert(id.clone());
                }
            }
        }
        out.into_iter().collect()
    }

    /// Mark a draft proposal as accepted in the journal (accept path).
    pub(crate) fn accept_proposal(&mut self, proposal_id: &str) {
        for tx in self.journal[..self.cursor].iter_mut() {
            if tx.proposal_id.as_deref() == Some(proposal_id)
                && tx.origin == PptxTxOrigin::AgentDraft
            {
                tx.origin = PptxTxOrigin::AgentAccepted;
            }
        }
    }

}
