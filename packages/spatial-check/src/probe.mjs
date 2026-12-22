// Zero-dependency, self-contained in-page DOM probe.
// Zero external closure refs — pass directly to page.evaluate(captureDomSnapshot, opts).

export function captureDomSnapshot(options = {}) {
  const opts = options || {};
  const root = opts.rootSelector ? document.querySelector(opts.rootSelector) : document.body;
  const ignoreSelectors = Array.isArray(opts.ignoreSelectors) ? opts.ignoreSelectors : [];
  const maxTextLength = typeof opts.maxTextLength === 'number' && opts.maxTextLength > 0 ? opts.maxTextLength : 512;
  const idAttributes = Array.isArray(opts.idAttributes) && opts.idAttributes.length > 0 ? opts.idAttributes : ['data-testid', 'id'];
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
  const POPOVER = '[role="menu"],[role="listbox"],[role="dialog"],[role="alertdialog"],dialog[open],[role="tooltip"],[data-spatial-popover]';

  const round = (n) => Math.round(n * 100) / 100;
  const matches = (el, sel) => { try { return typeof el.matches === 'function' && el.matches(sel); } catch { return false; } };
  const within = (el, sel) => { try { return typeof el.closest === 'function' && Boolean(el.closest(sel)); } catch { return false; } };
  const usedIds = new Map();
  const nodes = [];

  const isIgnored = (el) =>
    (typeof el.hasAttribute === 'function' && el.hasAttribute('data-spatial-ignore')) ||
    within(el, '[data-spatial-ignore]') ||
    ignoreSelectors.some((sel) => within(el, sel));

  const nthCache = new WeakMap();
  const nthOfType = (el) => {
    const parent = el.parentNode;
    if (!parent || !parent.children) return 1;
    let order = nthCache.get(parent);
    if (!order) {
      order = new Map();
      const counts = {};
      for (const ch of Array.from(parent.children)) order.set(ch, (counts[ch.tagName] = (counts[ch.tagName] || 0) + 1));
      nthCache.set(parent, order);
    }
    return order.get(el) || 1;
  };

  /** The first of `idAttributes` the element has, as a selector. */
  const ownName = (el) => {
    for (const attr of idAttributes) {
      const value = attr === 'id' ? el.id : typeof el.getAttribute === 'function' && el.getAttribute(attr);
      if (value) return attr === 'id' ? `#${value}` : `[${attr}="${value.replace(/"/g, '\\"')}"]`;
    }
    return null;
  };
  const containsNamed = (el) => el.tagName.toLowerCase() !== 'svg' && Array.from(el.children || []).some((ch) => ownName(ch) || containsNamed(ch));

  const makeId = (el, parentPath) => {
    let base = ownName(el);
    if (!base) {
      const tag = el.tagName.toLowerCase();
      const role = typeof el.getAttribute === 'function' ? el.getAttribute('role') : null;
      const idx = nthOfType(el);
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

  /** `[a] 48px repeat(2, auto)` -> `['48px', 'auto', 'auto']`, or null when the count is not static. */
  const splitTracks = (raw) => {
    const tokens = [];
    const re = /\[[^\]]*\]|repeat\(\s*([^,]+),((?:[^()]|\([^()]*\))*)\)|[^\s([]+(?:\((?:[^()]|\([^()]*\))*\))?/g;
    for (const [token, count, body] of String(raw || '').matchAll(re)) {
      if (token.startsWith('[')) continue;
      if (count === undefined) tokens.push(token);
      else if (!/^\d+$/.test(count.trim())) return null;
      else for (let i = 0; i < Number(count); i++) tokens.push(...(splitTracks(body) || []));
    }
    return tokens;
  };

  /**
   * Row sizes as authored. `getComputedStyle` reports used sizes, where an `auto` row that grew to
   * fit looks the same as a fixed one, so only the computed value can tell them apart.
   */
  const authoredRows = (el, doc) => {
    if (typeof el.computedStyleMap === 'function') {
      const style = el.computedStyleMap();
      const template = String(style.get('grid-template-rows') || '');
      const implicit = splitTracks(style.get('grid-auto-rows'));
      return { explicit: template === 'none' ? [] : splitTracks(template), implicit: implicit?.length === 1 ? implicit[0] : 'auto' };
    }
    // Firefox: last matching top-level rule. Unknown sizes count as flexible.
    let raw = (el.style && el.style.gridTemplateRows) || '';
    if (!raw && doc && doc.styleSheets) {
      for (const sheet of Array.from(doc.styleSheets)) {
        let rules = null;
        try { rules = sheet.cssRules; } catch { /* cross-origin stylesheet */ }
        for (const rule of Array.from(rules || [])) {
          if (rule?.selectorText && rule.style?.gridTemplateRows && matches(el, rule.selectorText)) raw = rule.style.gridTemplateRows;
        }
      }
    }
    return { explicit: splitTracks(raw), implicit: 'auto' };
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

  const SOLID = 'button,input,select,textarea,img,video,canvas,svg,iframe,progress,meter,[role="button"]';

  const intersect = (a, b) => {
    const left = Math.max(a.left, b.left);
    const top = Math.max(a.top, b.top);
    const right = Math.min(a.right, b.right);
    const bottom = Math.min(a.bottom, b.bottom);
    return right > left && bottom > top ? { left, top, right, bottom } : null;
  };

  /** Text passed to a web component is painted, and may be clipped, inside its shadow tree. */
  const slotClip = (text, host, win, clip) => {
    const chain = [];
    for (let p = text.assignedSlot; p && p !== host; p = p.parentElement) chain.unshift(p);
    return chain.reduce((area, p) => {
      const cs = win.getComputedStyle(p);
      const box = p.getBoundingClientRect();
      if (cs.display === 'contents') return area;
      return isVisuallyHidden(cs, box) ? NOTHING : clipFor(cs, box, area);
    }, clip);
  };

  /**
   * Visible bounds of an element's text. With `deep`, includes text in descendants that were not
   * captured as nodes of their own, but not what is hidden, out of flow, or clipped there. With
   * `perLine`, one box per line instead of one per text node.
   */
  const textRects = (el, win, deep, clip, perLine = false) => {
    const rects = [];
    for (const ch of el.childNodes || []) {
      if (ch.nodeType === 3 && ch.nodeValue.trim()) {
        const range = ch.ownerDocument.createRange();
        range.selectNodeContents(ch);
        const area = slotClip(ch, el, win, clip);
        for (const b of perLine ? range.getClientRects() : [range.getBoundingClientRect()]) {
          const visible = b.width > 0 && b.height > 0 ? intersect(b, area || UNBOUNDED) : null;
          if (visible) rects.push(visible);
        }
      } else if (ch.nodeType === 1 && (deep || boxless.has(ch)) && !SKIP.has(ch.tagName)) {
        const cs = win.getComputedStyle(ch);
        const isOutOfFlow = cs.position === 'absolute' || cs.position === 'fixed';
        if (isOutOfFlow || cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) continue;
        const box = ch.getBoundingClientRect();
        if (cs.display !== 'contents' && isVisuallyHidden(cs, box)) continue;
        rects.push(...textRects(ch, win, deep, cs.display === 'contents' ? clip : clipFor(cs, box, clip), perLine));
      }
    }
    return rects;
  };

  /**
   * Where an element paints content: its box for controls and media, its text otherwise. Text can
   * reach outside the box. `clip` is the visible area left by clipping ancestors.
   */
  const inkBounds = (el, r, win, leaf, clip) => {
    if (typeof document.createRange !== 'function') return null;
    if (matches(el, SOLID)) return r.width > 0 && r.height > 0 ? intersect(r, clip || UNBOUNDED) : null;
    const rects = textRects(el, win, leaf, clip);
    if (rects.length === 0) return null;
    return {
      left: Math.min(...rects.map((b) => b.left)),
      top: Math.min(...rects.map((b) => b.top)),
      right: Math.max(...rects.map((b) => b.right)),
      bottom: Math.max(...rects.map((b) => b.bottom)),
    };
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

  const firstClass = (el) => (typeof el.className === 'string' ? el.className.trim().split(/\s+/)[0] || '' : '');
  const peerCache = new WeakMap();

  /**
   * In-flow children of a row or grid that share a tag, class and width, mapped to a group suffix.
   * Items of different widths are different things (a thumbnail and its text), not peers.
   */
  const peersOf = (parentEl, win) => {
    let peers = peerCache.get(parentEl);
    if (peers) return peers;
    peers = new Map();
    peerCache.set(parentEl, peers);
    const kinds = new Map();
    for (const ch of Array.from(parentEl.children || [])) {
      const { position } = win.getComputedStyle(ch);
      if (position === 'absolute' || position === 'fixed') continue;
      const kind = `${ch.tagName.toLowerCase()}${firstClass(ch) ? `.${firstClass(ch)}` : ''}`;
      if (!kinds.has(kind)) kinds.set(kind, []);
      kinds.get(kind).push({ el: ch, width: ch.getBoundingClientRect().width });
    }
    for (const [kind, items] of kinds) {
      items.sort((a, b) => a.width - b.width);
      let start = 0;
      for (let i = 1; i <= items.length; i++) {
        if (i < items.length && items[i].width <= items[i - 1].width * 1.02 + 1) continue;
        if (i - start >= 2) {
          const suffix = start > 0 || i < items.length ? `${kind}~${round(items[start].width)}` : kind;
          for (const item of items.slice(start, i)) peers.set(item.el, suffix);
        }
        start = i;
      }
    }
    return peers;
  };

  const detectPeerGroup = (el, parentEl, parentId, parentCs, win) => {
    const explicit = typeof el.getAttribute === 'function' ? el.getAttribute('data-spatial-peer-group') : null;
    if (explicit) return explicit;
    if (!parentEl || !parentCs) return null;
    const d = parentCs.display || '';
    const isRow = d === 'grid' || d === 'inline-grid' || ((d === 'flex' || d === 'inline-flex') && (parentCs.flexDirection || '').startsWith('row'));
    if (!isRow) return null;
    const cardLike = el.tagName === 'LI' || el.tagName === 'ARTICLE' || (typeof el.getAttribute === 'function' && el.getAttribute('role') === 'listitem') || (firstClass(el) !== '' && el.children && el.children.length > 0);
    const suffix = cardLike ? peersOf(parentEl, win).get(el) : null;
    return suffix ? `${parentId || 'root'}:${suffix}` : null;
  };

  /** Content hidden from sight but kept for assistive technology, e.g. Tailwind's `sr-only`. */
  const isVisuallyHidden = (cs, r) =>
    (r.width <= 2 && r.height <= 2 && cs.overflowX !== 'visible' && cs.overflowY !== 'visible') ||
    /^inset\((?:50|100)%/.test(cs.clipPath || '') ||
    /^rect\((?:0px|1px)(?:,? (?:0px|1px)){3}\)$/.test(cs.clip || '');

  const isRtl = window.getComputedStyle(document.documentElement || document.body).direction === 'rtl';
  /** Entirely outside every area the user can scroll to: skip links, closed off-canvas drawers. */
  const isUnreachable = (isAnchored, box) => {
    const right = box.x + box.w;
    if (isAnchored) return right - scrollX <= 0 || box.x - scrollX >= vpW || box.y + box.h - scrollY <= 0 || box.y - scrollY >= vpH;
    return (isRtl ? box.x >= vpW : right <= 0) || box.y + box.h <= 0;
  };

  const UNBOUNDED = { left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity };
  const NOTHING = { left: 0, top: 0, right: 0, bottom: 0 };
  /** Bounds of `clip-path`: exact for `inset()`, the element's box for other shapes. */
  const clipPathBounds = (cs, r) => {
    if (!cs.clipPath || cs.clipPath === 'none') return null;
    const [, args] = /^inset\(([^)]*)\)$/.exec(cs.clipPath) || [];
    const sides = args ? args.split(' round ')[0].trim().split(/\s+/) : ['0px'];
    if (!sides.every((v) => /^-?[\d.]+(?:px|%)$/.test(v))) return r;
    const [top, right = top, bottom = top, left = right] = sides;
    const px = (v, size) => (v.endsWith('%') ? (parseFloat(v) / 100) * size : parseFloat(v));
    return {
      left: r.left + px(left, r.width),
      top: r.top + px(top, r.height),
      right: r.right - px(right, r.width),
      bottom: r.bottom - px(bottom, r.height),
    };
  };

  /** Area in which an element's contents are visible, given the area it is itself visible in. */
  const clipFor = (cs, r, outer) => {
    // Out-of-flow boxes usually escape the ancestors that would clip them.
    const area = cs.position === 'fixed' || cs.position === 'absolute' ? null : outer;
    const clipsX = cs.overflowX && cs.overflowX !== 'visible';
    const clipsY = cs.overflowY && cs.overflowY !== 'visible';
    const shape = clipPathBounds(cs, r);
    if (!clipsX && !clipsY && !shape) return area;
    const own = {
      ...UNBOUNDED,
      ...(clipsX ? { left: r.left, right: r.right } : {}),
      ...(clipsY ? { top: r.top, bottom: r.bottom } : {}),
    };
    return intersect(intersect(own, area || UNBOUNDED) || NOTHING, shape || UNBOUNDED) || NOTHING;
  };

  /**
   * The box around the whole page that cuts off what is too wide, as in `body > #root > .page`. Such a
   * box hides sideways scrolling rather than containing something, so its contents still have to fit.
   */
  const findPageWrapper = () => {
    const flowOf = (el) => Array.from(el.children || []).flatMap((ch) => {
      if (SKIP.has(ch.tagName)) return [];
      const cs = window.getComputedStyle(ch);
      if (cs.display === 'contents') return flowOf(ch);
      if (cs.display === 'none' || cs.position === 'absolute' || cs.position === 'fixed') return [];
      const r = ch.getBoundingClientRect();
      return r.width > 0 && r.height > 0 ? [{ el: ch, cs, r }] : [];
    });
    // Narrower than the viewport when a scrollbar takes up space.
    const pageWidth = document.documentElement?.clientWidth || vpW;
    for (let flow = flowOf(document.body); flow.length === 1; flow = flowOf(flow[0].el)) {
      const [{ el, cs, r }] = flow;
      if (r.left > vpW - pageWidth + 1 || r.width < pageWidth - 2) return null;
      if (cs.overflowX === 'hidden' || cs.overflowX === 'clip') return el;
      if (cs.overflowX !== 'visible') return null;
    }
    return null;
  };
  const pageWrapper = root === document.body && root ? findPageWrapper() : null;

  /** The page wrapper still cuts off what is below or above it. */
  const openSideways = (clip) => clip && { ...clip, left: -Infinity, right: Infinity };

  /** Placed or moved by a transform, like the track of a slider. */
  const isTransformed = (cs) =>
    [cs.transform, cs.translate].some((v) => v && v !== 'none') || /\btransform\b/.test(cs.willChange || '');

  const clipIntentOf = (cs) => {
    if (cs.clipPath && cs.clipPath !== 'none') return 'both';
    const clamps = Boolean(cs.webkitLineClamp) && cs.webkitLineClamp !== 'none';
    if (cs.textOverflow === 'ellipsis') return clamps ? 'both' : 'x';
    return clamps ? 'y' : null;
  };

  const SECTION = 'section,header,footer,nav,main,aside,[role="region"],[role="banner"],[role="contentinfo"],[role="navigation"],[role="main"],[role="complementary"],[role="search"]';
  /**
   * A section that takes part in the layout but has no height, because its content is missing. Not one
   * that hides its content on purpose, waits for messages or data, or shows it out of flow.
   */
  const isCollapsedSection = (el, node, win, contents) =>
    node.rect.h < 1 && !node.ignored && !node.isFloating && matches(el, SECTION) && !el.shadowRoot && !directText(el).trim() &&
    !matches(el, '[aria-live],[aria-busy="true"]') &&
    // A heading for screen readers alone is not content; a skip link is.
    !contents.some((n) => n.isInteractive || (n.rect.w > 2 && n.rect.h > 2)) &&
    !Array.from(el.querySelectorAll('*')).some((ch) => {
      if (SKIP.has(ch.tagName)) return false;
      const cs = win.getComputedStyle(ch);
      return cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0 || matches(ch, '[aria-hidden="true"],[aria-live],[aria-busy="true"]');
    });

  const UNSPACED_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\p{Script=Tibetan}]/u;
  const MAX_WORD_LENGTH = 30;
  /** An ordinary word or a hyphenated one. URLs, identifiers and hashes are expected to be split. */
  const isWord = (text) =>
    /^\p{L}[\p{L}\p{M}\u00AD\u200B'’‐-]*$/u.test(text) && !/\p{Ll}\p{Lu}/u.test(text) && !UNSPACED_SCRIPT.test(text);
  const breaksInsideWords = (cs) =>
    ((cs.overflowWrap || 'normal') !== 'normal' || /^break-/.test(cs.wordBreak || '') || cs.lineBreak === 'anywhere') &&
    cs.hyphens !== 'auto' && !/^(?:vertical|sideways)/.test(cs.writingMode || '');

  /** The first word that is split over several lines where neither a hyphen nor a space allows it. */
  const findBrokenWord = (el, cs, win, deep, clip) => {
    for (const ch of el.childNodes || []) {
      if (ch.nodeType === 1 && (deep || boxless.has(ch)) && !SKIP.has(ch.tagName) && !/^(?:CODE|PRE|KBD|SAMP|SVG)$/i.test(ch.tagName)) {
        const inner = win.getComputedStyle(ch);
        if (inner.display === 'none' || inner.visibility === 'hidden' || inner.position === 'absolute' || inner.position === 'fixed') continue;
        const box = ch.getBoundingClientRect();
        if (inner.display !== 'contents' && isVisuallyHidden(inner, box)) continue;
        const found = findBrokenWord(ch, inner, win, deep, inner.display === 'contents' ? clip : clipFor(inner, box, clip));
        if (found) return found;
      }
      if (ch.nodeType !== 3 || !breaksInsideWords(cs)) continue;
      const range = ch.ownerDocument.createRange();
      const visibleArea = slotClip(ch, el, win, clip) || UNBOUNDED;
      const linesOf = (from, to) => {
        range.setStart(ch, from);
        range.setEnd(ch, to);
        let line = null;
        let lines = 0;
        for (const r of range.getClientRects()) {
          if (r.width === 0 || !intersect(r, visibleArea)) continue;
          // Boxes of tightly set lines overlap, and a drop cap is taller than its line.
          if (line && Math.min(r.top - line.top, r.bottom - line.bottom) < r.height / 2) continue;
          line = r;
          lines++;
        }
        return lines;
      };
      if (linesOf(0, ch.nodeValue.length) < 2) continue;
      for (const { 0: chunk, index } of ch.nodeValue.matchAll(/[^\s]+/g)) {
        const [, before, word] = /^([^\p{L}\p{N}]*)(.*?)[^\p{L}\p{N}]*$/u.exec(chunk) || [];
        if (!word || !isWord(word)) continue;
        // A break after a hyphen, or at a soft one, is where the author allows it.
        for (const { 0: part, index: at } of word.matchAll(/[^\u00AD\u200B‐-]+/g)) {
          const start = index + before.length + at;
          // Chromium counts the hyphen drawn at a soft hyphen as part of the letter after it.
          const from = word[at - 1] === '\u00AD' ? start + 1 : start;
          const lines = part.length > 1 && part.length <= MAX_WORD_LENGTH ? linesOf(from, start + part.length) : 1;
          if (lines > 1) return { word: part, lines };
        }
      }
    }
    return null;
  };

  const isSeeThrough = (color) => {
    const alpha = /^rgba\(.*,\s*([\d.]+)\)$/.exec(color)?.[1] ?? /\/\s*([\d.]+)\)/.exec(color)?.[1];
    return !color || color === 'transparent' || (alpha !== undefined && parseFloat(alpha) < 0.9);
  };
  /** Everything in it is blended with what is behind it. */
  const isFaded = (cs) => parseFloat(cs.opacity) < 0.9 || Boolean(cs.mixBlendMode && cs.mixBlendMode !== 'normal');
  /** True when the box itself hides what is behind it. Shapes and scrims let text show through. */
  const isOpaque = (el, cs) => {
    if (cs.maskImage && cs.maskImage !== 'none') return false;
    if (el.tagName === 'IMG') return el.complete && el.naturalWidth > 0;
    if (el.tagName === 'VIDEO' || el.tagName === 'IFRAME') return true;
    if (cs.backgroundClip === 'text') return false;
    if (!isSeeThrough(cs.backgroundColor)) return true;
    const image = cs.backgroundImage;
    if (!image || image === 'none') return false;
    // An icon leaves most of its box empty.
    const isFilled = /cover|100%/.test(cs.backgroundSize || '') || /^repeat(?:$|,| repeat)/.test(cs.backgroundRepeat || '');
    if (/url\(/.test(image)) return isFilled;
    return !/rgba\(|transparent|\/\s*0?\.\d|\/\s*0\)/.test(image);
  };

  // Text and opaque boxes of the page's own document, for `findHiddenText`.
  const texts = [];
  const covers = [];
  const MIN_SAMPLE_PX = 4;
  const MAX_SAMPLES = 16; // per stretch of a line

  /**
   * Sets `occludedBy` on text that is painted behind another element. Boxes alone cannot tell which of
   * two is in front, so the browser is asked what it hits along each line that an opaque box crosses.
   */
  const findHiddenText = () => {
    if (texts.length === 0 || covers.length === 0 || typeof document.elementsFromPoint !== 'function') return;
    covers.sort((a, b) => a.rect.top - b.rect.top);
    // A faded cover hides only text that is faded along with it.
    const canHide = (cover, text) => cover.layer === text.layer && (!cover.faded || cover.faded === text.faded);
    // Stretches of text that an opaque box may hide, one line at a time.
    const stretches = [];
    for (const text of texts) {
      for (const line of text.lines) {
        const y = (line.top + line.bottom) / 2;
        const crossed = [];
        for (const cover of covers) {
          if (cover.rect.top >= y) break;
          if (!canHide(cover, text) || cover.rect.bottom <= y || cover.el === text.el) continue;
          if (cover.el.contains(text.el) || text.el.contains(cover.el)) continue;
          const left = Math.max(line.left, cover.rect.left);
          const right = Math.min(line.right, cover.rect.right);
          if (right > left) crossed.push({ text, y, left, right });
        }
        crossed.sort((a, b) => a.left - b.left);
        let last = null;
        for (const part of crossed) {
          if (last && part.left <= last.right) last.right = Math.max(last.right, part.right);
          else stretches.push((last = part));
        }
      }
    }
    if (stretches.length === 0) return;

    const coverOf = new Map(covers.map((c) => [c.el, c]));
    const coverAt = (text, x, y) => {
      const isOwn = (el) => el.contains(text.el) || text.el.contains(el);
      const coverFrom = (el) => {
        const cover = coverOf.get(el);
        return cover && canHide(cover, text) ? cover : null;
      };
      const top = document.elementFromPoint(x, y);
      if (!top || isOwn(top)) return null;
      if (coverFrom(top)) return coverFrom(top);
      // Something else is on top. Look for a cover between it and the text.
      let found = null;
      for (const hit of document.elementsFromPoint(x, y)) {
        if (isOwn(hit)) return found; // reached the text, or a box around it
        found = found || coverFrom(hit);
      }
      return null; // never reached the text: it is inert
    };
    const record = ({ text, left, right }, y) => {
      const measure = (count) => {
        const width = (right - left) / count;
        return Array.from({ length: count }, (_, i) => ({ width, cover: coverAt(text, left + (i + 0.5) * width, y) }));
      };
      // Hit testing is slow on large pages, so look closer only where a few points disagree.
      const finest = Math.max(1, Math.min(MAX_SAMPLES, Math.floor((right - left) / MIN_SAMPLE_PX)));
      let found = measure(Math.min(3, finest));
      if (finest > 3 && found.some((f) => f.cover !== found[0].cover)) found = measure(finest);
      for (const { cover, width } of found) if (cover) text.hidden.set(cover, (text.hidden.get(cover) || 0) + width);
    };

    // Hit testing skips `pointer-events: none` and sees only the viewport. A temporary style sheet
    // lifts both limits: it shifts the page instead of scrolling it, because menus close on scroll.
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('*, *::before, *::after { pointer-events: auto !important } html { transition: none !important }');
    const shift = sheet.cssRules[1].style;
    const sheets = [...document.adoptedStyleSheets]; // a copy: the property is a live list
    const page = document.scrollingElement || document.documentElement;
    // With `html { overflow: hidden }`, body scrolls by itself and cuts off what a shift would reveal.
    const rootOverflow = window.getComputedStyle(document.documentElement).overflowY;
    const bodyScrolls = rootOverflow !== 'visible' && /auto|scroll/.test(window.getComputedStyle(document.body).overflowY);
    const scroller = bodyScrolls ? document.body : page;
    const startTop = scroller.scrollTop;
    const lastTop = scroller.scrollHeight - scroller.clientHeight;
    const moveTo = (top) => {
      if (bodyScrolls) scroller.scrollTo({ left: scroller.scrollLeft, top, behavior: 'instant' });
      else shift.setProperty('translate', `0 ${startTop - top}px`, 'important');
    };
    try {
      document.adoptedStyleSheets = [...sheets, sheet];
      const inView = (y) => y >= 0 && y < window.innerHeight;
      const outside = [];
      for (const s of stretches) {
        if (inView(s.y)) record(s, s.y);
        else if (!s.text.anchored) outside.push({ ...s, pageY: s.y + startTop });
      }
      outside.sort((a, b) => a.pageY - b.pageY);
      for (let i = 0; i < outside.length; ) {
        // Not further than the page scrolls, or the browser would adjust the scroll position.
        const top = Math.max(0, Math.min(lastTop, outside[i].pageY - window.innerHeight / 4));
        moveTo(top);
        const first = i;
        for (; i < outside.length && inView(outside[i].pageY - top); i++) record(outside[i], outside[i].pageY - top);
        if (i === first) i++; // the page does not reach that far
      }
    } finally {
      document.adoptedStyleSheets = sheets;
      if (bodyScrolls && scroller.scrollTop !== startTop) moveTo(startTop);
    }

    for (const { node, lines, hidden } of texts) {
      if (hidden.size === 0) continue;
      const [cover, coveredPx] = [...hidden].sort((a, b) => b[1] - a[1])[0];
      const textPx = round(lines.reduce((sum, l) => sum + l.right - l.left, 0));
      node.occludedBy = { id: cover.node.id, coveredPx: Math.min(textPx, round(coveredPx)), textPx };
    }
  };

  const authoredRowCache = new WeakMap();

  const walk = (el, parentId, parentEl, parentCs, parentRect, parentPath, offsetX, offsetY, ownerWin, context = {}) => {
    if (!el || el.nodeType !== 1 || SKIP.has(el.tagName)) return 0;
    const win = ownerWin || window;
    const cs = win.getComputedStyle(el);
    if (cs.display === 'none' || parseFloat(cs.opacity) === 0) return 0;
    if (cs.display === 'contents') {
      // No box of its own: its children are laid out by, and belong to, the enclosing box.
      boxless.add(el);
      const path = makeId(el, parentPath);
      const kids = [...Array.from(el.children || []), ...Array.from((el.shadowRoot && el.shadowRoot.children) || [])];
      return kids.reduce((n, ch) => n + walk(ch, parentId, parentEl, parentCs, parentRect, path, offsetX, offsetY, win, context), 0);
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
      // Named lines and negative numbers cannot be mapped to a track from here.
      const [, startLine] = /^(auto|\d+)$/.exec(cs.gridRowStart || 'auto') || [];
      const [, endLine, spanCount] = /^(auto|\d+|span (\d+))$/.exec(cs.gridRowEnd || 'auto') || [];
      if (rTracks.length > 0 && startLine && endLine) {
        const startIdx = startLine !== 'auto'
          ? Math.min(Number(startLine) - 1, rTracks.length - 1)
          : trackIndex(r.top, parentRect.top + (parseFloat(parentCs.paddingTop) || 0) + (parseFloat(parentCs.borderTopWidth) || 0), rTracks, rGap);
        const span = spanCount ? Number(spanCount) : endLine !== 'auto' && startLine !== 'auto' ? Number(endLine) - Number(startLine) : 1;
        const endIdx = Math.min(rTracks.length, startIdx + Math.max(1, span));
        gridRow = startIdx + 1;

        let authored = authoredRowCache.get(parentEl);
        if (!authored) {
          authored = authoredRows(parentEl, win.document);
          authoredRowCache.set(parentEl, authored);
        }
        // Only rows with a fixed authored size can be exceeded; the others grow with their content.
        const isFixed = (t) => /^[\d.]+px$/.test(authored.explicit?.[t] ?? authored.implicit);
        const tracks = rTracks.slice(startIdx, endIdx);
        if (authored.explicit && tracks.every((_, k) => isFixed(startIdx + k))) {
          gridRowTrackPx = round(tracks.reduce((sum, h) => sum + h, 0) + (tracks.length - 1) * rGap);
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

    const box = { x: round(vpLeft + scrollX), y: round(vpTop + scrollY), w: round(r.width), h: round(r.height) };
    // An open popover that ends up off-screen is a defect, so only a hidden one is skipped.
    const isDeclaredHidden = within(el, '[aria-hidden="true"], [inert]');
    const inherited = {
      // Hiding a box hides its contents.
      concealed: Boolean(context.concealed) || isVisuallyHidden(cs, r),
      // Contents of a fixed box do not scroll with the page either.
      anchored: Boolean(context.anchored) || cs.position === 'fixed',
      clip: el === pageWrapper ? openSideways(clipFor(cs, r, context.clip)) : clipFor(cs, r, context.clip),
    };
    const isOffscreen = win === window && box.w > 0 && box.h > 0 && (!isPopover || isDeclaredHidden) && isUnreachable(inherited.anchored, box);

    const node = {
      id, parentId, tag,
      role: (typeof el.getAttribute === 'function' ? el.getAttribute('role') : null) || ROLES[tag] || null,
      label: '',
      rect: box,
      viewportRect: { x: vpLeft, y: vpTop, w: round(r.width), h: round(r.height) },
      display: cs.display, position: cs.position,
      overflow: cs.overflow, overflowX: cs.overflowX, overflowY: cs.overflowY,
      scrollWidth: el.scrollWidth, clientWidth: el.clientWidth,
      scrollHeight: el.scrollHeight, clientHeight: el.clientHeight,
      isLeaf: true, isInteractive, isPopover, isFloating,
      ignored: isStructural || inherited.concealed || isOffscreen || isIgnored(el),
      clipIntent: clipIntentOf(cs),
      allowsOverlap:
        (Boolean(cs.cssFloat) && cs.cssFloat !== 'none') ||
        cs.position === 'sticky' ||
        (cs.display === 'inline' && typeof el.getClientRects === 'function' && el.getClientRects().length > 1),
      ...(el === pageWrapper ? { isPageWrapper: true } : {}),
      ...(isTransformed(cs) ? { isTransformed: true } : {}),
      peerGroup: detectPeerGroup(el, parentEl, parentId, parentCs, win),
      gridRow, gridCol, gridRowTrackPx,
      textSnippet: '',
    };
    const index = nodes.push(node);
    // Dialogs, menus, floats and sticky bars cover the page on purpose, so only one layer is compared.
    if (isFloating || isPopover || node.allowsOverlap) inherited.layer = id;
    else inherited.layer = context.layer;
    inherited.faded = isFaded(cs) ? id : context.faded;
    const isInPage = el.ownerDocument === document && typeof el.getRootNode === 'function' && el.getRootNode() === document;
    if (isInPage && !node.ignored && r.width > 0 && r.height > 0 && isOpaque(el, cs)) covers.push({ node, el, rect: r, layer: inherited.layer, faded: inherited.faded });

    let emitted = 0;
    const elChildren = el.children ? Array.from(el.children) : [];
    const hasShadow = Boolean(el.shadowRoot && el.shadowRoot.children && el.shadowRoot.children.length > 0);
    const isAtomic = !hasShadow && tag !== 'iframe' && (tag === 'svg' || (ATOMIC.has(el.tagName) && !containsNamed(el) && elChildren.every(
      (ch) => DECOR.has(ch.tagName) && !matches(ch, INTERACTIVE) && !matches(ch, POPOVER),
    )));

    if (!isAtomic) {
      for (const ch of elChildren) {
        emitted += walk(ch, id, el, cs, r, id, offsetX, offsetY, win, inherited);
      }
      if (hasShadow) {
        const shadowPath = `${id}::shadow`;
        for (const ch of Array.from(el.shadowRoot.children)) {
          emitted += walk(ch, id, el, cs, r, shadowPath, offsetX, offsetY, win, inherited);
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
              emitted += walk(ch, id, iDoc.body, iBodyCs, iBodyRect, iframePath, iOffsetX, iOffsetY, iWin, {
                ...inherited,
                clip: { left: 0, top: 0, right: iWin.innerWidth, bottom: iWin.innerHeight },
              });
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
    const contents = node.rect.h < 1 ? nodes.slice(index) : [];
    if (isCollapsedSection(el, node, win, contents)) {
      node.isCollapsed = true;
      for (const n of contents) delete n.isCollapsed; // the outermost one says it all
    }
    node.textSnippet = isStructural ? '' : readText(el, node.isLeaf);
    const ink = node.ignored ? null : inkBounds(el, r, win, node.isLeaf, inherited.clip);
    node.inkRect = ink && {
      x: round(ink.left + offsetX + scrollX),
      y: round(ink.top + offsetY + scrollY),
      w: round(ink.right - ink.left),
      h: round(ink.bottom - ink.top),
    };
    const brokenWord = ink && !within(el, 'code,pre,kbd,samp,svg') ? findBrokenWord(el, cs, win, node.isLeaf, inherited.clip) : null;
    if (brokenWord) node.brokenWord = brokenWord;
    if (isInPage && ink && !matches(el, 'img,video,canvas,svg,iframe')) {
      const lines = textRects(el, win, node.isLeaf, inherited.clip, true);
      if (lines.length > 0) texts.push({ node, el, lines, layer: inherited.layer, faded: inherited.faded, anchored: inherited.anchored, hidden: new Map() });
    }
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

  findHiddenText();

  return {
    viewportId: opts.viewportId || `vp-${vpW}`,
    viewportWidthPx: vpW,
    viewportHeightPx: vpH,
    url: window.location.href,
    measuresHiddenText: true,
    nodes,
  };
}
