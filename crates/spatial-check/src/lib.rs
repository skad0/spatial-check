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
pub mod diff;
pub mod model;
pub mod recordings;

pub use audit::audit;
pub use diff::diff;
pub use model::{
    AuditOptions, DiffOptions, Finding, FindingKind, Rect, ReportMode, Severity, SpatialNode,
    SpatialReport, SpatialSnapshot,
};
pub use recordings::{
    RecordedJourney, RecordedJourneyManifest, RecordedStep, RecordedStepManifest, RecordingError,
    ReplayRecordingResult, SaveRecordingResult, StepReplayResult, replay_recording,
    save_recording, sha256_hex,
};
