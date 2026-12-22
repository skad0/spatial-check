// Pure zero-dependency Android UIAutomator XML -> canonical SpatialSnapshot & SemanticNode[] mapper.
// Converts physical pixel bounds="[x1,y1][x2,y2]" into logical dp (equivalent to CSS px).

const ROLE_PATTERNS = [
  [/Button|ImageButton|FloatingActionButton/i, 'button'],
  [/EditText|TextInputEditText|AutoCompleteTextView/i, 'textbox'],
  [/CheckBox|Switch|ToggleButton/i, 'checkbox'],
  [/RadioButton/i, 'radio'],
  [/Spinner/i, 'combobox'],
  [/TabLayout|TabWidget/i, 'tab'],
  [/RecyclerView|ListView/i, 'list'],
  [/AlertDialog|Dialog|BottomSheet/i, 'dialog'],
  [/PopupWindow|MenuPopup|DropDownListView/i, 'menu'],
  [/TextView/i, 'text'],
  [/ImageView/i, 'img'],
];

const POPOVER_RE = /PopupWindow|Dialog|AlertDialog|MenuPopup|BottomSheet|Tooltip/i;

function unescapeXml(str) {
  return String(str ?? '')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function parseAttributes(attrStr) {
  const attrs = {};
  const re = /([a-zA-Z0-9_:-]+)="([^"]*)"/g;
  let m;
  while ((m = re.exec(attrStr)) !== null) {
    attrs[m[1]] = unescapeXml(m[2]);
  }
  return attrs;
}

export function parseAndroidBounds(boundsStr, density = 1) {
  const m = /\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/.exec(String(boundsStr || ''));
  if (!m) return null;
  const scale = density > 0 ? density : 1;
  const x1 = Number(m[1]) / scale;
  const y1 = Number(m[2]) / scale;
  const x2 = Number(m[3]) / scale;
  const y2 = Number(m[4]) / scale;
  const round = (n) => Math.round(n * 100) / 100;
  return {
    x: round(x1),
    y: round(y1),
    w: round(Math.max(0, x2 - x1)),
    h: round(Math.max(0, y2 - y1)),
    rawPx: { x1: Number(m[1]), y1: Number(m[2]), x2: Number(m[3]), y2: Number(m[4]) },
  };
}

/**
 * Lightweight stack-based XML parser specifically for Android UIAutomator hierarchy dumps.
 */
export function parseUiAutomatorXml(xml) {
  const roots = [];
  const stack = [];
  const tagRe = /<(\/?)([a-zA-Z0-9_:-]+)([^>]*?)(\/?)>/g;
  let m;
  while ((m = tagRe.exec(String(xml || ''))) !== null) {
    const [, closing, tag, attrStr, selfClosing] = m;
    if (tag.startsWith('?') || tag.startsWith('!')) continue;
    if (closing) {
      stack.pop();
      continue;
    }
    const node = { tag, attrs: parseAttributes(attrStr), children: [] };
    if (stack.length > 0) {
      stack[stack.length - 1].children.push(node);
    } else {
      roots.push(node);
    }
    if (!selfClosing) {
      stack.push(node);
    }
  }
  return roots;
}

function inferRole(className, attrs) {
  for (const [re, role] of ROLE_PATTERNS) {
    if (re.test(className || '')) return role;
  }
  if (attrs.clickable === 'true' && (attrs.text || attrs['content-desc'])) return 'button';
  return null;
}

function shortClass(className) {
  const parts = String(className || 'view').split('.');
  return parts[parts.length - 1].toLowerCase() || 'view';
}

/**
 * Convert an Android UIAutomator XML string into `{ snapshot, semanticNodes, boundsById }`.
 */
export function androidXmlToSpatial(xml, meta = {}) {
  const density = typeof meta.density === 'number' && meta.density > 0 ? meta.density : 1;
  const screenWidthDp = Math.round((meta.screenWidthPx || 1080) / density);
  const screenHeightDp = Math.round((meta.screenHeightPx || 2400) / density);
  const viewportId = meta.viewportId || `android-${screenWidthDp}dp`;

  const roots = parseUiAutomatorXml(xml);
  const usedIds = new Map();
  const nodes = [];
  const semanticNodes = [];
  const boundsById = new Map();

  function makeId(attrs, parentPath, siblingIndex) {
    const resId = attrs['resource-id'];
    const desc = attrs['content-desc'];
    let base;
    if (resId) {
      base = resId;
    } else if (desc) {
      base = `${shortClass(attrs.class)}[desc="${desc.replace(/"/g, '\\"')}"]`;
    } else {
      const seg = `${shortClass(attrs.class)}:nth(${siblingIndex})`;
      base = parentPath ? `${parentPath} > ${seg}` : seg;
    }
    const n = usedIds.get(base) || 0;
    usedIds.set(base, n + 1);
    return n === 0 ? base : `${base}#${n + 1}`;
  }

  function detectPeerGroup(xmlNode, parentXmlNode, parentId) {
    if (!parentXmlNode) return null;
    const cls = xmlNode.attrs.class || '';
    const parentCls = parentXmlNode.attrs.class || '';
    const isRowOrGrid = /RecyclerView|GridLayout|LinearLayout|Flexbox|Row/i.test(parentCls);
    if (!isRowOrGrid) return null;
    const sameClassPeers = parentXmlNode.children.filter((c) => c.tag === 'node' && c.attrs.class === cls);
    if (sameClassPeers.length >= 2 && xmlNode.children.length > 0) {
      return `${parentId || 'root'}:${shortClass(cls)}`;
    }
    return null;
  }

  function walk(xmlNode, parentId, parentXmlNode, parentPath, siblingIndex, semanticParentId = null) {
    if (xmlNode.tag === 'hierarchy') {
      xmlNode.children.forEach((ch, idx) => walk(ch, null, null, '', idx));
      return 0;
    }
    if (xmlNode.tag !== 'node') return 0;

    const attrs = xmlNode.attrs;
    const parsed = parseAndroidBounds(attrs.bounds, density);
    if (!parsed) return 0;

    const isInteractive =
      attrs.clickable === 'true' ||
      attrs.checkable === 'true' ||
      attrs['long-clickable'] === 'true' ||
      /Button|EditText|CheckBox|Switch|Spinner/i.test(attrs.class || '');

    if (parsed.w <= 0 && parsed.h <= 0 && !isInteractive) return 0;

    const id = makeId(attrs, parentPath, siblingIndex);
    const cls = attrs.class || 'android.view.View';
    const role = inferRole(cls, attrs);
    const text = (attrs.text || attrs['content-desc'] || '').trim();
    const isPopover = POPOVER_RE.test(cls) || attrs['is-popover'] === 'true';
    const isFloating = isPopover || attrs.floating === 'true';
    const scrolls = attrs.scrollable === 'true';

    // Optional Tier-2 attributes if emitted by an in-app Compose/View debug hook
    const scrollWidth = attrs['scroll-width-dp'] ? Number(attrs['scroll-width-dp']) : parsed.w;
    const scrollHeight = attrs['scroll-height-dp'] ? Number(attrs['scroll-height-dp']) : parsed.h;
    const clips = attrs['clips-children'] === 'true';

    const spatialNode = {
      id,
      parentId,
      tag: shortClass(cls),
      role,
      label: (attrs['content-desc'] || attrs.text || shortClass(cls)).slice(0, 60),
      rect: { x: parsed.x, y: parsed.y, w: parsed.w, h: parsed.h },
      viewportRect: { x: parsed.x, y: parsed.y, w: parsed.w, h: parsed.h },
      display: 'block',
      position: isFloating ? 'fixed' : 'static',
      overflow: clips ? 'hidden' : scrolls ? 'auto' : 'visible',
      overflowX: clips ? 'hidden' : 'visible',
      overflowY: clips ? 'hidden' : scrolls ? 'auto' : 'visible',
      scrollWidth,
      clientWidth: parsed.w,
      scrollHeight,
      clientHeight: parsed.h,
      isLeaf: true,
      isInteractive,
      isPopover,
      isFloating,
      ignored: attrs['spatial-ignore'] === 'true',
      peerGroup: attrs['peer-group'] || detectPeerGroup(xmlNode, parentXmlNode, parentId),
      gridRow: null,
      gridCol: null,
      gridRowTrackPx: null,
      textSnippet: text.slice(0, 512),
    };

    nodes.push(spatialNode);
    boundsById.set(id, parsed.rawPx);

    if (role || text) {
      semanticNodes.push({
        id,
        parentId: semanticParentId,
        role,
        name: attrs['content-desc'] || text || id,
        label: attrs['content-desc'] || text || '',
        text,
        visible: true,
        rawBoundsPx: parsed.rawPx,
      });
    }

    let emitted = 0;
    xmlNode.children.forEach((ch, idx) => {
      emitted += walk(ch, id, xmlNode, id, idx, role || text ? id : semanticParentId);
    });
    spatialNode.isLeaf = emitted === 0;
    return 1;
  }

  for (const r of roots) {
    walk(r, null, null, '', 0);
  }

  return {
    snapshot: {
      viewportId,
      viewportWidthPx: screenWidthDp,
      viewportHeightPx: screenHeightDp,
      url: meta.packageName ? `android://${meta.packageName}` : 'android://app',
      nodes,
    },
    semanticNodes,
    boundsById,
  };
}
