// Zero-dependency, self-contained in-page DOM probe (< 200 LOC).
// Zero external closure refs — pass directly to page.evaluate(captureDomSnapshot, opts).

export function captureDomSnapshot(options = {}) {
  const opts = options || {};
  const root = opts.rootSelector ? document.querySelector(opts.rootSelector) : document.body;
  const ignoreSelectors = Array.isArray(opts.ignoreSelectors) ? opts.ignoreSelectors : [];
  const scrollX = window.scrollX || 0;
  const scrollY = window.scrollY || 0;
  const vpW = Math.round(opts.viewportWidthPx || window.innerWidth);
  const vpH = Math.round(opts.viewportHeightPx || window.innerHeight);

  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'META', 'LINK', 'HEAD', 'TITLE', 'BR', 'WBR']);
  const ATOMIC = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'P', 'BUTTON', 'A', 'LABEL']);
  const DECOR = new Set(['SPAN', 'STRONG', 'EM', 'B', 'I', 'U', 'SMALL', 'CODE', 'MARK', 'ABBR', 'SUB', 'SUP', 'SVG']);
  const ROLES = {
    h1: 'heading', h2: 'heading', h3: 'heading', h4: 'heading', h5: 'heading', h6: 'heading',
    button: 'button', a: 'link', nav: 'navigation', header: 'banner', footer: 'contentinfo',
    main: 'main', aside: 'complementary', ul: 'list', ol: 'list', li: 'listitem',
    dialog: 'dialog', form: 'form', img: 'img', input: 'textbox', select: 'combobox', textarea: 'textbox',
  };
  const INTERACTIVE = 'button,a[href],input:not([type="hidden"]),select,textarea,[role="button"],[role="link"],[role="menuitem"],[role="tab"]';
  const POPOVER = '[role="menu"],[role="listbox"],[role="dialog"],[role="tooltip"],[data-spatial-popover]';

  const round = (n) => Math.round(n * 100) / 100;
  const matches = (el, sel) => { try { return el.matches(sel); } catch { return false; } };
  const usedIds = new Map();
  const nodes = [];

  const isIgnored = (el) =>
    el.hasAttribute('data-spatial-ignore') ||
    Boolean(el.closest('[data-spatial-ignore]')) ||
    ignoreSelectors.some((sel) => matches(el, sel));

  const makeId = (el, parentPath) => {
    const tid = el.getAttribute('data-testid');
    let base;
    if (tid) base = `[data-testid="${tid.replace(/"/g, '\\"')}"]`;
    else if (el.id) base = `#${el.id}`;
    else {
      const tag = el.tagName.toLowerCase();
      const role = el.getAttribute('role');
      let idx = 1;
      for (let s = el.previousElementSibling; s; s = s.previousElementSibling) if (s.tagName === el.tagName) idx++;
      const seg = role ? `${tag}[role="${role}"]:nth-of-type(${idx})` : `${tag}:nth-of-type(${idx})`;
      base = parentPath ? `${parentPath} > ${seg}` : seg;
    }
    const n = usedIds.get(base) || 0;
    usedIds.set(base, n + 1);
    return n === 0 ? base : `${base}#${n + 1}`;
  };

  const parsePxTracks = (str) =>
    !str || str === 'none'
      ? []
      : str.trim().split(/\s+/).filter((p) => p.endsWith('px')).map(parseFloat).filter((v) => Number.isFinite(v) && v > 0);

  const trackIndex = (pos, start, tracks, gap) => {
    let cur = start;
    for (let i = 0; i < tracks.length; i++) {
      const end = cur + tracks[i];
      if (pos < end + gap * 0.5 || i === tracks.length - 1) return i;
      cur = end + gap;
    }
    return 0;
  };

  const readText = (el, leaf) => {
    let raw = leaf ? (el.innerText || el.textContent || '') : '';
    if (!leaf) for (const ch of el.childNodes) if (ch.nodeType === 3) raw += ch.nodeValue || '';
    return raw.replace(/\s+/g, ' ').trim().slice(0, 80);
  };

  const detectPeerGroup = (el, parentEl, parentId, parentCs) => {
    const explicit = el.getAttribute('data-spatial-peer-group');
    if (explicit) return explicit;
    if (!parentEl || !parentCs) return null;
    const d = parentCs.display || '';
    const isRow = d === 'grid' || d === 'inline-grid' || ((d === 'flex' || d === 'inline-flex') && (parentCs.flexDirection || '').startsWith('row'));
    if (!isRow) return null;
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean)[0] || '' : '';
    const cardLike = el.tagName === 'LI' || el.tagName === 'ARTICLE' || el.getAttribute('role') === 'listitem' || (cls !== '' && el.children.length > 0);
    if (!cardLike) return null;
    let peers = 0;
    for (const ch of parentEl.children) {
      const chCls = typeof ch.className === 'string' ? ch.className.trim().split(/\s+/).filter(Boolean)[0] || '' : '';
      if (ch.tagName === el.tagName && chCls === cls) peers++;
    }
    return peers >= 2 ? `${parentId || 'root'}:${el.tagName.toLowerCase()}${cls ? '.' + cls : ''}` : null;
  };

  const walk = (el, parentId, parentEl, parentCs, parentRect, parentPath) => {
    if (!el || el.nodeType !== 1 || SKIP.has(el.tagName)) return 0;
    const cs = window.getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) return 0;

    const r = el.getBoundingClientRect();
    const isInteractive = matches(el, INTERACTIVE);
    if (r.width < 0.5 && r.height < 0.5 && !isInteractive) return 0;

    const isPopover = matches(el, POPOVER) || matches(el, '[popover]:popover-open');
    const isFloating = cs.position === 'fixed' || cs.position === 'absolute' || isPopover;
    const id = makeId(el, parentPath);
    const tag = el.tagName.toLowerCase();

    let gridRow = null, gridCol = null, gridRowTrackPx = null;
    if (parentCs && (parentCs.display === 'grid' || parentCs.display === 'inline-grid') && parentRect) {
      const rTracks = parsePxTracks(parentCs.gridTemplateRows);
      const cTracks = parsePxTracks(parentCs.gridTemplateColumns);
      const rGap = parseFloat(parentCs.rowGap) || 0;
      const cGap = parseFloat(parentCs.columnGap) || 0;
      if (rTracks.length > 0) {
        const startNum = parseInt(cs.gridRowStart, 10);
        const startIdx = Number.isFinite(startNum) && startNum >= 1
          ? Math.min(startNum - 1, rTracks.length - 1)
          : trackIndex(r.top, parentRect.top + (parseFloat(parentCs.paddingTop) || 0) + (parseFloat(parentCs.borderTopWidth) || 0), rTracks, rGap);
        const endStr = cs.gridRowEnd || '';
        const spanM = /span\s+(\d+)/.exec(endStr);
        const span = spanM ? Math.max(1, parseInt(spanM[1], 10))
          : (/^\d+$/.test(endStr) && Number.isFinite(startNum)) ? Math.max(1, parseInt(endStr, 10) - startNum) : 1;
        const endIdx = Math.min(rTracks.length, startIdx + span);
        let sum = 0;
        for (let t = startIdx; t < endIdx; t++) sum += rTracks[t];
        if (endIdx - startIdx > 1) sum += (endIdx - startIdx - 1) * rGap;
        gridRow = startIdx + 1;
        gridRowTrackPx = round(sum);
      }
      if (cTracks.length > 0) {
        const colNum = parseInt(cs.gridColumnStart, 10);
        gridCol = Number.isFinite(colNum) && colNum >= 1
          ? colNum
          : trackIndex(r.left, parentRect.left + (parseFloat(parentCs.paddingLeft) || 0) + (parseFloat(parentCs.borderLeftWidth) || 0), cTracks, cGap) + 1;
      }
    }

    const node = {
      id, parentId, tag,
      role: el.getAttribute('role') || ROLES[tag] || null,
      label: '',
      rect: { x: round(r.left + scrollX), y: round(r.top + scrollY), w: round(r.width), h: round(r.height) },
      viewportRect: { x: round(r.left), y: round(r.top), w: round(r.width), h: round(r.height) },
      display: cs.display, position: cs.position,
      overflow: cs.overflow, overflowX: cs.overflowX, overflowY: cs.overflowY,
      scrollWidth: el.scrollWidth, clientWidth: el.clientWidth,
      scrollHeight: el.scrollHeight, clientHeight: el.clientHeight,
      isLeaf: true, isInteractive, isPopover, isFloating,
      ignored: isIgnored(el),
      peerGroup: detectPeerGroup(el, parentEl, parentId, parentCs),
      gridRow, gridCol, gridRowTrackPx,
      textSnippet: '',
    };
    nodes.push(node);

    let emitted = 0;
    const isAtomic = tag === 'svg' || (ATOMIC.has(el.tagName) && Array.from(el.children).every(
      (ch) => DECOR.has(ch.tagName) && !ch.hasAttribute('data-testid') && !ch.id && !matches(ch, INTERACTIVE) && !matches(ch, POPOVER),
    ));
    if (!isAtomic) {
      for (const ch of el.children) emitted += walk(ch, id, el, cs, r, id);
    }

    node.isLeaf = emitted === 0;
    node.textSnippet = readText(el, node.isLeaf);
    node.label = (el.getAttribute('aria-label') || node.textSnippet || el.getAttribute('placeholder') || el.getAttribute('alt') || tag).slice(0, 60);
    return 1;
  };

  if (root) {
    if (opts.rootSelector && root !== document.body) {
      walk(root, null, null, null, null, '');
    } else {
      const rootCs = window.getComputedStyle(root);
      const rootRect = root.getBoundingClientRect();
      for (const ch of root.children) walk(ch, null, root, rootCs, rootRect, '');
    }
  }

  return {
    viewportId: opts.viewportId || `vp-${vpW}`,
    viewportWidthPx: vpW,
    viewportHeightPx: vpH,
    url: window.location.href,
    nodes,
  };
}
