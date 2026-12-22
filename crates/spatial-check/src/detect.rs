//! Geometry detectors shared by [`crate::audit`] and [`crate::diff`].
//!
//! Each detector mirrors its namesake in `packages/spatial-check/src/audit.mjs`; the randomized
//! parity suite asserts both engines return byte-identical reports. Change them together.

use std::collections::{HashMap, HashSet};

use crate::model::{Rect, SpatialNode, SpatialSnapshot, round2};

const MAX_ANCESTOR_DEPTH: usize = 64;

/// Thresholds and ignore lists common to audit and diff options.
pub(crate) struct Limits<'a> {
    pub tolerance_px: f64,
    pub overlap_floor_px: f64,
    pub clip_tol_px: f64,
    pub noise_floor_px: f64,
    pub peer_asymmetry_px: f64,
    pub hidden_text_px: f64,
    pub ignore_ids: &'a [String],
    pub ignore_selectors: &'a [String],
}

impl Limits<'_> {
    pub fn ignores(&self, node: &SpatialNode) -> bool {
        self.ignore_ids.contains(&node.id) || node.is_ignored(self.ignore_selectors)
    }
}

pub(crate) struct OverlapHit<'a> {
    pub a: &'a SpatialNode,
    pub b: &'a SpatialNode,
    pub x: f64,
    pub y: f64,
    pub area: f64,
}

pub(crate) struct OverflowHit<'a> {
    pub node: &'a SpatialNode,
    pub right: f64,
    pub left: f64,
    pub node_right: f64,
    pub node_left: f64,
}

pub(crate) struct PopoverHit<'a> {
    pub node: &'a SpatialNode,
    pub ancestor: Option<&'a SpatialNode>,
    pub top: f64,
    pub right: f64,
    pub bottom: f64,
    pub left: f64,
}

pub(crate) struct ClipHit<'a> {
    pub node: &'a SpatialNode,
    pub child: Option<&'a SpatialNode>,
    pub x: f64,
    pub y: f64,
    pub reason: &'static str,
}

pub(crate) struct CrushHit<'a> {
    pub node: &'a SpatialNode,
    pub track: f64,
    pub actual: f64,
    pub scroll: f64,
    pub excess: f64,
}

pub(crate) struct AsymmetryHit<'a> {
    pub group: &'a str,
    pub max: &'a SpatialNode,
    pub min: &'a SpatialNode,
    pub max_height: f64,
    pub min_height: f64,
    pub delta: f64,
}

pub(crate) struct HiddenTextHit<'a> {
    pub node: &'a SpatialNode,
    pub cover: &'a SpatialNode,
    pub covered: f64,
    pub text: f64,
}

fn has_area(node: &SpatialNode) -> bool {
    node.rect.w > 0.0 && node.rect.h > 0.0
}

/// Group nodes by key while preserving first-seen order.
fn group_by<'a, K: std::hash::Hash + Eq>(
    nodes: impl Iterator<Item = (K, &'a SpatialNode)>,
) -> Vec<Vec<&'a SpatialNode>> {
    let mut index: HashMap<K, usize> = HashMap::new();
    let mut groups: Vec<Vec<&SpatialNode>> = Vec::new();
    for (key, node) in nodes {
        let slot = *index.entry(key).or_insert_with(|| {
            groups.push(Vec::new());
            groups.len() - 1
        });
        groups[slot].push(node);
    }
    groups
}

fn index_by_id(snapshot: &SpatialSnapshot) -> HashMap<&str, &SpatialNode> {
    snapshot.nodes.iter().map(|n| (n.id.as_str(), n)).collect()
}

fn ancestors<'a>(
    node: &SpatialNode,
    by_id: &HashMap<&'a str, &'a SpatialNode>,
) -> impl Iterator<Item = &'a SpatialNode> {
    let mut next = node.parent_id.as_deref().and_then(|p| by_id.get(p).copied());
    std::iter::from_fn(move || {
        let current = next?;
        next = current.parent_id.as_deref().and_then(|p| by_id.get(p).copied());
        Some(current)
    })
    .take(MAX_ANCESTOR_DEPTH)
}

/// Text painted behind another element, as measured by the probe.
pub(crate) fn hidden_text<'a>(snapshot: &'a SpatialSnapshot, limits: &Limits) -> Vec<HiddenTextHit<'a>> {
    if snapshot.nodes.iter().all(|n| n.occluded_by.is_none()) {
        return Vec::new();
    }
    let by_id = index_by_id(snapshot);
    let hits = snapshot.nodes.iter().filter_map(|node| {
        let o = node.occluded_by.as_ref()?;
        let cover = by_id.get(o.id.as_str()).copied()?;
        let is_reported = o.covered_px >= limits.hidden_text_px && !limits.ignores(node) && !limits.ignores(cover);
        is_reported.then_some(HiddenTextHit { node, cover, covered: o.covered_px, text: o.text_px })
    });
    hits.collect()
}

/// Whether text in one of two boxes is hidden behind the other.
pub(crate) fn hides_text(
    snapshot: &SpatialSnapshot,
    hits: &[HiddenTextHit],
    a: &SpatialNode,
    b: &SpatialNode,
) -> bool {
    if hits.is_empty() {
        return false;
    }
    let by_id = index_by_id(snapshot);
    let within = |n: &SpatialNode, target: &SpatialNode| {
        std::ptr::eq(n, target)
            || ancestors(n, &by_id).take(MAX_ANCESTOR_DEPTH - 1).any(|p| std::ptr::eq(p, target))
    };
    hits.iter().any(|h| {
        (within(h.node, a) && within(h.cover, b)) || (within(h.node, b) && within(h.cover, a))
    })
}

/// Text painted in each box or in what it holds, by box id.
fn texts_by_box(snapshot: &SpatialSnapshot) -> HashMap<&str, Vec<Rect>> {
    let by_id = index_by_id(snapshot);
    let mut found: HashMap<&str, Vec<Rect>> = HashMap::new();
    for node in &snapshot.nodes {
        let Some(ink) = node.ink_rect.filter(|_| node.text_snippet.as_deref().is_some_and(|t| !t.is_empty())) else {
            continue;
        };
        for n in std::iter::once(node).chain(ancestors(node, &by_id)).take(MAX_ANCESTOR_DEPTH) {
            found.entry(n.id.as_str()).or_default().push(ink);
        }
    }
    found
}

/// Painted content that can be lost. Text moved off-screen from a box that is on it is hidden on purpose.
fn losable_ink(node: &SpatialNode, viewport: f64, tol: f64) -> Option<Rect> {
    let ink = node.ink_rect.filter(|r| r.w > 0.0 && r.h > 0.0)?;
    let is_away = ink.right() <= 0.0 || ink.x >= viewport;
    let box_fits = node.rect.x >= -tol && node.rect.right() <= viewport + tol;
    (!(is_away && box_fits)).then_some(ink)
}

fn contains(outer: Rect, inner: Rect, tol: f64) -> bool {
    inner.x >= outer.x - tol
        && inner.y >= outer.y - tol
        && inner.right() <= outer.right() + tol
        && inner.bottom() <= outer.bottom() + tol
}

pub(crate) fn sibling_overlaps<'a>(
    snapshot: &'a SpatialSnapshot,
    limits: &Limits,
) -> Vec<OverlapHit<'a>> {
    let candidates = snapshot.nodes.iter().filter_map(|n| {
        let skip = limits.ignores(n)
            || n.is_floating
            || n.is_popover
            || n.allows_overlap
            || (!n.is_leaf && n.display == "inline")
            || !has_area(n);
        // Top-level nodes are siblings of each other.
        (!skip).then_some((n.parent_id.as_deref().unwrap_or(""), n))
    });

    let floor = limits.overlap_floor_px;
    // Text placed on top of a picture or panel: one box lies inside the other, it holds text that does
    // not run into text of the other, and none is hidden. Needs a snapshot that says what is hidden.
    let hidden = if snapshot.measures_hidden_text { hidden_text(snapshot, limits) } else { Vec::new() };
    let texts = std::cell::OnceCell::new();
    let is_deliberate = |a: &SpatialNode, b: &SpatialNode| {
        if !snapshot.measures_hidden_text || !(contains(a.rect, b.rect, floor) || contains(b.rect, a.rect, floor)) {
            return false;
        }
        let texts = texts.get_or_init(|| texts_by_box(snapshot));
        let texts_in = |n: &SpatialNode| texts.get(n.id.as_str()).map_or(&[][..], Vec::as_slice);
        let inside = |inner: &SpatialNode, outer: &SpatialNode| {
            contains(outer.rect, inner.rect, floor) && !texts_in(inner).is_empty()
        };
        let collide = |p: &Rect, q: &Rect| {
            let (x, y) = p.overlap_xy(*q);
            x > floor && y > floor.max(p.h.min(q.h) * SPILL_MIN_HEIGHT_RATIO)
        };
        (inside(a, b) || inside(b, a))
            && !texts_in(a).iter().any(|p| texts_in(b).iter().any(|q| collide(p, q)))
            && !hides_text(snapshot, &hidden, a, b)
    };
    let mut hits = Vec::new();
    for mut siblings in group_by(candidates) {
        siblings.sort_by(|a, b| a.rect.x.total_cmp(&b.rect.x).then_with(|| a.id.cmp(&b.id)));
        for (i, &a) in siblings.iter().enumerate() {
            for &b in &siblings[i + 1..] {
                if b.rect.x >= a.rect.right() - floor {
                    break;
                }
                // Text on neighbouring lines: line boxes may be shorter than the glyph boxes in them.
                if a.display == "inline" && b.display == "inline" {
                    continue;
                }
                let (x, y) = a.rect.overlap_xy(b.rect);
                if x > floor && y > floor && !is_deliberate(a, b) {
                    let (a, b) = if a.id <= b.id { (a, b) } else { (b, a) };
                    hits.push(OverlapHit {
                        a,
                        b,
                        x: round2(x),
                        y: round2(y),
                        area: round2(x * y),
                    });
                }
            }
        }
    }
    hits
}

/// Glyphs do not fill their line: boxes of tightly set lines overlap by up to about a third.
const SPILL_MIN_HEIGHT_RATIO: f64 = 0.35;

/// Content that leaves its container and covers other content, whatever their parents.
pub(crate) fn content_spills<'a>(
    snapshot: &'a SpatialSnapshot,
    limits: &Limits,
) -> Vec<OverlapHit<'a>> {
    let by_id = index_by_id(snapshot);
    let floor = limits.overlap_floor_px;
    let lineage = |node: &'a SpatialNode| -> Vec<&'a SpatialNode> {
        std::iter::once(node).chain(ancestors(node, &by_id)).take(MAX_ANCESTOR_DEPTH).collect()
    };
    let same = |a: &SpatialNode, b: &SpatialNode| std::ptr::eq(a, b);
    let parent_of = |n: &SpatialNode| n.parent_id.as_deref().and_then(|p| by_id.get(p).copied());

    // Dialogs, menus, floats and sticky bars cover the page on purpose: compare only within one.
    let painted = snapshot.nodes.iter().filter_map(|n| {
        let ink = n.ink_rect.filter(|r| r.w > 0.0 && r.h > 0.0);
        if ink.is_none() || n.allows_overlap || limits.ignores(n) {
            return None;
        }
        let layer = lineage(n)
            .into_iter()
            .find(|a| a.is_floating || a.is_popover || a.allows_overlap)
            .map_or("", |a| a.id.as_str());
        Some((layer, n))
    });

    let mut hits = Vec::new();
    for mut items in group_by(painted) {
        let ink = |n: &SpatialNode| n.ink_rect.unwrap_or_default();
        items.sort_by(|a, b| ink(a).y.total_cmp(&ink(b).y));
        for (i, &a) in items.iter().enumerate() {
            let ra = ink(a);
            for &b in &items[i + 1..] {
                let rb = ink(b);
                if rb.y >= ra.bottom() - floor {
                    break;
                }
                let (x, y) = ra.overlap_xy(rb);
                if x <= floor || y <= floor || y < ra.h.min(rb.h) * SPILL_MIN_HEIGHT_RATIO {
                    continue;
                }
                let (chain_a, chain_b) = (lineage(a), lineage(b));
                let within = |chain: &[&SpatialNode], n: &SpatialNode| chain.iter().any(|c| same(c, n));
                if within(&chain_a, b) || within(&chain_b, a) {
                    continue;
                }
                // The two boxes just below the closest common ancestor.
                let branch = |chain: &[&'a SpatialNode], other: &[&SpatialNode]| {
                    chain.iter().copied().find(|n| {
                        !within(other, n) && parent_of(n).is_none_or(|p| within(other, p))
                    })
                };
                let (Some(box_a), Some(box_b)) = (branch(&chain_a, &chain_b), branch(&chain_b, &chain_a)) else {
                    continue;
                };
                let (bx, by) = box_a.rect.overlap_xy(box_b.rect);
                if bx > floor && by > floor {
                    continue;
                }
                let (a, b) = if a.id <= b.id { (a, b) } else { (b, a) };
                hits.push(OverlapHit { a, b, x: round2(x), y: round2(y), area: round2(x * y) });
            }
        }
    }
    hits
}

/// Elements inside the page wrapper with content past the edge of the viewport, in themselves or in
/// what they hold. Decoration has no content; a floating box entirely off-screen is parked there; and
/// sliders move their contents with a transform.
fn cut_by_page_wrapper<'a>(
    snapshot: &'a SpatialSnapshot,
    by_id: &HashMap<&'a str, &'a SpatialNode>,
    limits: &Limits,
) -> HashSet<&'a str> {
    let viewport = snapshot.viewport_width_px;
    let mut cut = HashSet::new();
    for node in &snapshot.nodes {
        let Some(ink) = losable_ink(node, viewport, limits.tolerance_px) else {
            continue;
        };
        let is_past = ink.right() - viewport > limits.tolerance_px || -ink.x > limits.tolerance_px;
        if !is_past || limits.ignores(node) {
            continue;
        }
        let mut chain = Vec::new();
        let mut is_parked = false;
        let mut is_wrapped = false;
        for n in std::iter::once(node).chain(ancestors(node, by_id)).take(MAX_ANCESTOR_DEPTH + 1) {
            if n.is_page_wrapper {
                is_wrapped = true;
                break;
            }
            is_parked |= n.is_transformed;
            is_parked |= n.is_floating && (n.rect.x >= viewport || n.rect.right() <= 0.0);
            chain.push(n.id.as_str());
        }
        if is_wrapped && !is_parked {
            cut.extend(chain);
        }
        if node.is_page_wrapper {
            cut.insert(node.id.as_str()); // its own text
        }
    }
    cut
}

pub(crate) fn horizontal_overflows<'a>(
    snapshot: &'a SpatialSnapshot,
    limits: &Limits,
) -> Vec<OverflowHit<'a>> {
    let viewport = snapshot.viewport_width_px;
    if viewport <= 0.0 {
        return Vec::new();
    }
    let by_id = index_by_id(snapshot);
    let cut = if snapshot.nodes.iter().any(|n| n.is_page_wrapper) {
        cut_by_page_wrapper(snapshot, &by_id, limits)
    } else {
        HashSet::new()
    };
    let mut hits = Vec::new();
    for node in &snapshot.nodes {
        if limits.ignores(node) || node.is_popover || !has_area(node) {
            continue;
        }
        if ancestors(node, &by_id).any(|a| !a.is_page_wrapper && (a.clips_x() || a.scrolls_x())) {
            continue;
        }
        let is_wrapped = ancestors(node, &by_id).any(|a| a.is_page_wrapper);
        if is_wrapped && !cut.contains(node.id.as_str()) {
            continue;
        }
        // Nothing scrolls inside the wrapper, so text that sticks out of its element is lost as well.
        let counts_ink = is_wrapped || (node.is_page_wrapper && cut.contains(node.id.as_str()));
        let ink = losable_ink(node, viewport, limits.tolerance_px).filter(|_| counts_ink).unwrap_or(node.rect);
        let node_left = node.rect.x.min(ink.x);
        let node_right = node.rect.right().max(ink.right());
        let right = node_right - viewport;
        let left = -node_left;
        if right > limits.tolerance_px || left > limits.tolerance_px {
            hits.push(OverflowHit {
                node,
                right: round2(right.max(0.0)),
                left: round2(left.max(0.0)),
                node_right: round2(node_right),
                node_left: round2(node_left),
            });
        }
    }
    hits
}

/// Returns popover clips plus the ids of ancestors that caused them.
pub(crate) fn popover_clips<'a>(
    snapshot: &'a SpatialSnapshot,
    limits: &Limits,
) -> (Vec<PopoverHit<'a>>, HashSet<&'a str>) {
    let by_id = index_by_id(snapshot);
    let tol = limits.clip_tol_px;
    let mut hits = Vec::new();
    let mut clipping_ancestors = HashSet::new();

    for node in &snapshot.nodes {
        if limits.ignores(node) || !node.is_popover || !has_area(node) {
            continue;
        }
        let r = node.rect;
        for ancestor in ancestors(node, &by_id).filter(|a| has_area(a)) {
            let c = ancestor.rect;
            let on = |clips: bool, amount: f64| if clips { amount.max(0.0) } else { 0.0 };
            let left = on(ancestor.clips_x(), c.x - r.x);
            let right = on(ancestor.clips_x(), r.right() - c.right());
            let top = on(ancestor.clips_y(), c.y - r.y);
            let bottom = on(ancestor.clips_y(), r.bottom() - c.bottom());
            if [left, right, top, bottom].iter().any(|&v| v > tol) {
                clipping_ancestors.insert(ancestor.id.as_str());
                hits.push(PopoverHit {
                    node,
                    ancestor: Some(ancestor),
                    top: round2(top),
                    right: round2(right),
                    bottom: round2(bottom),
                    left: round2(left),
                });
                break;
            }
        }

        let v = node.viewport_rect.unwrap_or(r);
        let past = |edge: f64, limit: f64| if limit > 0.0 { (edge - limit).max(0.0) } else { 0.0 };
        let left = (-v.x).max(0.0);
        let top = (-v.y).max(0.0);
        let right = past(v.right(), snapshot.viewport_width_px);
        let bottom = past(v.bottom(), snapshot.viewport_height_px);
        if [left, right, top, bottom].iter().any(|&v| v > tol) {
            hits.push(PopoverHit {
                node,
                ancestor: None,
                top: round2(top),
                right: round2(right),
                bottom: round2(bottom),
                left: round2(left),
            });
        }
    }
    (hits, clipping_ancestors)
}

pub(crate) fn container_clips<'a>(
    snapshot: &'a SpatialSnapshot,
    limits: &Limits,
    popover_ancestors: &HashSet<&str>,
) -> Vec<ClipHit<'a>> {
    let mut children: HashMap<&str, Vec<&SpatialNode>> = HashMap::new();
    for node in &snapshot.nodes {
        if let Some(parent) = node.parent_id.as_deref()
            && !limits.ignores(node)
        {
            children.entry(parent).or_default().push(node);
        }
    }

    let tol = limits.clip_tol_px;
    let mut hits = Vec::new();
    for node in &snapshot.nodes {
        // Ellipsis, line clamping and clip-path cut content on purpose.
        let intent = node.clip_intent.as_deref().unwrap_or("");
        // What the page wrapper cuts off sideways is horizontal_overflows' business.
        let clips_x = !node.is_page_wrapper && node.clips_x() && !matches!(intent, "x" | "both");
        let clips_y = node.clips_y() && !matches!(intent, "y" | "both");
        if limits.ignores(node) || !has_area(node) || !(clips_x || clips_y) {
            continue;
        }
        let n = node.rect;
        let before = hits.len();
        for &child in children.get(node.id.as_str()).into_iter().flatten() {
            if child.is_popover || !has_area(child) {
                continue;
            }
            let c = child.rect;
            let axis = |clips: bool, start: f64, end: f64| {
                if clips { start.max(end).max(0.0) } else { 0.0 }
            };
            let x = axis(clips_x, n.x - c.x, c.right() - n.right());
            let y = axis(clips_y, n.y - c.y, c.bottom() - n.bottom());
            if x > tol || y > tol {
                hits.push(ClipHit {
                    node,
                    child: Some(child),
                    x: round2(x),
                    y: round2(y),
                    reason: "child-overflow",
                });
            }
        }
        if hits.len() > before || popover_ancestors.contains(node.id.as_str()) {
            continue;
        }

        let scroll = |clips: bool, content: f64, client: f64| {
            if clips && client > 0.0 { content - client } else { 0.0 }
        };
        let x = scroll(clips_x, node.scroll_width, node.client_width);
        let y = scroll(clips_y, node.scroll_height, node.client_height);
        if x > tol || y > tol {
            hits.push(ClipHit {
                node,
                child: None,
                x: round2(x.max(0.0)),
                y: round2(y.max(0.0)),
                reason: "scroll-overflow",
            });
        }
    }
    hits
}

pub(crate) fn grid_row_crushes<'a>(
    snapshot: &'a SpatialSnapshot,
    limits: &Limits,
) -> Vec<CrushHit<'a>> {
    snapshot
        .nodes
        .iter()
        .filter(|n| !limits.ignores(n))
        .filter_map(|node| {
            let track = node.grid_row_track_px.filter(|&t| t > 0.0)?;
            let actual = node.rect.h;
            let content = if node.scrolls_y() { actual } else { node.scroll_height.max(actual) };
            let excess = content - track;
            (excess > limits.noise_floor_px).then(|| CrushHit {
                node,
                track: round2(track),
                actual: round2(actual),
                scroll: round2(node.scroll_height),
                excess: round2(excess),
            })
        })
        .collect()
}

pub(crate) fn peer_asymmetries<'a>(
    snapshot: &'a SpatialSnapshot,
    limits: &Limits,
) -> Vec<AsymmetryHit<'a>> {
    let members = snapshot.nodes.iter().filter_map(|n| {
        let group = n.peer_group.as_deref().filter(|g| !g.is_empty())?;
        (!limits.ignores(n) && has_area(n))
            .then_some(((n.parent_id.as_deref().unwrap_or(""), group), n))
    });

    struct Band<'a> {
        top: f64,
        bottom: f64,
        items: Vec<&'a SpatialNode>,
    }

    let mut hits = Vec::new();
    for mut peers in group_by(members) {
        peers.sort_by(|a, b| {
            a.rect.y.total_cmp(&b.rect.y).then_with(|| a.rect.x.total_cmp(&b.rect.x))
        });
        let mut bands: Vec<Band> = Vec::new();
        for item in peers {
            let (top, bottom) = (item.rect.y, item.rect.bottom());
            match bands.iter_mut().find(|b| b.bottom.min(bottom) - b.top.max(top) > 0.0) {
                Some(band) => {
                    band.items.push(item);
                    band.top = band.top.min(top);
                    band.bottom = band.bottom.max(bottom);
                }
                None => bands.push(Band { top, bottom, items: vec![item] }),
            }
        }
        for band in bands {
            let by_height = |a: &&&SpatialNode, b: &&&SpatialNode| a.rect.h.total_cmp(&b.rect.h);
            // Ties resolve to the lowest id on both ends.
            let min = band.items.iter().min_by(|a, b| by_height(a, b).then_with(|| a.id.cmp(&b.id)));
            let max = band.items.iter().max_by(|a, b| by_height(a, b).then_with(|| b.id.cmp(&a.id)));
            let (Some(&min), Some(&max)) = (min, max) else {
                continue;
            };
            let delta = max.rect.h - min.rect.h;
            if delta > limits.peer_asymmetry_px {
                hits.push(AsymmetryHit {
                    group: max.peer_group.as_deref().unwrap_or(""),
                    max,
                    min,
                    max_height: round2(max.rect.h),
                    min_height: round2(min.rect.h),
                    delta: round2(delta),
                });
            }
        }
    }
    hits
}
