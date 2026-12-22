//! Before/after geometric regression engine (`diff(before, after, opts) -> SpatialReport`).
//!
//! Implements the **Intentional vs. Coincidental Alignment Filter** so edits report ONLY
//! genuine new layout regressions without cross-section false positives. Reports are identical
//! to `diff()` in `packages/spatial-check/src/diff.mjs`.

use std::collections::{BTreeMap, HashMap, HashSet};
#[cfg(not(target_arch = "wasm32"))]
use std::time::Instant;

use serde_json::json;

use crate::detect::{
    Limits, container_clips, content_spills, grid_row_crushes, horizontal_overflows, peer_asymmetries,
    popover_clips, sibling_overlaps,
};
use crate::matching::align_before;
use crate::model::{
    DiffOptions, Finding, FindingKind, Rect, ReportMode, SpatialNode, SpatialReport,
    SpatialSnapshot, finding, round2, sort_findings, viewport_label,
};

/// Every kind [`diff`] can report.
#[cfg(not(target_arch = "wasm32"))]
pub(crate) const DIFF_KINDS: [FindingKind; 8] = [
    FindingKind::Overlap,
    FindingKind::GapCollapse,
    FindingKind::AlignmentDrift,
    FindingKind::ContainerClip,
    FindingKind::GridRowCrush,
    FindingKind::PeerAsymmetry,
    FindingKind::BreakpointOverflow,
    FindingKind::SectionCollapse,
];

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
    for after_snap in after {
        let vp = viewport_label(after_snap);
        if let Some(before_snap) = match_before_viewport(before, after_snap) {
            diff_viewport(&align_before(before_snap, after_snap), after_snap, &vp, opts, &mut findings);
        }
        viewports_checked.push(vp);
    }
    sort_findings(&mut findings);

    #[cfg(not(target_arch = "wasm32"))]
    let duration_ms = round2(start.elapsed().as_secs_f64() * 1000.0);
    #[cfg(target_arch = "wasm32")]
    let duration_ms = 0.0;
    SpatialReport::new(ReportMode::Diff, duration_ms, viewports_checked, findings, opts.rules.as_ref())
}

fn match_before_viewport<'a>(
    before: &'a [SpatialSnapshot],
    after: &SpatialSnapshot,
) -> Option<&'a SpatialSnapshot> {
    let exact = before
        .iter()
        .find(|b| !b.viewport_id.is_empty() && b.viewport_id == after.viewport_id);
    let distance = |b: &SpatialSnapshot| (b.viewport_width_px - after.viewport_width_px).abs();
    exact.or_else(|| before.iter().min_by(|a, b| distance(a).total_cmp(&distance(b))))
}

fn diff_viewport(
    before: &SpatialSnapshot,
    after: &SpatialSnapshot,
    vp: &str,
    opts: &DiffOptions,
    out: &mut Vec<Finding>,
) {
    let limits = opts.limits();
    let on = |kind| opts.is_enabled(kind);

    if on(FindingKind::Overlap) {
        let known: HashSet<(&str, &str)> = sibling_overlaps(before, &limits)
            .iter()
            .map(|h| (h.a.id.as_str(), h.b.id.as_str()))
            .collect();
        for h in sibling_overlaps(after, &limits) {
            if known.contains(&(h.a.id.as_str(), h.b.id.as_str())) {
                continue;
            }
            out.push(finding(
                FindingKind::Overlap,
                vp,
                &h.a.id,
                Some(&h.b.id),
                format!("New overlap between {} and {} ({}x{}px)", h.a.id, h.b.id, h.x, h.y),
                json!({ "overlapXPx": h.x, "overlapYPx": h.y, "overlapAreaPx": h.area }),
            ));
        }
    }

    if on(FindingKind::Overlap) {
        let known: HashSet<(&str, &str)> = content_spills(before, &limits)
            .iter()
            .map(|h| (h.a.id.as_str(), h.b.id.as_str()))
            .collect();
        for h in content_spills(after, &limits) {
            if known.contains(&(h.a.id.as_str(), h.b.id.as_str())) {
                continue;
            }
            out.push(finding(
                FindingKind::Overlap,
                vp,
                &h.a.id,
                Some(&h.b.id),
                format!(
                    "New overlap between content of {} and {} ({}x{}px)",
                    h.a.id, h.b.id, h.x, h.y
                ),
                json!({
                    "overlapXPx": h.x,
                    "overlapYPx": h.y,
                    "overlapAreaPx": h.area,
                    "reason": "content-spill",
                }),
            ));
        }
    }

    let (gaps, alignment) = (on(FindingKind::GapCollapse), on(FindingKind::AlignmentDrift));
    if gaps || alignment {
        for group in matched_siblings(before, after, &limits).values() {
            for (i, a) in group.iter().enumerate() {
                for b in &group[i + 1..] {
                    compare_pair(a, b, vp, opts, gaps, alignment, out);
                }
            }
        }
    }

    if on(FindingKind::ContainerClip) {
        let clips = |snapshot| container_clips(snapshot, &limits, &popover_clips(snapshot, &limits).1);
        let key = |node: &SpatialNode, child: Option<&SpatialNode>| {
            (node.id.clone(), child.map(|c| c.id.clone()).unwrap_or_default())
        };
        let known: HashMap<_, _> =
            clips(before).iter().map(|h| (key(h.node, h.child), (h.x, h.y))).collect();
        for h in clips(after) {
            let prev = known.get(&key(h.node, h.child)).copied();
            let (bx, by) = prev.unwrap_or((0.0, 0.0));
            let grew = |now: f64, was: f64| now > opts.clip_tol_px && now - was >= opts.noise_floor_px;
            if prev.is_some() && !grew(h.x, bx) && !grew(h.y, by) {
                continue;
            }
            let id = &h.node.id;
            let what = match h.child {
                Some(child) => format!(": {id} clips {}", child.id),
                None => format!(" on {id}"),
            };
            out.push(finding(
                FindingKind::ContainerClip,
                vp,
                id,
                h.child.map(|c| c.id.as_str()),
                format!("{} container clip{what} (x:{}px, y:{}px)", novelty(prev.is_some()), h.x, h.y),
                json!({
                    "clipXPx": h.x,
                    "clipYPx": h.y,
                    "beforeClipXPx": bx,
                    "beforeClipYPx": by,
                    "reason": h.reason,
                }),
            ));
        }
    }

    if on(FindingKind::GridRowCrush) {
        let known: HashMap<&str, f64> =
            grid_row_crushes(before, &limits).iter().map(|h| (h.node.id.as_str(), h.excess)).collect();
        for h in grid_row_crushes(after, &limits) {
            let prev = known.get(h.node.id.as_str()).copied();
            if !regressed(prev, h.excess, opts) {
                continue;
            }
            out.push(finding(
                FindingKind::GridRowCrush,
                vp,
                &h.node.id,
                None,
                format!(
                    "{} grid row crush: {} exceeds {}px track by {}px",
                    novelty(prev.is_some()), h.node.id, h.track, h.excess
                ),
                json!({
                    "trackPx": h.track,
                    "actualHeightPx": h.actual,
                    "scrollHeightPx": h.scroll,
                    "excessPx": h.excess,
                    "beforeExcessPx": prev.unwrap_or(0.0),
                }),
            ));
        }
    }

    if on(FindingKind::PeerAsymmetry) {
        let pair = |a: &str, b: &str| {
            if a < b { (a.to_string(), b.to_string()) } else { (b.to_string(), a.to_string()) }
        };
        let known: HashMap<_, _> = peer_asymmetries(before, &limits)
            .iter()
            .map(|h| ((h.group.to_string(), pair(&h.max.id, &h.min.id)), h.delta))
            .collect();
        for h in peer_asymmetries(after, &limits) {
            let prev = known.get(&(h.group.to_string(), pair(&h.max.id, &h.min.id))).copied();
            if !regressed(prev, h.delta, opts) {
                continue;
            }
            out.push(finding(
                FindingKind::PeerAsymmetry,
                vp,
                &h.max.id,
                Some(&h.min.id),
                format!(
                    "{} peer asymmetry: {} ({}px) vs {} ({}px), delta {}px",
                    novelty(prev.is_some()), h.max.id, h.max_height, h.min.id, h.min_height, h.delta
                ),
                json!({
                    "peerGroup": h.group,
                    "maxHeightPx": h.max_height,
                    "minHeightPx": h.min_height,
                    "deltaPx": h.delta,
                    "beforeDeltaPx": prev.unwrap_or(0.0),
                }),
            ));
        }
    }

    if on(FindingKind::SectionCollapse) {
        let known: HashMap<&str, &SpatialNode> = before.nodes.iter().map(|n| (n.id.as_str(), n)).collect();
        for node in after.nodes.iter().filter(|n| n.is_collapsed && !limits.ignores(n)) {
            let Some(prev) = known.get(node.id.as_str()).filter(|p| p.rect.h >= 1.0 && !limits.ignores(p)) else {
                continue;
            };
            let height = round2(prev.rect.h);
            out.push(finding(
                FindingKind::SectionCollapse,
                vp,
                &node.id,
                None,
                format!("{} collapsed from {height}px to no height", node.id),
                json!({ "beforeHeightPx": height, "widthPx": round2(node.rect.w) }),
            ));
        }
    }

    if on(FindingKind::BreakpointOverflow) {
        let known: HashMap<&str, f64> = horizontal_overflows(before, &limits)
            .iter()
            .map(|h| (h.node.id.as_str(), h.right.max(h.left)))
            .collect();
        for h in horizontal_overflows(after, &limits) {
            let prev = known.get(h.node.id.as_str()).copied();
            if !regressed(prev, h.right.max(h.left), opts) {
                continue;
            }
            out.push(finding(
                FindingKind::BreakpointOverflow,
                vp,
                &h.node.id,
                None,
                format!(
                    "{} horizontal overflow on {} at {vp} (right {}px, left {}px)",
                    novelty(prev.is_some()), h.node.id, h.right, h.left
                ),
                json!({
                    "overflowRightPx": h.right,
                    "overflowLeftPx": h.left,
                    "beforeOverflowPx": prev.unwrap_or(0.0),
                    "nodeRightPx": h.node_right,
                    "nodeLeftPx": h.node_left,
                    "viewportWidthPx": after.viewport_width_px,
                }),
            ));
        }
    }
}

fn novelty(existed: bool) -> &'static str {
    if existed { "Worsened" } else { "New" }
}

fn regressed(before: Option<f64>, after: f64, opts: &DiffOptions) -> bool {
    before.is_none_or(|b| after - b >= opts.noise_floor_px)
}

/// The same element observed in both snapshots.
struct Matched<'a> {
    id: &'a str,
    before: Rect,
    after: Rect,
    grid_col: Option<i32>,
    grid_row: Option<i32>,
}

/// In-flow siblings that kept the same parent in both snapshots, sorted by id
/// (Intentionality Rule 1: same layout scope).
fn matched_siblings<'a>(
    before: &'a SpatialSnapshot,
    after: &'a SpatialSnapshot,
    limits: &Limits,
) -> BTreeMap<&'a str, Vec<Matched<'a>>> {
    let eligible = |n: &SpatialNode| {
        !limits.ignores(n) && !n.is_floating && !n.is_popover && n.rect.w > 0.0 && n.rect.h > 0.0
    };
    let before_by_id: HashMap<&str, &SpatialNode> =
        before.nodes.iter().map(|n| (n.id.as_str(), n)).collect();
    // Last occurrence wins for duplicate ids, matching the JS `Map`.
    let after_by_id: BTreeMap<&str, &SpatialNode> =
        after.nodes.iter().map(|n| (n.id.as_str(), n)).collect();

    let mut groups: BTreeMap<&str, Vec<Matched>> = BTreeMap::new();
    for (id, a) in after_by_id {
        let Some(&b) = before_by_id.get(id) else {
            continue;
        };
        let parent = a.parent_id.as_deref().unwrap_or("");
        if b.parent_id.as_deref().unwrap_or("") == parent && eligible(a) && eligible(b) {
            groups.entry(parent).or_default().push(Matched {
                id,
                before: b.rect,
                after: a.rect,
                grid_col: b.grid_col,
                grid_row: b.grid_row,
            });
        }
    }
    groups
}

/// Positive when separated, negative by the overlap length when intersecting.
fn edge_gap(a: (f64, f64), b: (f64, f64)) -> f64 {
    if b.0 >= a.1 {
        b.0 - a.1
    } else if a.0 >= b.1 {
        a.0 - b.1
    } else {
        a.0.max(b.0) - a.1.min(b.1)
    }
}

fn overlap_ratio(a: (f64, f64), b: (f64, f64)) -> f64 {
    let overlap = (a.1.min(b.1) - a.0.max(b.0)).max(0.0);
    overlap / (a.1 - a.0).min(b.1 - b.0).max(1.0)
}

fn span_x(r: Rect) -> (f64, f64) {
    (r.x, r.right())
}

fn span_y(r: Rect) -> (f64, f64) {
    (r.y, r.bottom())
}

fn compare_pair(
    a: &Matched,
    b: &Matched,
    vp: &str,
    opts: &DiffOptions,
    check_gaps: bool,
    check_alignment: bool,
    out: &mut Vec<Finding>,
) {
    let gap_x = edge_gap(span_x(a.before), span_x(b.before));
    let gap_y = edge_gap(span_y(a.before), span_y(b.before));
    let shares_row = overlap_ratio(span_y(a.before), span_y(b.before)) >= opts.min_perp_overlap_ratio;
    let shares_column = overlap_ratio(span_x(a.before), span_x(b.before)) >= opts.min_perp_overlap_ratio;

    if check_gaps {
        let axes = [
            ("x", "Horizontal", gap_x, shares_row, edge_gap(span_x(a.after), span_x(b.after))),
            ("y", "Vertical", gap_y, shares_column, edge_gap(span_y(a.after), span_y(b.after))),
        ];
        for (axis, label, before, neighbours, after) in axes {
            let drop = before - after;
            let collapsed = neighbours
                && before >= opts.min_gap_before_px
                && before <= opts.max_gap_proximity_px
                && after >= 0.0
                && (after < opts.min_gap_px
                    || (drop > opts.noise_floor_px && after <= before * (1.0 - opts.gap_collapse_ratio)));
            if !collapsed {
                continue;
            }
            let (before, after) = (round2(before), round2(after));
            out.push(finding(
                FindingKind::GapCollapse,
                vp,
                a.id,
                Some(b.id),
                format!("{label} gap between {} and {} collapsed from {before}px to {after}px", a.id, b.id),
                json!({ "axis": axis, "beforeGapPx": before, "afterGapPx": after, "dropPx": round2(drop) }),
            ));
        }
    }

    if !check_alignment {
        return;
    }
    let distance = gap_x.max(0.0).hypot(gap_y.max(0.0));
    let is_near = distance <= opts.align_max_distance_px && distance <= opts.max_gap_proximity_px;
    // Sharing a grid line is intentional alignment at any distance.
    let shares_grid_line = (a.grid_col.is_some() && a.grid_col == b.grid_col)
        || (a.grid_row.is_some() && a.grid_row == b.grid_row);
    if !is_near && !shares_grid_line {
        return;
    }
    let edges: [(&str, bool, fn(Rect) -> f64); 4] = [
        ("left", shares_column, |r| r.x),
        ("right", shares_column, |r| r.right()),
        ("top", shares_row, |r| r.y),
        ("bottom", shares_row, |r| r.bottom()),
    ];
    let mut worst: Option<(&str, f64, f64, f64)> = None;
    for (edge, applies, at) in edges {
        let before = (at(a.before) - at(b.before)).abs();
        let after = (at(a.after) - at(b.after)).abs();
        let drift = after - before;
        if applies
            && before <= opts.align_before_tolerance_px
            && after > opts.noise_floor_px
            && drift > opts.noise_floor_px
            && worst.is_none_or(|w| drift > w.3)
        {
            worst = Some((edge, before, after, drift));
        }
    }
    if let Some((edge, before, after, drift)) = worst {
        let (before, after, drift) = (round2(before), round2(after), round2(drift));
        out.push(finding(
            FindingKind::AlignmentDrift,
            vp,
            a.id,
            Some(b.id),
            format!(
                "{edge} alignment between {} and {} drifted by {drift}px ({before}px -> {after}px)",
                a.id, b.id
            ),
            json!({ "edge": edge, "beforeDeltaPx": before, "afterDeltaPx": after, "driftPx": drift }),
        ));
    }
}
