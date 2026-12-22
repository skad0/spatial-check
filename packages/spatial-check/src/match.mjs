// Identity matching between two snapshots of the same page.
//
// Ids of elements without a test id or DOM id are positional (`ul > li:nth-of-type(2)`), so adding one
// sibling renames all the following ones. Before comparing, each element of the earlier snapshot is
// given the id its counterpart has in the later one. Ported to crates/spatial-check/src/matching.rs.

const POSITIONAL_RE = /:nth(?:-of-type)?\(\d+\)$/;
const DUPLICATE_RE = /(.)#\d+$/;
const MAX_LCS_CELLS = 250_000;
const DIGEST_LENGTH = 200;

function indexSnapshot(snapshot) {
  const nodes = snapshot.nodes || [];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const children = new Map();
  for (const n of nodes) {
    if (byId.get(n.id) !== n) continue;
    const key = n.parentId || '';
    if (!children.has(key)) children.set(key, []);
    children.get(key).push(n);
  }
  const digests = new Map();
  /** Text of the whole subtree, which tells apart cards whose own boxes are identical. */
  const digest = (n, depth = 0) => {
    if (digests.has(n)) return digests.get(n);
    let text = n.textSnippet || '';
    if (depth < 64) {
      for (const child of children.get(n.id) || []) {
        if (text.length >= DIGEST_LENGTH) break;
        text += `|${digest(child, depth + 1)}`;
      }
    }
    text = text.slice(0, DIGEST_LENGTH);
    digests.set(n, text);
    return text;
  };
  const isStable = (n) => !POSITIONAL_RE.test(n.id) && !DUPLICATE_RE.test(n.id) && !byId.has(`${n.id}#2`);
  return { nodes, byId, children, digest, isStable };
}

/** What kind of element an id describes, without its position: `li:nth-of-type`, `[data-testid="row"]`. */
function kindOf(id) {
  return id.slice(id.lastIndexOf(' > ') + 1).replace(/\(\d+\)$/, '').replace(DUPLICATE_RE, '$1');
}

/** Pair two sibling lists: equal elements in order first, then edited ones between them. */
function pairSiblings(before, after, isSame, isSameKind, link) {
  let start = 0;
  while (start < before.length && start < after.length && isSame(before[start], after[start])) {
    link(before[start], after[start]);
    start++;
  }
  let endB = before.length;
  let endA = after.length;
  while (endB > start && endA > start && isSame(before[endB - 1], after[endA - 1])) {
    link(before[--endB], after[--endA]);
  }

  const rows = endB - start;
  const cols = endA - start;
  const linkGap = (fromB, toB, fromA, toA) => {
    if (toB - fromB !== toA - fromA) return;
    for (let k = 0; k < toB - fromB; k++) if (!isSameKind(before[fromB + k], after[fromA + k])) return;
    for (let k = 0; k < toB - fromB; k++) link(before[fromB + k], after[fromA + k]);
  };
  if (rows * cols > MAX_LCS_CELLS) return linkGap(start, endB, start, endA);

  // Longest common subsequence of the part that changed.
  const width = cols + 1;
  const best = new Uint32Array((rows + 1) * width);
  for (let i = rows - 1; i >= 0; i--) {
    for (let j = cols - 1; j >= 0; j--) {
      best[i * width + j] = isSame(before[start + i], after[start + j])
        ? 1 + best[(i + 1) * width + j + 1]
        : Math.max(best[(i + 1) * width + j], best[i * width + j + 1]);
    }
  }
  let gapB = 0;
  let gapA = 0;
  let i = 0;
  let j = 0;
  while (i < rows && j < cols) {
    if (isSame(before[start + i], after[start + j])) {
      linkGap(start + gapB, start + i, start + gapA, start + j);
      link(before[start + i++], after[start + j++]);
      gapB = i;
      gapA = j;
    } else if (best[(i + 1) * width + j] >= best[i * width + j + 1]) i++;
    else j++;
  }
  linkGap(start + gapB, endB, start + gapA, endA);
}

/** Copy of `before` whose elements carry the ids of their counterparts in `after`. */
export function alignBefore(before, after) {
  const b = indexSnapshot(before);
  const a = indexSnapshot(after);
  const counterpart = new Map();
  const taken = new Set();
  const scopes = [['', '']];
  const link = (bNode, aNode) => {
    counterpart.set(bNode, aNode);
    taken.add(aNode);
    scopes.push([bNode.id, aNode.id]);
  };

  for (const aNode of a.nodes) {
    const bNode = b.byId.get(aNode.id);
    if (bNode && a.byId.get(aNode.id) === aNode && a.isStable(aNode) && b.isStable(bNode)) link(bNode, aNode);
  }
  for (const key of b.children.keys()) {
    if (key && !b.byId.has(key) && !a.byId.has(key)) scopes.push([key, key]);
  }

  const isSameKind = (x, y) => kindOf(x.id) === kindOf(y.id);
  const isSame = (x, y) => isSameKind(x, y) && b.digest(x) === a.digest(y);
  for (let k = 0; k < scopes.length; k++) {
    const [bKey, aKey] = scopes[k];
    const bs = (b.children.get(bKey) || []).filter((n) => !counterpart.has(n) && !b.isStable(n));
    const as = (a.children.get(aKey) || []).filter((n) => !taken.has(n) && !a.isStable(n));
    if (bs.length > 0 && as.length > 0) pairSiblings(bs, as, isSame, isSameKind, link);
  }

  // An element without a counterpart must not be mistaken for the one that now has its old id.
  const rename = (n) => counterpart.get(n)?.id ?? `before:${n.id}`;
  return {
    ...before,
    nodes: b.nodes.map((n) => {
      const parent = n.parentId ? b.byId.get(n.parentId) : null;
      const cover = n.occludedBy && b.byId.get(n.occludedBy.id);
      return {
        ...n,
        id: rename(b.byId.get(n.id)),
        parentId: parent ? rename(parent) : n.parentId,
        ...(cover ? { occludedBy: { ...n.occludedBy, id: rename(cover) } } : {}),
      };
    }),
  };
}
