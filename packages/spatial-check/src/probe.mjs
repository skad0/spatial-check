// Zero-dependency, self-contained in-page DOM probe.
// Zero external closure refs — pass directly to page.evaluate(captureDomSnapshot, opts).

export function captureDomSnapshot(options = {}) {
  const opts = options || {};
  const root = opts.rootSelector ? document.querySelector(opts.rootSelector) : document.body;
  const ignoreSelectors = Array.isArray(opts.ignoreSelectors) ? opts.ignoreSelectors : [];
  const maxTextLength = typeof opts.maxTextLength === 'number' && opts.maxTextLength > 0 ? opts.maxTextLength : 512;
  const forbiddenRaw = Array.isArray(opts.forbiddenText)
    ? opts.forbiddenText
    : opts.forbiddenText
      ? [opts.forbiddenText]
      : [];
  const forbiddenRegexes = [];
  for (const item of forbiddenRaw) {
    if (typeof item === 'string' && item.length > 0) {
      try {
        forbiddenRegexes.push(new RegExp(item));
      } catch {
        forbiddenRegexes.push(item);
      }
    }
  }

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
  const matches = (el, sel) => { try { return typeof el.matches === 'function' && el.matches(sel); } catch { return false; } };
  const within = (el, sel) => { try { return typeof el.closest === 'function' && Boolean(el.closest(sel)); } catch { return false; } };
  const usedIds = new Map();
  const nodes = [];

  const isIgnored = (el) =>
    (typeof el.hasAttribute === 'function' && el.hasAttribute('data-spatial-ignore')) ||
    within(el, '[data-spatial-ignore]') ||
    ignoreSelectors.some((sel) => within(el, sel));

  const makeId = (el, parentPath) => {
    const tid = typeof el.getAttribute === 'function' ? el.getAttribute('data-testid') : null;
    let base;
    if (tid) base = `[data-testid="${tid.replace(/"/g, '\\"')}"]`;
    else if (el.id) base = `#${el.id}`;
    else {
      const tag = el.tagName.toLowerCase();
      const role = typeof el.getAttribute === 'function' ? el.getAttribute('role') : null;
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

  const getAuthoredGridRowTokens = (el, doc) => {
    let raw = el && el.style && el.style.gridTemplateRows ? String(el.style.gridTemplateRows).trim() : '';
    if (!raw && doc && doc.styleSheets) {
      for (const sheet of Array.from(doc.styleSheets)) {
        let rules;
        try {
          rules = sheet.cssRules;
        } catch {
          continue;
        }
        if (!rules) continue;
        for (const rule of Array.from(rules)) {
          if (rule && rule.selectorText && rule.style && rule.style.gridTemplateRows) {
            if (matches(el, rule.selectorText)) {
              raw = String(rule.style.gridTemplateRows).trim();
            }
          }
        }
      }
    }
    if (!raw || raw === 'none') return null;
    return raw.split(/\s+/).filter(Boolean);
  };

  const isFlexibleRowToken = (tok) => {
    if (!tok) return false;
    const t = tok.toLowerCase();
    return t === 'auto' || t === 'min-content' || t === 'max-content' || t.startsWith('minmax(') || t.startsWith('fit-content(');
  };

  const trackIndex = (pos, start, tracks, gap) => {
    let cur = start;
    for (let i = 0; i < tracks.length; i++) {
      const end = cur + tracks[i];
      if (pos < end + gap * 0.5 || i === tracks.length - 1) return i;
      cur = end + gap;
    }
    return 0;
  };

  const boxless = new WeakSet();
  // Text painted by this box itself, including text inside `display: contents` children.
  const directText = (el) => {
    let raw = '';
    for (const ch of el.childNodes || []) {
      if (ch.nodeType === 3) raw += ch.nodeValue || '';
      else if (boxless.has(ch)) raw += ` ${directText(ch)} `;
    }
    return raw;
  };

  const readText = (el, leaf) => {
    let raw = leaf ? (el.innerText || el.textContent || '') : '';
    if (!leaf) raw = directText(el);
    const clean = raw.replace(/\s+/g, ' ').trim();
    if (clean.length <= maxTextLength) return clean;
    // If any forbidden pattern matches past maxTextLength, keep a window containing the match
    for (const rx of forbiddenRegexes) {
      const m = rx instanceof RegExp ? rx.exec(clean) : null;
      const idx = m ? m.index : (typeof rx === 'string' ? clean.indexOf(rx) : -1);
      if (idx >= maxTextLength) {
        const start = Math.max(0, idx - 20);
        const matchLen = m ? m[0].length : String(rx).length;
        const end = Math.min(clean.length, idx + matchLen + 20);
        return `${clean.slice(0, Math.max(0, maxTextLength - (end - start) - 5))} ... ${clean.slice(start, end)}`;
      }
    }
    return clean.slice(0, maxTextLength);
  };

  const detectPeerGroup = (el, parentEl, parentId, parentCs) => {
    const explicit = typeof el.getAttribute === 'function' ? el.getAttribute('data-spatial-peer-group') : null;
    if (explicit) return explicit;
    if (!parentEl || !parentCs) return null;
    const d = parentCs.display || '';
    const isRow = d === 'grid' || d === 'inline-grid' || ((d === 'flex' || d === 'inline-flex') && (parentCs.flexDirection || '').startsWith('row'));
    if (!isRow) return null;
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean)[0] || '' : '';
    const cardLike = el.tagName === 'LI' || el.tagName === 'ARTICLE' || (typeof el.getAttribute === 'function' && el.getAttribute('role') === 'listitem') || (cls !== '' && el.children && el.children.length > 0);
    if (!cardLike) return null;
    let peers = 0;
    for (const ch of parentEl.children || []) {
      const chCls = typeof ch.className === 'string' ? ch.className.trim().split(/\s+/).filter(Boolean)[0] || '' : '';
      if (ch.tagName === el.tagName && chCls === cls) peers++;
    }
    return peers >= 2 ? `${parentId || 'root'}:${el.tagName.toLowerCase()}${cls ? '.' + cls : ''}` : null;
  };

  const authoredRowCache = new WeakMap();

  const walk = (el, parentId, parentEl, parentCs, parentRect, parentPath, offsetX, offsetY, ownerWin) => {
    if (!el || el.nodeType !== 1 || SKIP.has(el.tagName)) return 0;
    const win = ownerWin || window;
    const cs = win.getComputedStyle(el);
    if (cs.display === 'none' || parseFloat(cs.opacity) === 0) return 0;
    if (cs.display === 'contents') {
      // No box of its own: its children are laid out by, and belong to, the enclosing box.
      boxless.add(el);
      const path = makeId(el, parentPath);
      const kids = [...Array.from(el.children || []), ...Array.from((el.shadowRoot && el.shadowRoot.children) || [])];
      return kids.reduce((n, ch) => n + walk(ch, parentId, parentEl, parentCs, parentRect, path, offsetX, offsetY, win), 0);
    }

    const r = el.getBoundingClientRect();
    const isInteractive = matches(el, INTERACTIVE);
    const isEmptyBox = r.width < 0.5 && r.height < 0.5 && !isInteractive;
    if (isEmptyBox && cs.overflowX !== 'visible' && cs.overflowY !== 'visible') return 0;
    // An invisible or empty box can still hold visible descendants, so it is kept as an ignored
    // ancestor when it does and dropped when it does not.
    const isStructural = isEmptyBox || cs.visibility === 'hidden' || cs.visibility === 'collapse';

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
        gridRow = startIdx + 1;

        let authoredTokens = authoredRowCache.get(parentEl);
        if (authoredTokens === undefined) {
          authoredTokens = getAuthoredGridRowTokens(parentEl, win.document);
          authoredRowCache.set(parentEl, authoredTokens);
        }
        let hasFlexible = false;
        if (Array.isArray(authoredTokens)) {
          for (let t = startIdx; t < endIdx; t++) {
            if (isFlexibleRowToken(authoredTokens[t])) {
              hasFlexible = true;
              break;
            }
          }
        }
        if (!hasFlexible) {
          let sum = 0;
          for (let t = startIdx; t < endIdx; t++) sum += rTracks[t];
          if (endIdx - startIdx > 1) sum += (endIdx - startIdx - 1) * rGap;
          gridRowTrackPx = round(sum);
        }
      }
      if (cTracks.length > 0) {
        const colNum = parseInt(cs.gridColumnStart, 10);
        gridCol = Number.isFinite(colNum) && colNum >= 1
          ? colNum
          : trackIndex(r.left, parentRect.left + (parseFloat(parentCs.paddingLeft) || 0) + (parseFloat(parentCs.borderLeftWidth) || 0), cTracks, cGap) + 1;
      }
    }

    const vpLeft = round(r.left + offsetX);
    const vpTop = round(r.top + offsetY);

    const node = {
      id, parentId, tag,
      role: (typeof el.getAttribute === 'function' ? el.getAttribute('role') : null) || ROLES[tag] || null,
      label: '',
      rect: { x: round(vpLeft + scrollX), y: round(vpTop + scrollY), w: round(r.width), h: round(r.height) },
      viewportRect: { x: vpLeft, y: vpTop, w: round(r.width), h: round(r.height) },
      display: cs.display, position: cs.position,
      overflow: cs.overflow, overflowX: cs.overflowX, overflowY: cs.overflowY,
      scrollWidth: el.scrollWidth, clientWidth: el.clientWidth,
      scrollHeight: el.scrollHeight, clientHeight: el.clientHeight,
      isLeaf: true, isInteractive, isPopover, isFloating,
      ignored: isStructural || isIgnored(el),
      peerGroup: detectPeerGroup(el, parentEl, parentId, parentCs),
      gridRow, gridCol, gridRowTrackPx,
      textSnippet: '',
    };
    nodes.push(node);

    let emitted = 0;
    const elChildren = el.children ? Array.from(el.children) : [];
    const hasShadow = Boolean(el.shadowRoot && el.shadowRoot.children && el.shadowRoot.children.length > 0);
    const isAtomic = !hasShadow && tag !== 'iframe' && (tag === 'svg' || (ATOMIC.has(el.tagName) && elChildren.every(
      (ch) => DECOR.has(ch.tagName) && !(typeof ch.hasAttribute === 'function' && ch.hasAttribute('data-testid')) && !ch.id && !matches(ch, INTERACTIVE) && !matches(ch, POPOVER),
    )));

    if (!isAtomic) {
      for (const ch of elChildren) {
        emitted += walk(ch, id, el, cs, r, id, offsetX, offsetY, win);
      }
      if (hasShadow) {
        const shadowPath = `${id}::shadow`;
        for (const ch of Array.from(el.shadowRoot.children)) {
          emitted += walk(ch, id, el, cs, r, shadowPath, offsetX, offsetY, win);
        }
      }
      if (tag === 'iframe') {
        try {
          const iDoc = el.contentDocument;
          const iWin = el.contentWindow;
          if (iDoc && iDoc.body && iWin) {
            const iOffsetX = offsetX + r.left + (parseFloat(cs.borderLeftWidth) || 0) + (parseFloat(cs.paddingLeft) || 0);
            const iOffsetY = offsetY + r.top + (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.paddingTop) || 0);
            const iBodyCs = iWin.getComputedStyle(iDoc.body);
            const iBodyRect = iDoc.body.getBoundingClientRect();
            const iframePath = `${id}::iframe`;
            for (const ch of Array.from(iDoc.body.children || [])) {
              emitted += walk(ch, id, iDoc.body, iBodyCs, iBodyRect, iframePath, iOffsetX, iOffsetY, iWin);
            }
          }
        } catch {
          // Cross-origin iframe — safely skip without breaking traversal.
        }
      }
    }

    if (isStructural && emitted === 0) {
      nodes.pop();
      return 0;
    }

    node.isLeaf = emitted === 0;
    node.textSnippet = isStructural ? '' : readText(el, node.isLeaf);
    node.label = (
      (typeof el.getAttribute === 'function' && el.getAttribute('aria-label')) ||
      node.textSnippet ||
      (typeof el.getAttribute === 'function' && el.getAttribute('placeholder')) ||
      (typeof el.getAttribute === 'function' && el.getAttribute('alt')) ||
      tag
    ).slice(0, 60);
    return 1;
  };

  if (root) {
    if (opts.rootSelector && root !== document.body) {
      walk(root, null, null, null, null, '', 0, 0, window);
    } else {
      const rootCs = window.getComputedStyle(root);
      const rootRect = root.getBoundingClientRect();
      for (const ch of Array.from(root.children || [])) {
        walk(ch, null, root, rootCs, rootRect, '', 0, 0, window);
      }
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
