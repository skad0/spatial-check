//! Pure Rust geometry-first visual layout verification engine.
//!
//! Deep-module seams:
//! - [`model`] — Canonical `SpatialSnapshot`, `SpatialNode`, `Finding`, `SpatialReport`, and options.
//! - [`audit`] — Single-state layout lint (`audit(&snapshots, &opts)`), zero baseline required.
//! - [`diff`] — Before/after regression detection (`diff(&before, &after, &opts)`) with the
//!   Intentional vs. Coincidental Alignment Filter.
//! - [`recordings`] — SHA-256 content-addressed single-state & multi-step journey recordings
//!   with symlink-safe atomic writes and path-traversal guards.

pub mod audit;
mod detect;
mod matching;
pub mod diff;
pub mod model;
#[cfg(not(target_arch = "wasm32"))]
pub mod recordings;
#[cfg(target_arch = "wasm32")]
pub mod wasm;

pub use audit::{audit, validate_forbidden_text};
pub use diff::diff;
pub use model::{
    AuditOptions, BrokenWord, DiffOptions, Finding, FindingKind, Occlusion, Rect, ReportMode, RuleFilter, RuleSetting, Severity,
    SpatialNode, SpatialReport, SpatialSnapshot,
};
#[cfg(not(target_arch = "wasm32"))]
pub use recordings::{
    RecordedFailure, RecordedJourney, RecordedJourneyManifest, RecordedStep, RecordedStepManifest, RecordingError,
    ReplayRecordingResult, SaveRecordingResult, StepReplayResult, replay_recording,
    save_recording, sha256_hex,
};
