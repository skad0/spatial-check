//! Identity matching between two snapshots of the same page.
//!
//! Ids of elements without a test id or DOM id are positional (`ul > li:nth-of-type(2)`), so adding
//! one sibling renames all the following ones. Before comparing, each element of the earlier
//! snapshot is given the id its counterpart has in the later one.
//! Port of `packages/spatial-check/src/match.mjs`.

use std::collections::HashMap;

use crate::model::{Occlusion, SpatialNode, SpatialSnapshot};

const MAX_LCS_CELLS: usize = 250_000;
const DIGEST_LENGTH: usize = 200;
const MAX_DEPTH: usize = 64;

/// `prefix<digits>suffix` -> `prefix`, when `id` ends that way.
fn strip_number<'a>(id: &'a str, open: &str, close: &str) -> Option<&'a str> {
    let body = id.strip_suffix(close)?;
    let digits = body.bytes().rev().take_while(u8::is_ascii_digit).count();
    (digits > 0).then(|| body[..body.len() - digits].strip_suffix(open)).flatten()
}

fn is_positional(id: &str) -> bool {
    strip_number(id, "(", ")").is_some_and(|s| s.ends_with(":nth") || s.ends_with(":nth-of-type"))
}

/// `row#2` -> `row`; a bare `#2` is a DOM id, not a duplicate marker.
fn strip_duplicate(id: &str) -> Option<&str> {
    strip_number(id, "#", "").filter(|s| !s.is_empty())
}

fn kind_of(id: &str) -> &str {
    let last = id.rfind(" > ").map_or(id, |i| &id[i + 1..]);
    let last = strip_number(last, "(", ")").unwrap_or(last);
    strip_duplicate(last).unwrap_or(last)
}

struct Index<'a> {
    nodes: &'a [SpatialNode],
    /// Last occurrence wins for duplicate ids, matching the JS `Map`.
    by_id: HashMap<&'a str, usize>,
    children: HashMap<&'a str, Vec<usize>>,
    /// Dangling parent ids in first-seen order.
    dangling: Vec<&'a str>,
    digests: Vec<Option<String>>,
}

impl<'a> Index<'a> {
    fn new(snapshot: &'a SpatialSnapshot) -> Self {
        let nodes = &snapshot.nodes[..];
        let by_id: HashMap<&str, usize> =
            nodes.iter().enumerate().map(|(i, n)| (n.id.as_str(), i)).collect();
        let mut children: HashMap<&str, Vec<usize>> = HashMap::new();
        let mut dangling = Vec::new();
        for (i, n) in nodes.iter().enumerate() {
            if by_id[n.id.as_str()] != i {
                continue;
            }
            let key = n.parent_id.as_deref().unwrap_or("");
            let siblings = children.entry(key).or_default();
            if siblings.is_empty() && !key.is_empty() && !by_id.contains_key(key) {
                dangling.push(key);
            }
            siblings.push(i);
        }
        Self { nodes, by_id, children, dangling, digests: vec![None; nodes.len()] }
    }

    fn is_stable(&self, i: usize) -> bool {
        let id = self.nodes[i].id.as_str();
        !is_positional(id)
            && strip_duplicate(id).is_none()
            && !self.by_id.contains_key(format!("{id}#2").as_str())
    }

    /// Text of the whole subtree, which tells apart cards whose own boxes are identical.
    fn digest(&mut self, i: usize, depth: usize) -> String {
        if let Some(known) = &self.digests[i] {
            return known.clone();
        }
        let mut text = self.nodes[i].text_snippet.clone().unwrap_or_default();
        if depth < MAX_DEPTH {
            let children = self.children.get(self.nodes[i].id.as_str()).cloned().unwrap_or_default();
            for child in children {
                if text.chars().count() >= DIGEST_LENGTH {
                    break;
                }
                text.push('|');
                text.push_str(&self.digest(child, depth + 1));
            }
        }
        let text: String = text.chars().take(DIGEST_LENGTH).collect();
        self.digests[i] = Some(text.clone());
        text
    }

    fn signatures(&mut self, nodes: &[usize]) -> Vec<(&'a str, String)> {
        nodes.iter().map(|&i| (kind_of(self.nodes[i].id.as_str()), self.digest(i, 0))).collect()
    }
}

/// Pair two sibling lists: equal elements in order first, then edited ones between them.
fn pair_siblings(before: &[(&str, String)], after: &[(&str, String)]) -> Vec<(usize, usize)> {
    let mut pairs = Vec::new();
    let mut start = 0;
    while start < before.len() && start < after.len() && before[start] == after[start] {
        pairs.push((start, start));
        start += 1;
    }
    let (mut end_b, mut end_a) = (before.len(), after.len());
    while end_b > start && end_a > start && before[end_b - 1] == after[end_a - 1] {
        end_b -= 1;
        end_a -= 1;
        pairs.push((end_b, end_a));
    }

    let link_gap = |pairs: &mut Vec<(usize, usize)>, b: std::ops::Range<usize>, a: std::ops::Range<usize>| {
        if b.len() == a.len() && b.clone().zip(a.clone()).all(|(x, y)| before[x].0 == after[y].0) {
            pairs.extend(b.zip(a));
        }
    };
    let (rows, cols) = (end_b - start, end_a - start);
    if rows * cols > MAX_LCS_CELLS {
        link_gap(&mut pairs, start..end_b, start..end_a);
        return pairs;
    }

    // Longest common subsequence of the part that changed.
    let width = cols + 1;
    let mut best = vec![0u32; (rows + 1) * width];
    for i in (0..rows).rev() {
        for j in (0..cols).rev() {
            best[i * width + j] = if before[start + i] == after[start + j] {
                1 + best[(i + 1) * width + j + 1]
            } else {
                best[(i + 1) * width + j].max(best[i * width + j + 1])
            };
        }
    }
    let (mut i, mut j, mut gap_b, mut gap_a) = (0, 0, 0, 0);
    while i < rows && j < cols {
        if before[start + i] == after[start + j] {
            link_gap(&mut pairs, start + gap_b..start + i, start + gap_a..start + j);
            pairs.push((start + i, start + j));
            i += 1;
            j += 1;
            (gap_b, gap_a) = (i, j);
        } else if best[(i + 1) * width + j] >= best[i * width + j + 1] {
            i += 1;
        } else {
            j += 1;
        }
    }
    link_gap(&mut pairs, start + gap_b..end_b, start + gap_a..end_a);
    pairs
}

/// Copy of `before` whose elements carry the ids of their counterparts in `after`.
pub(crate) fn align_before(before: &SpatialSnapshot, after: &SpatialSnapshot) -> SpatialSnapshot {
    let mut b = Index::new(before);
    let mut a = Index::new(after);
    let mut counterpart: Vec<Option<usize>> = vec![None; b.nodes.len()];
    let mut taken = vec![false; a.nodes.len()];
    let mut scopes: Vec<(&str, &str)> = vec![("", "")];

    for (ai, node) in a.nodes.iter().enumerate() {
        let id = node.id.as_str();
        if let Some(&bi) = b.by_id.get(id)
            && a.by_id[id] == ai
            && a.is_stable(ai)
            && b.is_stable(bi)
        {
            counterpart[bi] = Some(ai);
            taken[ai] = true;
            scopes.push((id, id));
        }
    }
    let shared = b.dangling.iter().filter(|key| !a.by_id.contains_key(*key));
    scopes.extend(shared.map(|&key| (key, key)));

    let mut next = 0;
    while let Some(&(b_key, a_key)) = scopes.get(next) {
        next += 1;
        let list = |index: &Index, key: &str, done: &dyn Fn(usize) -> bool| -> Vec<usize> {
            let all = index.children.get(key).map_or(&[][..], Vec::as_slice);
            all.iter().copied().filter(|&i| !done(i) && !index.is_stable(i)).collect()
        };
        let bs = list(&b, b_key, &|i| counterpart[i].is_some());
        let as_ = list(&a, a_key, &|i| taken[i]);
        if bs.is_empty() || as_.is_empty() {
            continue;
        }
        for (x, y) in pair_siblings(&b.signatures(&bs), &a.signatures(&as_)) {
            let (bi, ai) = (bs[x], as_[y]);
            counterpart[bi] = Some(ai);
            taken[ai] = true;
            scopes.push((b.nodes[bi].id.as_str(), a.nodes[ai].id.as_str()));
        }
    }

    // An element without a counterpart must not be mistaken for the one that now has its old id.
    let rename = |id: &str| match counterpart[b.by_id[id]] {
        Some(ai) => a.nodes[ai].id.clone(),
        None => format!("before:{id}"),
    };
    let nodes = b
        .nodes
        .iter()
        .map(|n| SpatialNode {
            id: rename(&n.id),
            parent_id: n.parent_id.as_deref().map(|p| {
                if b.by_id.contains_key(p) { rename(p) } else { p.to_string() }
            }),
            occluded_by: n.occluded_by.clone().map(|o| {
                let id = if b.by_id.contains_key(o.id.as_str()) { rename(&o.id) } else { o.id };
                Occlusion { id, ..o }
            }),
            ..n.clone()
        })
        .collect();
    SpatialSnapshot { nodes, ..before.clone() }
}
