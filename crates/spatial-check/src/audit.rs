//! Pure single-state layout lint (`audit(snapshots, opts) -> SpatialReport`).
//!
//! Requires no baseline snapshot and runs in `< 100 µs` on typical viewport trees.

use std::collections::{BTreeMap, HashMap, HashSet};
#[cfg(not(target_arch = "wasm32"))]
use std::time::Instant;

use regex::Regex;
use serde_json::Value;

#[cfg(not(target_arch = "wasm32"))]
use crate::model::round2;
use crate::model::{
    AuditOptions, Finding, FindingKind, ReportMode, Severity, SpatialNode, SpatialReport,
    SpatialSnapshot, effective_grid_height, num_metrics, sort_findings, viewport_label,
};

enum PatternMatcher {
    Regex { raw: String, regex: Regex },
    Literal { raw: String },
}

impl PatternMatcher {
    fn compile(raw: &str) -> Self {
        match Regex::new(raw) {
            Ok(regex) => Self::Regex {
                raw: raw.to_string(),
                regex,
            },
            Err(_) => Self::Literal {
                raw: raw.to_string(),
            },
        }
    }

    fn find<'a>(&self, text: &'a str) -> Option<(&str, &'a str)> {
        match self {
            Self::Regex { raw, regex } => regex.find(text).map(|m| (raw.as_str(), m.as_str())),
            Self::Literal { raw } => {
                if !raw.is_empty()
                    && let Some(idx) = text.find(raw.as_str())
                {
                    Some((raw.as_str(), &text[idx..idx + raw.len()]))
                } else {
                    None
                }
            }
        }
    }
}

/// Run single-state geometric layout checks across one or more viewport snapshots.
pub fn audit(snapshots: &[SpatialSnapshot], opts: &AuditOptions) -> SpatialReport {
    #[cfg(not(target_arch = "wasm32"))]
    let start = Instant::now();
    let mut findings = Vec::new();
    let mut viewports_checked = Vec::with_capacity(snapshots.len());

    let forbidden_matchers: Vec<PatternMatcher> = opts
        .forbidden_text
        .iter()
        .filter(|p| !p.is_empty())
        .map(|p| PatternMatcher::compile(p))
        .collect();

    for snapshot in snapshots {
        let vp_id = viewport_label(snapshot);
        viewports_checked.push(vp_id.clone());
        audit_snapshot(snapshot, &vp_id, opts, &forbidden_matchers, &mut findings);
    }

    sort_findings(&mut findings);
    let ok = !findings.iter().any(|f| f.severity == Severity::Error);
    #[cfg(not(target_arch = "wasm32"))]
    let duration_ms = round2(start.elapsed().as_secs_f64() * 1000.0);
    #[cfg(target_arch = "wasm32")]
    let duration_ms = 0.0;

    SpatialReport {
        ok,
        mode: ReportMode::Audit,
        duration_ms,
        viewports_checked,
        findings,
    }
}

fn audit_snapshot(
    snapshot: &SpatialSnapshot,
    vp_id: &str,
    opts: &AuditOptions,
    forbidden_matchers: &[PatternMatcher],
    out: &mut Vec<Finding>,
) {
    let node_map: HashMap<&str, &SpatialNode> = snapshot
        .nodes
        .iter()
        .map(|n| (n.id.as_str(), n))
        .collect();

    check_horizontal_overflow(snapshot, vp_id, &node_map, opts, out);
    check_unintended_overlap(snapshot, vp_id, opts, out);
    check_container_clip(snapshot, vp_id, &node_map, opts, out);
    check_popover_clip(snapshot, vp_id, &node_map, opts, out);
    check_grid_row_crush(snapshot, vp_id, opts, out);
    check_peer_asymmetry(snapshot, vp_id, opts, out);
    check_target_too_small(snapshot, vp_id, opts, out);
    check_forbidden_text(snapshot, vp_id, opts, forbidden_matchers, out);
}

fn check_horizontal_overflow(
    snapshot: &SpatialSnapshot,
    vp_id: &str,
    node_map: &HashMap<&str, &SpatialNode>,
    opts: &AuditOptions,
    out: &mut Vec<Finding>,
) {
    if snapshot.viewport_width_px <= 0.0 {
        return;
    }

    for node in &snapshot.nodes {
        if node.is_ignored(&opts.ignore_selectors)
            || node.is_popover
            || (node.rect.w <= 0.0 && node.rect.h <= 0.0)
        {
            continue;
        }
        // Skip descendants contained inside an overflow-x hidden/clip/auto/scroll ancestor (matches JS).
        let mut contained = false;
        let mut cur_parent = node.parent_id.as_deref();
        let mut guard = 0usize;
        while let Some(pid) = cur_parent {
            if guard >= 64 {
                break;
            }
            guard += 1;
            let Some(&anc) = node_map.get(pid) else {
                break;
            };
            let ox = anc.overflow_x.trim();
            let o = anc.overflow.trim();
            let is_contained = matches!(ox, "hidden" | "clip" | "auto" | "scroll")
                || matches!(o, "hidden" | "clip" | "auto" | "scroll");
            if is_contained {
                contained = true;
                break;
            }
            cur_parent = anc.parent_id.as_deref();
        }
        if contained {
            continue;
        }
        let right_overflow = (node.rect.right() - snapshot.viewport_width_px).max(0.0);
        let left_overflow = (-node.rect.x).max(0.0);
        let overflow_px = right_overflow.max(left_overflow);

        if right_overflow > opts.tolerance_px || left_overflow > opts.tolerance_px {
            let side = if right_overflow >= left_overflow {
                "right"
            } else {
                "left"
            };
            out.push(Finding {
                kind: FindingKind::HorizontalOverflow,
                severity: Severity::Error,
                viewport_id: vp_id.to_string(),
                node_id: node.id.clone(),
                secondary_node_id: None,
                message: format!(
                    "Node `{}` overflows {side} viewport edge by {:.1}px (viewport {:.0}px)",
                    node.id, overflow_px, snapshot.viewport_width_px
                ),
                metrics: num_metrics([
                    ("overflowPx", overflow_px),
                    ("leftEdgePx", node.rect.x),
                    ("rightEdgePx", node.rect.right()),
                    ("viewportWidthPx", snapshot.viewport_width_px),
                ]),
            });
        }
    }
}

fn check_unintended_overlap(
    snapshot: &SpatialSnapshot,
    vp_id: &str,
    opts: &AuditOptions,
    out: &mut Vec<Finding>,
) {
    let mut siblings_by_parent: BTreeMap<&str, Vec<&SpatialNode>> = BTreeMap::new();
    for node in &snapshot.nodes {
        if node.is_ignored(&opts.ignore_selectors)
            || node.is_floating
            || node.is_popover
            || (!node.is_leaf && node.display.eq_ignore_ascii_case("inline"))
            || node.rect.w <= 0.0
            || node.rect.h <= 0.0
        {
            continue;
        }
        if let Some(parent_id) = node.parent_id.as_deref() {
            siblings_by_parent.entry(parent_id).or_default().push(node);
        }
    }

    for mut siblings in siblings_by_parent.into_values() {
        if siblings.len() < 2 {
            continue;
        }
        siblings.sort_by(|a, b| a.rect.x.total_cmp(&b.rect.x).then_with(|| a.id.cmp(&b.id)));

        for i in 0..siblings.len() {
            let a = siblings[i];
            let a_right = a.rect.right();
            for &b in &siblings[(i + 1)..] {
                if b.rect.x >= a_right - opts.overlap_floor_px {
                    break;
                }
                let (ox, oy) = a.rect.overlap_xy(b.rect);
                if ox > opts.overlap_floor_px && oy > opts.overlap_floor_px {
                    let (first, second) = if a.id <= b.id { (a, b) } else { (b, a) };
                    let area = ox * oy;
                    out.push(Finding {
                        kind: FindingKind::UnintendedOverlap,
                        severity: Severity::Error,
                        viewport_id: vp_id.to_string(),
                        node_id: first.id.clone(),
                        secondary_node_id: Some(second.id.clone()),
                        message: format!(
                            "Sibling leaf nodes `{}` and `{}` overlap by {:.1}px × {:.1}px",
                            first.id, second.id, ox, oy
                        ),
                        metrics: num_metrics([
                            ("overlapXPx", ox),
                            ("overlapYPx", oy),
                            ("overlapAreaPx", area),
                        ]),
                    });
                }
            }
        }
    }
}

fn check_container_clip(
    snapshot: &SpatialSnapshot,
    vp_id: &str,
    node_map: &HashMap<&str, &SpatialNode>,
    opts: &AuditOptions,
    out: &mut Vec<Finding>,
) {
    // 1. Self scroll-vs-client clipping on nodes with `overflow: hidden|clip`.
    for node in &snapshot.nodes {
        if node.is_ignored(&opts.ignore_selectors) {
            continue;
        }
        let (clip_x, clip_y) = self_clip_overflow(node);
        if clip_x > opts.clip_tol_px || clip_y > opts.clip_tol_px {
            out.push(Finding {
                kind: FindingKind::ContainerClip,
                severity: Severity::Error,
                viewport_id: vp_id.to_string(),
                node_id: node.id.clone(),
                secondary_node_id: None,
                message: format!(
                    "Container `{}` clips its own content by {:.1}px horizontally and {:.1}px vertically",
                    node.id, clip_x, clip_y
                ),
                metrics: num_metrics([("overflowXPx", clip_x), ("overflowYPx", clip_y)]),
            });
        }
    }

    // 2. Non-floating direct child extending past its clipped parent's bounds.
    for child in &snapshot.nodes {
        if child.is_ignored(&opts.ignore_selectors)
            || child.is_floating
            || (child.rect.w <= 0.0 && child.rect.h <= 0.0)
        {
            continue;
        }
        let Some(parent_id) = child.parent_id.as_deref() else {
            continue;
        };
        let Some(&parent) = node_map.get(parent_id) else {
            continue;
        };
        if parent.is_ignored(&opts.ignore_selectors)
            || !parent.clips_any()
            || parent.rect.w <= 0.0
            || parent.rect.h <= 0.0
        {
            continue;
        }

        let (ox, oy) = child_outside_parent_clip(child, parent);
        if ox > opts.clip_tol_px || oy > opts.clip_tol_px {
            out.push(Finding {
                kind: FindingKind::ContainerClip,
                severity: Severity::Error,
                viewport_id: vp_id.to_string(),
                node_id: parent.id.clone(),
                secondary_node_id: Some(child.id.clone()),
                message: format!(
                    "Child `{}` extends past clipped container `{}` by {:.1}px horizontally and {:.1}px vertically",
                    child.id, parent.id, ox, oy
                ),
                metrics: num_metrics([("overflowXPx", ox), ("overflowYPx", oy)]),
            });
        }
    }
}

fn check_popover_clip(
    snapshot: &SpatialSnapshot,
    vp_id: &str,
    node_map: &HashMap<&str, &SpatialNode>,
    opts: &AuditOptions,
    out: &mut Vec<Finding>,
) {
    for node in &snapshot.nodes {
        if node.is_ignored(&opts.ignore_selectors) || !node.is_popover {
            continue;
        }

        // 1. Viewport edge clipping check using `viewport_rect.unwrap_or(rect)`.
        let vp_rect = node.viewport_rect.unwrap_or(node.rect);
        if snapshot.viewport_width_px > 0.0
            && snapshot.viewport_height_px > 0.0
            && (vp_rect.w > 0.0 || vp_rect.h > 0.0)
        {
            let left = (-vp_rect.x).max(0.0);
            let top = (-vp_rect.y).max(0.0);
            let right = (vp_rect.right() - snapshot.viewport_width_px).max(0.0);
            let bottom = (vp_rect.bottom() - snapshot.viewport_height_px).max(0.0);
            let max_clip = left.max(top).max(right).max(bottom);

            if max_clip > opts.clip_tol_px {
                out.push(Finding {
                    kind: FindingKind::PopoverClip,
                    severity: Severity::Error,
                    viewport_id: vp_id.to_string(),
                    node_id: node.id.clone(),
                    secondary_node_id: None,
                    message: format!(
                        "Popover `{}` is clipped by viewport bounds by {:.1}px",
                        node.id, max_clip
                    ),
                    metrics: num_metrics([
                        ("clippedLeftPx", left),
                        ("clippedRightPx", right),
                        ("clippedTopPx", top),
                        ("clippedBottomPx", bottom),
                        ("overflowPx", max_clip),
                    ]),
                });
            }
        }

        // 2. Ancestor `overflow: hidden|clip` clipping check (cycle-guarded).
        let mut visited: HashSet<&str> = HashSet::new();
        visited.insert(node.id.as_str());
        let mut current_parent = node.parent_id.as_deref();

        while let Some(pid) = current_parent {
            if !visited.insert(pid) {
                break;
            }
            let Some(&ancestor) = node_map.get(pid) else {
                break;
            };
            if !ancestor.is_ignored(&opts.ignore_selectors)
                && ancestor.clips_any()
                && ancestor.rect.w > 0.0
                && ancestor.rect.h > 0.0
            {
                let (ox, oy) = child_outside_parent_clip(node, ancestor);
                if ox > opts.clip_tol_px || oy > opts.clip_tol_px {
                    out.push(Finding {
                        kind: FindingKind::PopoverClip,
                        severity: Severity::Error,
                        viewport_id: vp_id.to_string(),
                        node_id: node.id.clone(),
                        secondary_node_id: Some(ancestor.id.clone()),
                        message: format!(
                            "Popover `{}` is clipped by ancestor `{}` ({:.1}px × {:.1}px outside)",
                            node.id, ancestor.id, ox, oy
                        ),
                        metrics: num_metrics([("overflowXPx", ox), ("overflowYPx", oy)]),
                    });
                }
            }
            current_parent = ancestor.parent_id.as_deref();
        }
    }
}

fn check_grid_row_crush(
    snapshot: &SpatialSnapshot,
    vp_id: &str,
    opts: &AuditOptions,
    out: &mut Vec<Finding>,
) {
    for node in &snapshot.nodes {
        if node.is_ignored(&opts.ignore_selectors) {
            continue;
        }
        let Some(track_px) = node.grid_row_track_px else {
            continue;
        };
        if track_px <= 0.0 {
            continue;
        }
        let actual_px = effective_grid_height(node);
        let overflow_px = actual_px - track_px;
        if overflow_px > opts.noise_floor_px {
            out.push(Finding {
                kind: FindingKind::GridRowCrush,
                severity: Severity::Error,
                viewport_id: vp_id.to_string(),
                node_id: node.id.clone(),
                secondary_node_id: None,
                message: format!(
                    "Grid item `{}` height ({:.1}px) exceeds fixed row track ({:.1}px) by {:.1}px",
                    node.id, actual_px, track_px, overflow_px
                ),
                metrics: num_metrics([
                    ("trackPx", track_px),
                    ("actualPx", actual_px),
                    ("overflowPx", overflow_px),
                ]),
            });
        }
    }
}

fn check_peer_asymmetry(
    snapshot: &SpatialSnapshot,
    vp_id: &str,
    opts: &AuditOptions,
    out: &mut Vec<Finding>,
) {
    let mut by_group: BTreeMap<&str, Vec<&SpatialNode>> = BTreeMap::new();
    for node in &snapshot.nodes {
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
            let Some((min_node, max_node)) = min_max_height(&band) else {
                continue;
            };
            let spread_px = max_node.rect.h - min_node.rect.h;
            if spread_px > opts.peer_asymmetry_px {
                out.push(Finding {
                    kind: FindingKind::PeerAsymmetry,
                    severity: Severity::Error,
                    viewport_id: vp_id.to_string(),
                    node_id: max_node.id.clone(),
                    secondary_node_id: Some(min_node.id.clone()),
                    message: format!(
                        "Peer group `{group}` row height diverges by {:.1}px (`{}` {:.1}px vs `{}` {:.1}px)",
                        spread_px, max_node.id, max_node.rect.h, min_node.id, min_node.rect.h
                    ),
                    metrics: num_metrics([
                        ("minHeightPx", min_node.rect.h),
                        ("maxHeightPx", max_node.rect.h),
                        ("spreadPx", spread_px),
                    ]),
                });
            }
        }
    }
}

fn check_target_too_small(
    snapshot: &SpatialSnapshot,
    vp_id: &str,
    opts: &AuditOptions,
    out: &mut Vec<Finding>,
) {
    let Some(min_px) = opts.min_target_px else {
        return;
    };
    if min_px <= 0.0 {
        return;
    }

    for node in &snapshot.nodes {
        if node.is_ignored(&opts.ignore_selectors) || !node.is_interactive {
            continue;
        }
        if node.rect.w < min_px || node.rect.h < min_px {
            out.push(Finding {
                kind: FindingKind::TargetTooSmall,
                severity: Severity::Error,
                viewport_id: vp_id.to_string(),
                node_id: node.id.clone(),
                secondary_node_id: None,
                message: format!(
                    "Interactive target `{}` is {:.1}px × {:.1}px (minimum {:.0}px)",
                    node.id, node.rect.w, node.rect.h, min_px
                ),
                metrics: num_metrics([
                    ("widthPx", node.rect.w),
                    ("heightPx", node.rect.h),
                    ("minTargetPx", min_px),
                ]),
            });
        }
    }
}

fn check_forbidden_text(
    snapshot: &SpatialSnapshot,
    vp_id: &str,
    opts: &AuditOptions,
    matchers: &[PatternMatcher],
    out: &mut Vec<Finding>,
) {
    if matchers.is_empty() {
        return;
    }

    for node in &snapshot.nodes {
        if node.is_ignored(&opts.ignore_selectors) {
            continue;
        }
        let Some(text) = node.text_snippet.as_deref() else {
            continue;
        };
        for matcher in matchers {
            if let Some((pattern, matched)) = matcher.find(text) {
                let mut metrics = BTreeMap::new();
                metrics.insert("pattern".to_string(), Value::String(pattern.to_string()));
                metrics.insert("match".to_string(), Value::String(matched.to_string()));
                out.push(Finding {
                    kind: FindingKind::ForbiddenText,
                    severity: Severity::Error,
                    viewport_id: vp_id.to_string(),
                    node_id: node.id.clone(),
                    secondary_node_id: None,
                    message: format!(
                        "Node `{}` contains forbidden text `{matched}` matching `{pattern}`",
                        node.id
                    ),
                    metrics,
                });
                break;
            }
        }
    }
}

/// Self-clipping overflow `(clip_x, clip_y)` when `overflow` is `hidden|clip`.
pub(crate) fn self_clip_overflow(node: &SpatialNode) -> (f64, f64) {
    let clip_x = if node.clips_x() && node.client_width > 0.0 {
        (node.scroll_width - node.client_width).max(0.0)
    } else {
        0.0
    };
    let clip_y = if node.clips_y() && node.client_height > 0.0 {
        (node.scroll_height - node.client_height).max(0.0)
    } else {
        0.0
    };
    (clip_x, clip_y)
}

/// Amount `(ox, oy)` by which `child.rect` extends outside `container.rect` along clipped axes.
pub(crate) fn child_outside_parent_clip(child: &SpatialNode, container: &SpatialNode) -> (f64, f64) {
    let ox = if container.clips_x() {
        (child.rect.right() - container.rect.right())
            .max(container.rect.x - child.rect.x)
            .max(0.0)
    } else {
        0.0
    };
    let oy = if container.clips_y() {
        (child.rect.bottom() - container.rect.bottom())
            .max(container.rect.y - child.rect.y)
            .max(0.0)
    } else {
        0.0
    };
    (ox, oy)
}

/// Partition nodes into horizontal bands where all items in a band have `|y - band_y| <= band_tol_px`.
pub(crate) fn partition_horizontal_bands<'a>(
    mut nodes: Vec<&'a SpatialNode>,
    band_tol_px: f64,
) -> Vec<Vec<&'a SpatialNode>> {
    nodes.sort_by(|a, b| a.rect.y.total_cmp(&b.rect.y).then_with(|| a.id.cmp(&b.id)));
    let mut bands: Vec<Vec<&'a SpatialNode>> = Vec::new();
    for node in nodes {
        if let Some(last_band) = bands.last_mut()
            && let Some(anchor) = last_band.first()
            && (node.rect.y - anchor.rect.y).abs() <= band_tol_px
        {
            last_band.push(node);
            continue;
        }
        bands.push(vec![node]);
    }
    bands
}

/// Deterministically return `(min_height_node, max_height_node)` for a non-empty band.
pub(crate) fn min_max_height<'a>(
    band: &[&'a SpatialNode],
) -> Option<(&'a SpatialNode, &'a SpatialNode)> {
    let mut iter = band.iter().copied();
    let first = iter.next()?;
    let mut min_node = first;
    let mut max_node = first;
    for node in iter {
        if node.rect.h < min_node.rect.h
            || (node.rect.h == min_node.rect.h && node.id < min_node.id)
        {
            min_node = node;
        }
        if node.rect.h > max_node.rect.h
            || (node.rect.h == max_node.rect.h && node.id < max_node.id)
        {
            max_node = node;
        }
    }
    Some((min_node, max_node))
}
