//! Canonical data model matching `INTERFACE.md`.
//!
//! All wire types serialize and deserialize as `camelCase` JSON (`SCREAMING_SNAKE_CASE`
//! for [`FindingKind`]) with sensible `#[serde(default)]` values for partial fixtures.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Axis-aligned rectangle in CSS pixels.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Rect {
    #[serde(default)]
    pub x: f64,
    #[serde(default)]
    pub y: f64,
    #[serde(default)]
    pub w: f64,
    #[serde(default)]
    pub h: f64,
}

impl Rect {
    pub const fn new(x: f64, y: f64, w: f64, h: f64) -> Self {
        Self { x, y, w, h }
    }

    #[inline]
    pub fn right(self) -> f64 {
        self.x + self.w
    }

    #[inline]
    pub fn bottom(self) -> f64 {
        self.y + self.h
    }

    #[inline]
    pub fn center_x(self) -> f64 {
        self.x + self.w * 0.5
    }

    #[inline]
    pub fn center_y(self) -> f64 {
        self.y + self.h * 0.5
    }

    /// Horizontal and vertical overlap lengths between two rectangles (clamped to `>= 0.0`).
    #[inline]
    pub fn overlap_xy(self, other: Self) -> (f64, f64) {
        let ox = (self.right().min(other.right()) - self.x.max(other.x)).max(0.0);
        let oy = (self.bottom().min(other.bottom()) - self.y.max(other.y)).max(0.0);
        (ox, oy)
    }

    /// Area of intersection between two rectangles (`0.0` if disjoint).
    #[inline]
    pub fn intersection_area(self, other: Self) -> f64 {
        let (ox, oy) = self.overlap_xy(other);
        ox * oy
    }

    /// Euclidean distance between the closest edges of two rectangles (`0.0` if touching/overlapping).
    #[inline]
    pub fn distance_to(self, other: Self) -> f64 {
        let dx = (other.x - self.right())
            .max(self.x - other.right())
            .max(0.0);
        let dy = (other.y - self.bottom())
            .max(self.y - other.bottom())
            .max(0.0);
        (dx * dx + dy * dy).sqrt()
    }
}

fn default_display() -> String {
    "block".to_string()
}

fn default_position() -> String {
    "static".to_string()
}

fn default_overflow() -> String {
    "visible".to_string()
}

fn is_clip_token(value: &str) -> bool {
    let trimmed = value.trim();
    trimmed.eq_ignore_ascii_case("hidden") || trimmed.eq_ignore_ascii_case("clip")
}

fn is_scroll_token(value: &str) -> bool {
    let trimmed = value.trim();
    trimmed.eq_ignore_ascii_case("auto") || trimmed.eq_ignore_ascii_case("scroll")
}

/// A single visible rendered node captured from a UI runtime.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpatialNode {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub parent_id: Option<String>,
    #[serde(default)]
    pub tag: String,
    #[serde(default)]
    pub role: Option<String>,
    #[serde(default)]
    pub label: Option<String>,
    #[serde(default)]
    pub rect: Rect,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub viewport_rect: Option<Rect>,
    #[serde(default = "default_display")]
    pub display: String,
    #[serde(default = "default_position")]
    pub position: String,
    #[serde(default = "default_overflow")]
    pub overflow: String,
    #[serde(default = "default_overflow")]
    pub overflow_x: String,
    #[serde(default = "default_overflow")]
    pub overflow_y: String,
    #[serde(default)]
    pub scroll_width: f64,
    #[serde(default)]
    pub client_width: f64,
    #[serde(default)]
    pub scroll_height: f64,
    #[serde(default)]
    pub client_height: f64,
    #[serde(default)]
    pub is_leaf: bool,
    #[serde(default)]
    pub is_interactive: bool,
    #[serde(default)]
    pub is_popover: bool,
    #[serde(default)]
    pub is_floating: bool,
    #[serde(default)]
    pub ignored: bool,
    #[serde(default)]
    pub peer_group: Option<String>,
    #[serde(default)]
    pub grid_row: Option<i32>,
    #[serde(default)]
    pub grid_col: Option<i32>,
    #[serde(default)]
    pub grid_row_track_px: Option<f64>,
    #[serde(default)]
    pub text_snippet: Option<String>,
}

impl Default for SpatialNode {
    fn default() -> Self {
        Self {
            id: String::new(),
            parent_id: None,
            tag: String::new(),
            role: None,
            label: None,
            rect: Rect::default(),
            viewport_rect: None,
            display: default_display(),
            position: default_position(),
            overflow: default_overflow(),
            overflow_x: default_overflow(),
            overflow_y: default_overflow(),
            scroll_width: 0.0,
            client_width: 0.0,
            scroll_height: 0.0,
            client_height: 0.0,
            is_leaf: false,
            is_interactive: false,
            is_popover: false,
            is_floating: false,
            ignored: false,
            peer_group: None,
            grid_row: None,
            grid_col: None,
            grid_row_track_px: None,
            text_snippet: None,
        }
    }
}

impl SpatialNode {
    /// True when this node clips horizontal overflow (`hidden` or `clip`).
    #[inline]
    pub fn clips_x(&self) -> bool {
        is_clip_token(&self.overflow_x) || is_clip_token(&self.overflow)
    }

    /// True when this node clips vertical overflow (`hidden` or `clip`).
    #[inline]
    pub fn clips_y(&self) -> bool {
        is_clip_token(&self.overflow_y) || is_clip_token(&self.overflow)
    }

    /// True when this node clips on either axis.
    #[inline]
    pub fn clips_any(&self) -> bool {
        self.clips_x() || self.clips_y()
    }

    /// True when this node explicitly scrolls vertically (`auto` or `scroll`).
    #[inline]
    pub fn scrolls_y(&self) -> bool {
        is_scroll_token(&self.overflow_y) || is_scroll_token(&self.overflow)
    }

    /// True when this node should be excluded from geometry checks.
    #[inline]
    pub fn is_ignored(&self, ignore_selectors: &[String]) -> bool {
        self.ignored
            || ignore_selectors
                .iter()
                .any(|sel| !sel.is_empty() && (self.id == *sel || self.id.contains(sel.as_str())))
    }
}

/// Captured geometry tree for a single viewport.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpatialSnapshot {
    #[serde(default)]
    pub viewport_id: String,
    #[serde(default)]
    pub viewport_width_px: f64,
    #[serde(default)]
    pub viewport_height_px: f64,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub nodes: Vec<SpatialNode>,
}

/// Canonical finding kinds shared across Rust & JS engines (`INTERFACE.md` §2).
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum FindingKind {
    HorizontalOverflow,
    UnintendedOverlap,
    Overlap,
    GapCollapse,
    AlignmentDrift,
    ContainerClip,
    PopoverClip,
    GridRowCrush,
    PeerAsymmetry,
    BreakpointOverflow,
    TargetTooSmall,
    ForbiddenText,
}

impl FindingKind {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::HorizontalOverflow => "HORIZONTAL_OVERFLOW",
            Self::UnintendedOverlap => "UNINTENDED_OVERLAP",
            Self::Overlap => "OVERLAP",
            Self::GapCollapse => "GAP_COLLAPSE",
            Self::AlignmentDrift => "ALIGNMENT_DRIFT",
            Self::ContainerClip => "CONTAINER_CLIP",
            Self::PopoverClip => "POPOVER_CLIP",
            Self::GridRowCrush => "GRID_ROW_CRUSH",
            Self::PeerAsymmetry => "PEER_ASYMMETRY",
            Self::BreakpointOverflow => "BREAKPOINT_OVERFLOW",
            Self::TargetTooSmall => "TARGET_TOO_SMALL",
            Self::ForbiddenText => "FORBIDDEN_TEXT",
        }
    }
}

/// Severity of a spatial finding.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Severity {
    Error,
    #[serde(rename = "warning", alias = "warn")]
    Warn,
}

/// Engine mode that produced a [`SpatialReport`].
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ReportMode {
    Audit,
    Diff,
}

/// A single geometric defect or regression finding (`INTERFACE.md` §3).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Finding {
    pub kind: FindingKind,
    pub severity: Severity,
    pub viewport_id: String,
    pub node_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub secondary_node_id: Option<String>,
    pub message: String,
    #[serde(default)]
    pub metrics: BTreeMap<String, Value>,
}

/// Canonical return shape for both `audit` and `diff` (`INTERFACE.md` §3).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpatialReport {
    pub ok: bool,
    pub mode: ReportMode,
    pub duration_ms: f64,
    pub viewports_checked: Vec<String>,
    pub findings: Vec<Finding>,
}

fn default_tolerance_px() -> f64 {
    2.0
}

fn default_overlap_floor_px() -> f64 {
    2.0
}

fn default_clip_tol_px() -> f64 {
    2.0
}

fn default_noise_floor_px() -> f64 {
    3.0
}

fn default_peer_asymmetry_px() -> f64 {
    8.0
}

fn default_peer_band_tol_px() -> f64 {
    8.0
}

/// Options for single-state [`crate::audit`].
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditOptions {
    #[serde(default = "default_tolerance_px")]
    pub tolerance_px: f64,
    #[serde(default = "default_overlap_floor_px")]
    pub overlap_floor_px: f64,
    #[serde(default = "default_clip_tol_px")]
    pub clip_tol_px: f64,
    #[serde(default = "default_noise_floor_px")]
    pub noise_floor_px: f64,
    #[serde(default = "default_peer_asymmetry_px")]
    pub peer_asymmetry_px: f64,
    #[serde(default = "default_peer_band_tol_px")]
    pub peer_band_tol_px: f64,
    #[serde(default)]
    pub min_target_px: Option<f64>,
    #[serde(default)]
    pub forbidden_text: Vec<String>,
    #[serde(default, alias = "ignoreIds")]
    pub ignore_selectors: Vec<String>,
}

impl Default for AuditOptions {
    fn default() -> Self {
        Self {
            tolerance_px: default_tolerance_px(),
            overlap_floor_px: default_overlap_floor_px(),
            clip_tol_px: default_clip_tol_px(),
            noise_floor_px: default_noise_floor_px(),
            peer_asymmetry_px: default_peer_asymmetry_px(),
            peer_band_tol_px: default_peer_band_tol_px(),
            min_target_px: None,
            forbidden_text: Vec::new(),
            ignore_selectors: Vec::new(),
        }
    }
}

fn default_max_gap_proximity_px() -> f64 {
    96.0
}

fn default_min_perp_overlap_ratio() -> f64 {
    0.25
}

fn default_align_before_tolerance_px() -> f64 {
    2.0
}

fn default_align_max_distance_px() -> f64 {
    64.0
}

fn default_min_gap_before_px() -> f64 {
    8.0
}

fn default_min_gap_px() -> f64 {
    2.0
}

fn default_gap_collapse_ratio() -> f64 {
    0.5
}

/// Options for before/after regression [`crate::diff`].
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffOptions {
    #[serde(default = "default_max_gap_proximity_px", alias = "proximityMaxPx")]
    pub max_gap_proximity_px: f64,
    #[serde(default = "default_min_perp_overlap_ratio", alias = "perpOverlapMin")]
    pub min_perp_overlap_ratio: f64,
    #[serde(default = "default_align_before_tolerance_px", alias = "alignBeforeTolPx")]
    pub align_before_tolerance_px: f64,
    #[serde(default = "default_align_max_distance_px", alias = "alignMaxDistPx")]
    pub align_max_distance_px: f64,
    #[serde(default = "default_noise_floor_px")]
    pub noise_floor_px: f64,
    #[serde(default = "default_overlap_floor_px")]
    pub overlap_floor_px: f64,
    #[serde(default = "default_min_gap_before_px", alias = "gapMinBeforePx")]
    pub min_gap_before_px: f64,
    #[serde(default = "default_min_gap_px")]
    pub min_gap_px: f64,
    #[serde(default = "default_gap_collapse_ratio")]
    pub gap_collapse_ratio: f64,
    #[serde(default = "default_clip_tol_px")]
    pub clip_tol_px: f64,
    #[serde(default = "default_tolerance_px", alias = "tolerancePx")]
    pub overflow_tol_px: f64,
    #[serde(default = "default_peer_asymmetry_px")]
    pub peer_asymmetry_px: f64,
    #[serde(default = "default_peer_band_tol_px")]
    pub peer_band_tol_px: f64,
    #[serde(default, alias = "ignoreIds")]
    pub ignore_selectors: Vec<String>,
}

impl Default for DiffOptions {
    fn default() -> Self {
        Self {
            max_gap_proximity_px: default_max_gap_proximity_px(),
            min_perp_overlap_ratio: default_min_perp_overlap_ratio(),
            align_before_tolerance_px: default_align_before_tolerance_px(),
            align_max_distance_px: default_align_max_distance_px(),
            noise_floor_px: default_noise_floor_px(),
            overlap_floor_px: default_overlap_floor_px(),
            min_gap_before_px: default_min_gap_before_px(),
            min_gap_px: default_min_gap_px(),
            gap_collapse_ratio: default_gap_collapse_ratio(),
            clip_tol_px: default_clip_tol_px(),
            overflow_tol_px: default_tolerance_px(),
            peer_asymmetry_px: default_peer_asymmetry_px(),
            peer_band_tol_px: default_peer_band_tol_px(),
            ignore_selectors: Vec::new(),
        }
    }
}

/// Round floating-point metrics to 2 decimal places and normalize `-0.0` to `0.0`.
#[inline]
pub(crate) fn round2(value: f64) -> f64 {
    if !value.is_finite() {
        return 0.0;
    }
    let rounded = (value * 100.0).round() / 100.0;
    if rounded == 0.0 { 0.0 } else { rounded }
}

/// Create a deterministic `metrics` map from `(key, f64)` pairs.
pub(crate) fn num_metrics<const N: usize>(pairs: [(&str, f64); N]) -> BTreeMap<String, Value> {
    let mut map = BTreeMap::new();
    for (k, v) in pairs {
        map.insert(k.to_string(), serde_json::json!(round2(v)));
    }
    map
}

/// Sort findings deterministically by `(viewport_id, kind, node_id, secondary_node_id, edge/message)`.
pub(crate) fn sort_findings(findings: &mut [Finding]) {
    findings.sort_by(|a, b| {
        a.viewport_id
            .cmp(&b.viewport_id)
            .then_with(|| a.kind.as_str().cmp(b.kind.as_str()))
            .then_with(|| a.node_id.cmp(&b.node_id))
            .then_with(|| {
                a.secondary_node_id
                    .as_deref()
                    .unwrap_or("")
                    .cmp(b.secondary_node_id.as_deref().unwrap_or(""))
            })
            .then_with(|| a.message.cmp(&b.message))
    });
}

/// Compute a stable viewport label when `viewport_id` is empty.
pub(crate) fn viewport_label(snapshot: &SpatialSnapshot) -> String {
    if snapshot.viewport_id.is_empty() {
        format!("{}px", snapshot.viewport_width_px.round() as u32)
    } else {
        snapshot.viewport_id.clone()
    }
}

/// Effective vertical height required by a grid item (accounts for clamped fixed-track overflow).
#[inline]
pub(crate) fn effective_grid_height(node: &SpatialNode) -> f64 {
    if !node.scrolls_y() && node.scroll_height > node.rect.h {
        node.scroll_height
    } else {
        node.rect.h
    }
}
