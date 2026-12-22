//! Pure single-state layout lint (`audit(snapshots, opts) -> SpatialReport`).
//!
//! Requires no baseline snapshot. Reports are identical to `audit()` in
//! `packages/spatial-check/src/audit.mjs`.

#[cfg(not(target_arch = "wasm32"))]
use std::time::Instant;

use regex::Regex;
use serde_json::json;

use crate::detect::{
    container_clips, content_spills, grid_row_crushes, hidden_text, hides_text, horizontal_overflows,
    peer_asymmetries, popover_clips, sibling_overlaps,
};
use crate::model::{
    AuditOptions, Finding, FindingKind, ReportMode, SpatialReport, SpatialSnapshot, finding,
    round2, sort_findings, viewport_label,
};

/// Escape a bare `{`, which JS regexes read as text and Rust's reject (e.g. `{{token}}`).
fn escape_bare_braces(pattern: &str) -> String {
    let mut out = String::with_capacity(pattern.len() + 4);
    let mut rest = pattern;
    while let Some(c) = rest.chars().next() {
        let mut len = c.len_utf8();
        if c == '\\' {
            let escaped = rest[1..].chars().next();
            len += escaped.map_or(0, char::len_utf8);
            // `\p{..}`, `\u{..}` and `\x{..}` own their braces.
            if matches!(escaped, Some('p' | 'P' | 'u' | 'x')) && rest[len..].starts_with('{') {
                len += rest[len..].find('}').map_or(0, |end| end + 1);
            }
        } else if c == '{' {
            let is_quantifier = rest.find('}').is_some_and(|end| {
                let body = &rest[1..end];
                body.starts_with(|d: char| d.is_ascii_digit())
                    && body.chars().all(|d| d.is_ascii_digit() || d == ',')
                    && body.matches(',').count() <= 1
            });
            if !is_quantifier {
                out.push('\\');
            }
        }
        out.push_str(&rest[..len]);
        rest = &rest[len..];
    }
    out
}

/// Reject `forbiddenText` patterns this engine cannot run. [`audit`] treats such patterns as
/// literal text, which would silently match nothing, so callers taking patterns from another
/// language should check first.
pub fn validate_forbidden_text(opts: &AuditOptions) -> Result<(), String> {
    for pattern in &opts.forbidden_text {
        if let Err(err) = Regex::new(&escape_bare_braces(pattern)) {
            let reason = err.to_string();
            let last = reason.lines().last().unwrap_or("invalid regex");
            return Err(format!("unsupported forbiddenText pattern `{pattern}`: {last}"));
        }
    }
    Ok(())
}

fn compile(pattern: &str) -> Regex {
    Regex::new(&escape_bare_braces(pattern))
        .unwrap_or_else(|_| Regex::new(&regex::escape(pattern)).expect("escaped literal compiles"))
}

/// Run single-state geometric layout checks across one or more viewport snapshots.
pub fn audit(snapshots: &[SpatialSnapshot], opts: &AuditOptions) -> SpatialReport {
    #[cfg(not(target_arch = "wasm32"))]
    let start = Instant::now();
    let patterns: Vec<(&str, Regex)> = opts
        .forbidden_text
        .iter()
        .filter(|p| !p.is_empty())
        .map(|p| (p.as_str(), compile(p)))
        .collect();

    let mut findings = Vec::new();
    let mut viewports_checked = Vec::with_capacity(snapshots.len());
    for snapshot in snapshots {
        let vp = viewport_label(snapshot);
        audit_snapshot(snapshot, &vp, opts, &patterns, &mut findings);
        viewports_checked.push(vp);
    }
    sort_findings(&mut findings);

    #[cfg(not(target_arch = "wasm32"))]
    let duration_ms = round2(start.elapsed().as_secs_f64() * 1000.0);
    #[cfg(target_arch = "wasm32")]
    let duration_ms = 0.0;
    SpatialReport::new(ReportMode::Audit, duration_ms, viewports_checked, findings, opts.rules.as_ref())
}

fn audit_snapshot(
    snapshot: &SpatialSnapshot,
    vp: &str,
    opts: &AuditOptions,
    patterns: &[(&str, Regex)],
    out: &mut Vec<Finding>,
) {
    let limits = opts.limits();
    let on = |kind| opts.is_enabled(kind);

    if on(FindingKind::HorizontalOverflow) {
        let width = snapshot.viewport_width_px;
        for h in horizontal_overflows(snapshot, &limits) {
            let id = &h.node.id;
            let detail = if h.right >= h.left {
                format!("right edge ({}px) exceeds viewport ({width}px) by {}px", h.node_right, h.right)
            } else {
                format!("left edge ({}px) extends past viewport by {}px", h.node_left, h.left)
            };
            out.push(finding(
                FindingKind::HorizontalOverflow,
                vp,
                id,
                None,
                format!("{id} overflows horizontally: {detail}"),
                json!({
                    "overflowRightPx": h.right,
                    "overflowLeftPx": h.left,
                    "nodeRightPx": h.node_right,
                    "nodeLeftPx": h.node_left,
                    "viewportWidthPx": width,
                }),
            ));
        }
    }

    // Before UnintendedOverlap, which leaves the same defect to it.
    let hidden = if on(FindingKind::TextOccluded) { hidden_text(snapshot, &limits) } else { Vec::new() };
    for h in &hidden {
        let percent = (h.covered / h.text * 100.0 + 0.5).floor();
        out.push(finding(
            FindingKind::TextOccluded,
            vp,
            &h.node.id,
            Some(&h.cover.id),
            format!("Text of {} is hidden behind {} ({percent}% covered)", h.node.id, h.cover.id),
            json!({ "coveredPx": h.covered, "textPx": h.text, "coveredPercent": percent }),
        ));
    }

    if on(FindingKind::UnintendedOverlap) {
        for h in sibling_overlaps(snapshot, &limits) {
            if hides_text(snapshot, &hidden, h.a, h.b) {
                continue;
            }
            out.push(finding(
                FindingKind::UnintendedOverlap,
                vp,
                &h.a.id,
                Some(&h.b.id),
                format!("{} overlaps sibling {} by {}x{}px", h.a.id, h.b.id, h.x, h.y),
                json!({ "overlapXPx": h.x, "overlapYPx": h.y, "overlapAreaPx": h.area }),
            ));
        }
        for h in content_spills(snapshot, &limits) {
            if hides_text(snapshot, &hidden, h.a, h.b) {
                continue;
            }
            out.push(finding(
                FindingKind::UnintendedOverlap,
                vp,
                &h.a.id,
                Some(&h.b.id),
                format!(
                    "Content of {} and {} overlaps by {}x{}px outside its container",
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

    let (popovers, popover_ancestors) = popover_clips(snapshot, &limits);
    if on(FindingKind::PopoverClip) {
        for h in popovers {
            let (by, label) = match h.ancestor {
                Some(a) => ("ancestor", format!("ancestor {}", a.id)),
                None => ("viewport", "viewport bounds".to_string()),
            };
            let max = h.top.max(h.right).max(h.bottom).max(h.left);
            out.push(finding(
                FindingKind::PopoverClip,
                vp,
                &h.node.id,
                h.ancestor.map(|a| a.id.as_str()),
                format!("Popover {} is clipped by {label} (max {max}px)", h.node.id),
                json!({
                    "clippedBy": by,
                    "clipTopPx": h.top,
                    "clipRightPx": h.right,
                    "clipBottomPx": h.bottom,
                    "clipLeftPx": h.left,
                }),
            ));
        }
    }

    if on(FindingKind::ContainerClip) {
        for h in container_clips(snapshot, &limits, &popover_ancestors) {
            let what = match h.child {
                Some(child) => format!("child {}", child.id),
                None => "overflow content".to_string(),
            };
            out.push(finding(
                FindingKind::ContainerClip,
                vp,
                &h.node.id,
                h.child.map(|c| c.id.as_str()),
                format!("Container {} clips {what} (x:{}px, y:{}px)", h.node.id, h.x, h.y),
                json!({ "clipXPx": h.x, "clipYPx": h.y, "reason": h.reason }),
            ));
        }
    }

    if on(FindingKind::GridRowCrush) {
        for h in grid_row_crushes(snapshot, &limits) {
            out.push(finding(
                FindingKind::GridRowCrush,
                vp,
                &h.node.id,
                None,
                format!("{} exceeds fixed {}px grid row track by {}px", h.node.id, h.track, h.excess),
                json!({
                    "trackPx": h.track,
                    "actualHeightPx": h.actual,
                    "scrollHeightPx": h.scroll,
                    "excessPx": h.excess,
                }),
            ));
        }
    }

    if on(FindingKind::PeerAsymmetry) {
        for h in peer_asymmetries(snapshot, &limits) {
            out.push(finding(
                FindingKind::PeerAsymmetry,
                vp,
                &h.max.id,
                Some(&h.min.id),
                format!(
                    "Peers {} ({}px) and {} ({}px) diverge by {}px",
                    h.max.id, h.max_height, h.min.id, h.min_height, h.delta
                ),
                json!({
                    "peerGroup": h.group,
                    "maxHeightPx": h.max_height,
                    "minHeightPx": h.min_height,
                    "deltaPx": h.delta,
                }),
            ));
        }
    }

    if on(FindingKind::BrokenWord) {
        for node in snapshot.nodes.iter().filter(|n| !limits.ignores(n)) {
            let Some(broken) = &node.broken_word else {
                continue;
            };
            out.push(finding(
                FindingKind::BrokenWord,
                vp,
                &node.id,
                None,
                format!("The word \"{}\" in {} is split over {} lines", broken.word, node.id, broken.lines),
                json!({ "word": broken.word, "lines": broken.lines, "widthPx": round2(node.rect.w) }),
            ));
        }
    }

    if on(FindingKind::SectionCollapse) {
        for node in snapshot.nodes.iter().filter(|n| n.is_collapsed && !limits.ignores(n)) {
            out.push(finding(
                FindingKind::SectionCollapse,
                vp,
                &node.id,
                None,
                format!("{} has no height, so its content is missing", node.id),
                json!({ "widthPx": round2(node.rect.w) }),
            ));
        }
    }

    if let Some(min) = opts.min_target_px.filter(|&m| m > 0.0)
        && on(FindingKind::TargetTooSmall)
    {
        for node in snapshot.nodes.iter().filter(|n| n.is_interactive && !limits.ignores(n)) {
            if node.rect.w >= min && node.rect.h >= min {
                continue;
            }
            let (w, h) = (round2(node.rect.w), round2(node.rect.h));
            out.push(finding(
                FindingKind::TargetTooSmall,
                vp,
                &node.id,
                None,
                format!("Interactive target {} is {w}x{h}px (min {min}px)", node.id),
                json!({ "widthPx": w, "heightPx": h, "minTargetPx": min }),
            ));
        }
    }

    if !patterns.is_empty() && on(FindingKind::ForbiddenText) {
        for node in snapshot.nodes.iter().filter(|n| !limits.ignores(n)) {
            let Some(text) = node.text_snippet.as_deref().filter(|t| !t.is_empty()) else {
                continue;
            };
            for (source, regex) in patterns {
                let Some(matched) = regex.find(text) else {
                    continue;
                };
                let matched = matched.as_str();
                out.push(finding(
                    FindingKind::ForbiddenText,
                    vp,
                    &node.id,
                    None,
                    format!("{} contains forbidden text \"{matched}\"", node.id),
                    json!({ "matched": matched, "pattern": source, "textSnippet": text }),
                ));
            }
        }
    }
}
