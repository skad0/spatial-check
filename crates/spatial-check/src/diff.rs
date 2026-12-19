//! Before/after geometric regression engine (`diff(before, after, opts) -> SpatialReport`).
//!
//! Implements the **Intentional vs. Coincidental Alignment Filter** so edits report ONLY
//! genuine new layout regressions without cross-section false positives.

use std::collections::{BTreeMap, BTreeSet, HashMap};
#[cfg(not(target_arch = "wasm32"))]
use std::time::Instant;

use serde_json::Value;

use crate::audit::{
    child_outside_parent_clip, min_max_height, partition_horizontal_bands, self_clip_overflow,
};
#[cfg(not(target_arch = "wasm32"))]
use crate::model::round2;
use crate::model::{
    DiffOptions, Finding, FindingKind, Rect, ReportMode, Severity, SpatialNode, SpatialReport,
    SpatialSnapshot, effective_grid_height, num_metrics, sort_findings, viewport_label,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum AlignmentEdge {
    Left,
    Right,
    CenterX,
    Top,
    Bottom,
}

impl AlignmentEdge {
    const fn as_str(self) -> &'static str {
        match self {
            Self::Left => "left",
            Self::Right => "right",
            Self::CenterX => "centerX",
            Self::Top => "top",
            Self::Bottom => "bottom",
        }
    }

    #[inline]
    fn value(self, rect: Rect) -> f64 {
        match self {
            Self::Left => rect.x,
            Self::Right => rect.right(),
            Self::CenterX => rect.center_x(),
            Self::Top => rect.y,
            Self::Bottom => rect.bottom(),
        }
    }
}

/// Compare before/after viewport snapshots and report ONLY new geometric regressions.
pub fn diff(
    before: &[SpatialSnapshot],
    after: &[SpatialSnapshot],
    opts: &DiffOptions,
) -> SpatialReport {
    #[cfg(not(target_arch = "wasm32"))]
    let start = Instant::now();
    let mut findings = Vec::new();
    let mut viewports_checked = Vec::with_capacity(after.len());

    let empty = SpatialSnapshot::default();
    for after_snap in after {
        let vp_id = viewport_label(after_snap);
        viewports_checked.push(vp_id.clone());
        let before_snap = match_before_viewport(before, after_snap).unwrap_or(&empty);
        diff_viewport(before_snap, after_snap, &vp_id, opts, &mut findings);
    }

    sort_findings(&mut findings);
    let ok = !findings.iter().any(|f| f.severity == Severity::Error);
    #[cfg(not(target_arch = "wasm32"))]
    let duration_ms = round2(start.elapsed().as_secs_f64() * 1000.0);
    #[cfg(target_arch = "wasm32")]
    let duration_ms = 0.0;

    SpatialReport {
        ok,
        mode: ReportMode::Diff,
        duration_ms,
        viewports_checked,
        findings,
    }
}

fn match_before_viewport<'a>(
    before: &'a [SpatialSnapshot],
    after: &SpatialSnapshot,
) -> Option<&'a SpatialSnapshot> {
    if !after.viewport_id.is_empty()
        && let Some(exact) = before.iter().find(|b| b.viewport_id == after.viewport_id)
    {
        return Some(exact);
    }

    before.iter().min_by(|a, b| {
        let da = (a.viewport_width_px - after.viewport_width_px).abs();
        let db = (b.viewport_width_px - after.viewport_width_px).abs();
        da.total_cmp(&db)
            .then_with(|| a.viewport_id.cmp(&b.viewport_id))
    })
}

fn diff_viewport(
    before: &SpatialSnapshot,
    after: &SpatialSnapshot,
    vp_id: &str,
    opts: &DiffOptions,
    out: &mut Vec<Finding>,
) {
    let before_map: HashMap<&str, &SpatialNode> = before
        .nodes
        .iter()
        .filter(|n| !n.is_ignored(&opts.ignore_selectors))
        .map(|n| (n.id.as_str(), n))
        .collect();
    let after_map: HashMap<&str, &SpatialNode> = after
        .nodes
        .iter()
        .filter(|n| !n.is_ignored(&opts.ignore_selectors))
        .map(|n| (n.id.as_str(), n))
        .collect();

    // Group sibling nodes sharing the exact same layout parent in both `before` and `after`
    // (Intentionality Rule 1: Same Layout Scope).
    let mut siblings_by_parent: BTreeMap<&str, Vec<&SpatialNode>> = BTreeMap::new();
    for &b_node in before_map.values() {
        if b_node.is_floating || b_node.rect.w <= 0.0 || b_node.rect.h <= 0.0 {
            continue;
        }
        let Some(parent_id) = b_node.parent_id.as_deref() else {
            continue;
        };
        let Some(&a_node) = after_map.get(b_node.id.as_str()) else {
            continue;
        };
        if a_node.is_floating
            || a_node.rect.w <= 0.0
            || a_node.rect.h <= 0.0
            || a_node.parent_id.as_deref() != Some(parent_id)
        {
            continue;
        }
        siblings_by_parent
            .entry(parent_id)
            .or_default()
            .push(b_node);
    }

    // 1. Pairwise sibling regressions: OVERLAP, GAP_COLLAPSE, ALIGNMENT_DRIFT.
    for sibs in siblings_by_parent.values() {
        detect_gap_and_overlap(vp_id, sibs, &after_map, opts, out);
        detect_alignment_drift(vp_id, sibs, &after_map, opts, out);
    }

    // 2. Container clipping regressions: CONTAINER_CLIP.
    detect_container_clip_regressions(vp_id, after, &before_map, &after_map, opts, out);

    // 3. Grid row crush regressions: GRID_ROW_CRUSH.
    detect_grid_row_crush_regressions(vp_id, after, &before_map, opts, out);

    // 4. Peer asymmetry regressions: PEER_ASYMMETRY.
    detect_peer_asymmetry_regressions(vp_id, after, &before_map, opts, out);

    // 5. Breakpoint horizontal overflow regressions: BREAKPOINT_OVERFLOW.
    detect_breakpoint_overflow_regressions(vp_id, before, after, &before_map, opts, out);
}

fn detect_gap_and_overlap(
    vp_id: &str,
    sibs_before: &[&SpatialNode],
    after_map: &HashMap<&str, &SpatialNode>,
    opts: &DiffOptions,
    out: &mut Vec<Finding>,
) {
    if sibs_before.len() < 2 {
        return;
    }

    let mut emitted_overlaps: BTreeSet<(String, String)> = BTreeSet::new();

    // Vertical nearest-neighbor pass (`O(N log N)` with `max_gap_proximity_px` break).
    let mut by_y: Vec<&SpatialNode> = sibs_before.to_vec();
    by_y.sort_by(|a, b| a.rect.y.total_cmp(&b.rect.y).then_with(|| a.id.cmp(&b.id)));

    for i in 0..by_y.len() {
        let a_b = by_y[i];
        let Some(&a_a) = after_map.get(a_b.id.as_str()) else {
            continue;
        };
        let a_bottom = a_b.rect.bottom();

        for &b_b in &by_y[(i + 1)..] {
            let gap_y = b_b.rect.y - a_bottom;
            if gap_y > opts.max_gap_proximity_px {
                break;
            }
            if gap_y < 0.0 {
                continue;
            }
            if perp_overlap_ratio(a_b.rect.x, a_b.rect.w, b_b.rect.x, b_b.rect.w)
                >= opts.min_perp_overlap_ratio
            {
                if let Some(&b_a) = after_map.get(b_b.id.as_str()) {
                    let after_gap = b_a.rect.y - a_a.rect.bottom();
                    let after_perp =
                        perp_overlap_ratio(a_a.rect.x, a_a.rect.w, b_a.rect.x, b_a.rect.w);
                    emit_gap_or_overlap(
                        vp_id,
                        a_a,
                        b_a,
                        gap_y,
                        after_gap,
                        after_perp,
                        opts,
                        &mut emitted_overlaps,
                        out,
                    );
                }
                break;
            }
        }
    }

    // Horizontal nearest-neighbor pass (`O(N log N)` with `max_gap_proximity_px` break).
    let mut by_x: Vec<&SpatialNode> = sibs_before.to_vec();
    by_x.sort_by(|a, b| a.rect.x.total_cmp(&b.rect.x).then_with(|| a.id.cmp(&b.id)));

    for i in 0..by_x.len() {
        let a_b = by_x[i];
        let Some(&a_a) = after_map.get(a_b.id.as_str()) else {
            continue;
        };
        let a_right = a_b.rect.right();

        for &b_b in &by_x[(i + 1)..] {
            let gap_x = b_b.rect.x - a_right;
            if gap_x > opts.max_gap_proximity_px {
                break;
            }
            if gap_x < 0.0 {
                continue;
            }
            if perp_overlap_ratio(a_b.rect.y, a_b.rect.h, b_b.rect.y, b_b.rect.h)
                >= opts.min_perp_overlap_ratio
            {
                if let Some(&b_a) = after_map.get(b_b.id.as_str()) {
                    let after_gap = b_a.rect.x - a_a.rect.right();
                    let after_perp =
                        perp_overlap_ratio(a_a.rect.y, a_a.rect.h, b_a.rect.y, b_a.rect.h);
                    emit_gap_or_overlap(
                        vp_id,
                        a_a,
                        b_a,
                        gap_x,
                        after_gap,
                        after_perp,
                        opts,
                        &mut emitted_overlaps,
                        out,
                    );
                }
                break;
            }
        }
    }

    // Sweep-line pass for any additional newly overlapping sibling pairs (e.g., an element
    // expanding past multiple siblings or moving diagonally into a sibling).
    let mut after_sibs: Vec<(&SpatialNode, &SpatialNode)> = sibs_before
        .iter()
        .filter_map(|&b_node| after_map.get(b_node.id.as_str()).map(|&a_node| (b_node, a_node)))
        .collect();
    after_sibs.sort_by(|(_, a), (_, b)| a.rect.x.total_cmp(&b.rect.x).then_with(|| a.id.cmp(&b.id)));

    for i in 0..after_sibs.len() {
        let (a_b, a_a) = after_sibs[i];
        let a_right = a_a.rect.right();
        for &(b_b, b_a) in &after_sibs[(i + 1)..] {
            if b_a.rect.x >= a_right - opts.overlap_floor_px {
                break;
            }
            let (ox_after, oy_after) = a_a.rect.overlap_xy(b_a.rect);
            if ox_after <= opts.overlap_floor_px || oy_after <= opts.overlap_floor_px {
                continue;
            }
            let (ox_before, oy_before) = a_b.rect.overlap_xy(b_b.rect);
            if ox_before > opts.overlap_floor_px && oy_before > opts.overlap_floor_px {
                // Pre-existing overlap in `before` — not a new regression.
                continue;
            }
            let pair = canonical_pair(&a_a.id, &b_a.id);
            if emitted_overlaps.insert(pair.clone()) {
                let overlap_px = ox_after.min(oy_after);
                let before_gap_px = a_b.rect.distance_to(b_b.rect);
                out.push(Finding {
                    kind: FindingKind::Overlap,
                    severity: Severity::Error,
                    viewport_id: vp_id.to_string(),
                    node_id: pair.0,
                    secondary_node_id: Some(pair.1),
                    message: format!(
                        "New sibling overlap between `{}` and `{}` ({:.1}px × {:.1}px; was {:.1}px apart)",
                        a_a.id, b_a.id, ox_after, oy_after, before_gap_px
                    ),
                    metrics: num_metrics([
                        ("overlapPx", overlap_px),
                        ("overlapXPx", ox_after),
                        ("overlapYPx", oy_after),
                        ("beforeGapPx", before_gap_px),
                    ]),
                });
            }
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn emit_gap_or_overlap(
    vp_id: &str,
    a_after: &SpatialNode,
    b_after: &SpatialNode,
    before_gap: f64,
    after_gap: f64,
    after_perp_ratio: f64,
    opts: &DiffOptions,
    emitted_overlaps: &mut BTreeSet<(String, String)>,
    out: &mut Vec<Finding>,
) {
    let (ox, oy) = a_after.rect.overlap_xy(b_after.rect);
    if after_gap <= -opts.overlap_floor_px
        && ox >= opts.overlap_floor_px
        && oy >= opts.overlap_floor_px
    {
        let pair = canonical_pair(&a_after.id, &b_after.id);
        if emitted_overlaps.insert(pair.clone()) {
            let overlap_px = -after_gap;
            out.push(Finding {
                kind: FindingKind::Overlap,
                severity: Severity::Error,
                viewport_id: vp_id.to_string(),
                node_id: pair.0,
                secondary_node_id: Some(pair.1),
                message: format!(
                    "New sibling overlap between `{}` and `{}` ({:.1}px; before gap was {:.1}px)",
                    a_after.id, b_after.id, overlap_px, before_gap
                ),
                metrics: num_metrics([
                    ("overlapPx", overlap_px),
                    ("overlapXPx", ox),
                    ("overlapYPx", oy),
                    ("beforeGapPx", before_gap),
                ]),
            });
        }
    } else if after_gap >= 0.0
        && after_perp_ratio >= opts.min_perp_overlap_ratio
        && before_gap >= opts.min_gap_before_px
        && (before_gap - after_gap) >= opts.noise_floor_px
        && (after_gap < opts.min_gap_px || after_gap <= before_gap * (1.0 - opts.gap_collapse_ratio))
    {
        let pair = canonical_pair(&a_after.id, &b_after.id);
        out.push(Finding {
            kind: FindingKind::GapCollapse,
            severity: Severity::Error,
            viewport_id: vp_id.to_string(),
            node_id: pair.0,
            secondary_node_id: Some(pair.1),
            message: format!(
                "Gap between `{}` and `{}` collapsed from {:.1}px to {:.1}px",
                a_after.id, b_after.id, before_gap, after_gap
            ),
            metrics: num_metrics([("beforeGapPx", before_gap), ("afterGapPx", after_gap)]),
        });
    }
}

fn detect_alignment_drift(
    vp_id: &str,
    sibs_before: &[&SpatialNode],
    after_map: &HashMap<&str, &SpatialNode>,
    opts: &DiffOptions,
    out: &mut Vec<Finding>,
) {
    if sibs_before.len() < 2 {
        return;
    }

    let has_any_grid = sibs_before
        .iter()
        .any(|n| n.grid_row.is_some() || n.grid_col.is_some());
    let mut by_y: Vec<&SpatialNode> = sibs_before.to_vec();
    by_y.sort_by(|a, b| a.rect.y.total_cmp(&b.rect.y).then_with(|| a.id.cmp(&b.id)));

    for i in 0..by_y.len() {
        let a_b = by_y[i];
        let Some(&a_a) = after_map.get(a_b.id.as_str()) else {
            continue;
        };
        let a_bottom = a_b.rect.bottom();

        for &b_b in &by_y[(i + 1)..] {
            let dy = b_b.rect.y - a_bottom;
            if !has_any_grid && dy > opts.align_max_distance_px {
                break;
            }
            let Some(&b_a) = after_map.get(b_b.id.as_str()) else {
                continue;
            };

            // Intentionality Rule 3: adjacent siblings (distance <= 64px) OR shared Grid row/col.
            let dist = a_b.rect.distance_to(b_b.rect);
            let same_grid_col = matches!(
                (a_b.grid_col, b_b.grid_col),
                (Some(ca), Some(cb)) if ca == cb
            );
            let same_grid_row = matches!(
                (a_b.grid_row, b_b.grid_row),
                (Some(ra), Some(rb)) if ra == rb
            );
            if dist > opts.align_max_distance_px && !same_grid_col && !same_grid_row {
                continue;
            }

            let pair = canonical_pair(&a_b.id, &b_b.id);

            // Emit at most one horizontal-axis edge drift and one vertical-axis edge drift per pair
            // so stacked identical-width siblings don't spam 3 duplicate findings.
            for axis_edges in [
                &[AlignmentEdge::Left, AlignmentEdge::Right, AlignmentEdge::CenterX][..],
                &[AlignmentEdge::Top, AlignmentEdge::Bottom][..],
            ] {
                for &edge in axis_edges {
                    let before_delta = (edge.value(a_b.rect) - edge.value(b_b.rect)).abs();
                    if before_delta > opts.align_before_tolerance_px {
                        continue;
                    }
                    let after_delta = (edge.value(a_a.rect) - edge.value(b_a.rect)).abs();
                    if after_delta > opts.noise_floor_px {
                        let mut metrics = num_metrics([
                            ("driftPx", after_delta),
                            ("beforeDeltaPx", before_delta),
                        ]);
                        metrics.insert(
                            "edge".to_string(),
                            Value::String(edge.as_str().to_string()),
                        );
                        out.push(Finding {
                            kind: FindingKind::AlignmentDrift,
                            severity: Severity::Error,
                            viewport_id: vp_id.to_string(),
                            node_id: pair.0.clone(),
                            secondary_node_id: Some(pair.1.clone()),
                            message: format!(
                                "Siblings `{}` and `{}` drifted on `{}` edge by {:.1}px (was {:.1}px)",
                                pair.0,
                                pair.1,
                                edge.as_str(),
                                after_delta,
                                before_delta
                            ),
                            metrics,
                        });
                        break;
                    }
                }
            }
        }
    }
}

fn detect_container_clip_regressions(
    vp_id: &str,
    after: &SpatialSnapshot,
    before_map: &HashMap<&str, &SpatialNode>,
    after_map: &HashMap<&str, &SpatialNode>,
    opts: &DiffOptions,
    out: &mut Vec<Finding>,
) {
    for node_after in &after.nodes {
        if node_after.is_ignored(&opts.ignore_selectors) {
            continue;
        }
        let node_before = before_map.get(node_after.id.as_str()).copied();

        // 1. Self scroll-vs-client clipping regression.
        let (ax, ay) = self_clip_overflow(node_after);
        let (bx, by) = node_before.map_or((0.0, 0.0), self_clip_overflow);
        let x_regressed =
            ax > opts.clip_tol_px && (bx <= opts.clip_tol_px || ax - bx >= opts.noise_floor_px);
        let y_regressed =
            ay > opts.clip_tol_px && (by <= opts.clip_tol_px || ay - by >= opts.noise_floor_px);
        if x_regressed || y_regressed {
            out.push(Finding {
                kind: FindingKind::ContainerClip,
                severity: Severity::Error,
                viewport_id: vp_id.to_string(),
                node_id: node_after.id.clone(),
                secondary_node_id: None,
                message: format!(
                    "New container clip on `{}` ({:.1}px horizontal, {:.1}px vertical)",
                    node_after.id, ax, ay
                ),
                metrics: num_metrics([
                    ("overflowXPx", ax),
                    ("overflowYPx", ay),
                    ("beforeOverflowXPx", bx),
                    ("beforeOverflowYPx", by),
                ]),
            });
        }

        // 2. Non-floating direct child extending past clipped parent bounds regression.
        if node_after.is_floating || (node_after.rect.w <= 0.0 && node_after.rect.h <= 0.0) {
            continue;
        }
        let Some(parent_id) = node_after.parent_id.as_deref() else {
            continue;
        };
        let Some(&parent_after) = after_map.get(parent_id) else {
            continue;
        };
        if !parent_after.clips_any()
            || parent_after.rect.w <= 0.0
            || parent_after.rect.h <= 0.0
        {
            continue;
        }
        let (c_ax, c_ay) = child_outside_parent_clip(node_after, parent_after);
        let (c_bx, c_by) = match (node_before, before_map.get(parent_id).copied()) {
            (Some(cb), Some(pb)) if pb.clips_any() && pb.rect.w > 0.0 && pb.rect.h > 0.0 => {
                child_outside_parent_clip(cb, pb)
            }
            _ => (0.0, 0.0),
        };
        let cx_regressed = c_ax > opts.clip_tol_px
            && (c_bx <= opts.clip_tol_px || c_ax - c_bx >= opts.noise_floor_px);
        let cy_regressed = c_ay > opts.clip_tol_px
            && (c_by <= opts.clip_tol_px || c_ay - c_by >= opts.noise_floor_px);
        if cx_regressed || cy_regressed {
            out.push(Finding {
                kind: FindingKind::ContainerClip,
                severity: Severity::Error,
                viewport_id: vp_id.to_string(),
                node_id: parent_after.id.clone(),
                secondary_node_id: Some(node_after.id.clone()),
                message: format!(
                    "Child `{}` newly clipped by container `{}` ({:.1}px horizontal, {:.1}px vertical)",
                    node_after.id, parent_after.id, c_ax, c_ay
                ),
                metrics: num_metrics([
                    ("overflowXPx", c_ax),
                    ("overflowYPx", c_ay),
                    ("beforeOverflowXPx", c_bx),
                    ("beforeOverflowYPx", c_by),
                ]),
            });
        }
    }
}

fn detect_grid_row_crush_regressions(
    vp_id: &str,
    after: &SpatialSnapshot,
    before_map: &HashMap<&str, &SpatialNode>,
    opts: &DiffOptions,
    out: &mut Vec<Finding>,
) {
    for node_after in &after.nodes {
        if node_after.is_ignored(&opts.ignore_selectors) {
            continue;
        }
        let Some(track_px) = node_after.grid_row_track_px else {
            continue;
        };
        if track_px <= 0.0 {
            continue;
        }
        let actual_px = effective_grid_height(node_after);
        let after_crush = (actual_px - track_px).max(0.0);
        if after_crush <= opts.noise_floor_px {
            continue;
        }

        let before_crush = before_map
            .get(node_after.id.as_str())
            .and_then(|nb| {
                nb.grid_row_track_px
                    .filter(|&t| t > 0.0)
                    .map(|t| (effective_grid_height(nb) - t).max(0.0))
            })
            .unwrap_or(0.0);

        if before_crush <= opts.noise_floor_px || after_crush - before_crush >= opts.noise_floor_px
        {
            out.push(Finding {
                kind: FindingKind::GridRowCrush,
                severity: Severity::Error,
                viewport_id: vp_id.to_string(),
                node_id: node_after.id.clone(),
                secondary_node_id: None,
                message: format!(
                    "New grid row crush on `{}`: height {:.1}px exceeds fixed {:.1}px track by {:.1}px",
                    node_after.id, actual_px, track_px, after_crush
                ),
                metrics: num_metrics([
                    ("trackPx", track_px),
                    ("actualPx", actual_px),
                    ("overflowPx", after_crush),
                    ("beforeOverflowPx", before_crush),
                ]),
            });
        }
    }
}

fn detect_peer_asymmetry_regressions(
    vp_id: &str,
    after: &SpatialSnapshot,
    before_map: &HashMap<&str, &SpatialNode>,
    opts: &DiffOptions,
    out: &mut Vec<Finding>,
) {
    let mut by_group: BTreeMap<&str, Vec<&SpatialNode>> = BTreeMap::new();
    for node in &after.nodes {
        if node.is_ignored(&opts.ignore_selectors) || node.rect.h <= 0.0 {
            continue;
        }
        if let Some(group) = node.peer_group.as_deref()
            && !group.is_empty()
        {
            by_group.entry(group).or_default().push(node);
        }
    }

    for (group, nodes) in by_group {
        for band in partition_horizontal_bands(nodes, opts.peer_band_tol_px) {
            if band.len() < 2 {
                continue;
            }
            let Some((min_after, max_after)) = min_max_height(&band) else {
                continue;
            };
            let spread_after = max_after.rect.h - min_after.rect.h;
            if spread_after <= opts.peer_asymmetry_px {
                continue;
            }

            let before_heights: Vec<f64> = band
                .iter()
                .filter_map(|n| before_map.get(n.id.as_str()).map(|b| b.rect.h))
                .collect();
            let spread_before = if before_heights.len() >= 2 {
                let min_b = before_heights.iter().copied().fold(f64::INFINITY, f64::min);
                let max_b = before_heights
                    .iter()
                    .copied()
                    .fold(f64::NEG_INFINITY, f64::max);
                max_b - min_b
            } else {
                0.0
            };

            if spread_before <= opts.align_before_tolerance_px
                || spread_after - spread_before >= opts.noise_floor_px
            {
                out.push(Finding {
                    kind: FindingKind::PeerAsymmetry,
                    severity: Severity::Error,
                    viewport_id: vp_id.to_string(),
                    node_id: max_after.id.clone(),
                    secondary_node_id: Some(min_after.id.clone()),
                    message: format!(
                        "New peer asymmetry in `{group}`: {:.1}px spread (`{}` {:.1}px vs `{}` {:.1}px; was {:.1}px)",
                        spread_after,
                        max_after.id,
                        max_after.rect.h,
                        min_after.id,
                        min_after.rect.h,
                        spread_before
                    ),
                    metrics: num_metrics([
                        ("minHeightPx", min_after.rect.h),
                        ("maxHeightPx", max_after.rect.h),
                        ("spreadPx", spread_after),
                        ("beforeSpreadPx", spread_before),
                    ]),
                });
            }
        }
    }
}

fn detect_breakpoint_overflow_regressions(
    vp_id: &str,
    before: &SpatialSnapshot,
    after: &SpatialSnapshot,
    before_map: &HashMap<&str, &SpatialNode>,
    opts: &DiffOptions,
    out: &mut Vec<Finding>,
) {
    if after.viewport_width_px <= 0.0 {
        return;
    }
    let before_vp_w = if before.viewport_width_px > 0.0 {
        before.viewport_width_px
    } else {
        after.viewport_width_px
    };

    for node_after in &after.nodes {
        if node_after.is_ignored(&opts.ignore_selectors)
            || (node_after.rect.w <= 0.0 && node_after.rect.h <= 0.0)
        {
            continue;
        }
        let after_ov = (node_after.rect.right() - after.viewport_width_px)
            .max(-node_after.rect.x)
            .max(0.0);
        if after_ov <= opts.overflow_tol_px {
            continue;
        }

        let before_ov = before_map.get(node_after.id.as_str()).map_or(0.0, |nb| {
            (nb.rect.right() - before_vp_w).max(-nb.rect.x).max(0.0)
        });

        if before_ov <= opts.overflow_tol_px || after_ov - before_ov >= opts.noise_floor_px {
            out.push(Finding {
                kind: FindingKind::BreakpointOverflow,
                severity: Severity::Error,
                viewport_id: vp_id.to_string(),
                node_id: node_after.id.clone(),
                secondary_node_id: None,
                message: format!(
                    "New horizontal overflow on `{}` at `{vp_id}` ({:.1}px past {:.0}px viewport)",
                    node_after.id, after_ov, after.viewport_width_px
                ),
                metrics: num_metrics([
                    ("overflowPx", after_ov),
                    ("beforeOverflowPx", before_ov),
                    ("viewportWidthPx", after.viewport_width_px),
                ]),
            });
        }
    }
}

#[inline]
fn perp_overlap_ratio(a_start: f64, a_len: f64, b_start: f64, b_len: f64) -> f64 {
    let overlap = ((a_start + a_len).min(b_start + b_len) - a_start.max(b_start)).max(0.0);
    let denom = a_len.min(b_len).max(1.0);
    overlap / denom
}

#[inline]
fn canonical_pair(a: &str, b: &str) -> (String, String) {
    if a <= b {
        (a.to_string(), b.to_string())
    } else {
        (b.to_string(), a.to_string())
    }
}
