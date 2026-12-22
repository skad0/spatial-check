// Pure zero-dependency iOS WDA XCUIElementSnapshot JSON (and Swift Tier-2 UIWindow JSON)
// -> canonical SpatialSnapshot & SemanticNode[] mapper.
// iOS `rect` coordinates are already in logical points (pt), 1:1 equivalent to CSS px.

const XCUI_ROLE_MAP = {
  XCUIElementTypeButton: 'button',
  XCUIElementTypeLink: 'link',
  XCUIElementTypeStaticText: 'text',
  XCUIElementTypeTextField: 'textbox',
  XCUIElementTypeSecureTextField: 'textbox',
  XCUIElementTypeSearchField: 'textbox',
  XCUIElementTypeTextView: 'textbox',
  XCUIElementTypeSwitch: 'checkbox',
  XCUIElementTypeCheckBox: 'checkbox',
  XCUIElementTypeRadioButton: 'radio',
  XCUIElementTypePicker: 'combobox',
  XCUIElementTypeTab: 'tab',
  XCUIElementTypeTabBar: 'navigation',
  XCUIElementTypeNavigationBar: 'banner',
  XCUIElementTypeTable: 'list',
  XCUIElementTypeCollectionView: 'list',
  XCUIElementTypeCell: 'listitem',
  XCUIElementTypeAlert: 'dialog',
  XCUIElementTypeSheet: 'dialog',
  XCUIElementTypeDialog: 'dialog',
  XCUIElementTypePopover: 'menu',
  XCUIElementTypeMenu: 'menu',
  XCUIElementTypeMenuItem: 'menuitem',
  XCUIElementTypeImage: 'img',
  XCUIElementTypeHeading: 'heading',
};

const POPOVER_TYPES = new Set([
  'XCUIElementTypeAlert',
  'XCUIElementTypeSheet',
  'XCUIElementTypeDialog',
  'XCUIElementTypePopover',
  'XCUIElementTypeMenu',
]);

const INTERACTIVE_TYPES = new Set([
  'XCUIElementTypeButton',
  'XCUIElementTypeLink',
  'XCUIElementTypeTextField',
  'XCUIElementTypeSecureTextField',
  'XCUIElementTypeSearchField',
  'XCUIElementTypeTextView',
  'XCUIElementTypeSwitch',
  'XCUIElementTypeCheckBox',
  'XCUIElementTypeRadioButton',
  'XCUIElementTypeTab',
  'XCUIElementTypeMenuItem',
]);

function round(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function shortType(xcuiType) {
  return String(xcuiType || 'view').replace(/^XCUIElementType/, '').toLowerCase() || 'view';
}

/**
 * Convert an iOS WDA `/source?format=json` (XCUIElementSnapshot) tree OR
 * a Swift Tier-2 UIWindow debug snapshot JSON into `{ snapshot, semanticNodes, rectById }`.
 */
export function iosTreeToSpatial(tree, meta = {}) {
  const rootObj = tree?.value || tree;
  const rootRect = rootObj?.rect || rootObj?.frame || {};
  const screenWidthPt = Math.round(meta.screenWidthPt || rootRect.width || rootRect.w || 390);
  const screenHeightPt = Math.round(meta.screenHeightPt || rootRect.height || rootRect.h || 844);
  const viewportId = meta.viewportId || `ios-${screenWidthPt}pt`;

  const usedIds = new Map();
  const nodes = [];
  const semanticNodes = [];
  const rectById = new Map();

  function makeId(item, parentPath, idx) {
    const ident = item.name || item.accessibilityIdentifier || item.id;
    let base;
    if (ident && typeof ident === 'string') {
      base = ident;
    } else {
      const seg = `${shortType(item.type)}:nth(${idx})`;
      base = parentPath ? `${parentPath} > ${seg}` : seg;
    }
    const n = usedIds.get(base) || 0;
    usedIds.set(base, n + 1);
    return n === 0 ? base : `${base}#${n + 1}`;
  }

  function detectPeerGroup(item, parentItem, parentId) {
    if (item.peerGroup) return item.peerGroup;
    if (!parentItem) return null;
    const pType = parentItem.type || '';
    if (!/CollectionView|Table|StackView|HStack/i.test(pType)) return null;
    const peers = (parentItem.children || []).filter((c) => c.type === item.type);
    return peers.length >= 2 ? `${parentId || 'root'}:${shortType(item.type)}` : null;
  }

  function walk(item, parentId, parentItem, parentPath, siblingIdx, semanticParentId = null) {
    if (!item || typeof item !== 'object') return 0;
    if (item.isVisible === false || item.hidden === true || item.alpha === 0) return 0;

    const r = item.rect || item.frame || {};
    const x = round(r.x);
    const y = round(r.y);
    const w = round(r.width ?? r.w ?? 0);
    const h = round(r.height ?? r.h ?? 0);

    const type = item.type || 'XCUIElementTypeOther';
    const isInteractive =
      Boolean(item.isHittable && item.isEnabled !== false && INTERACTIVE_TYPES.has(type)) ||
      Boolean(item.isInteractive);

    if (w <= 0 && h <= 0 && !isInteractive) return 0;

    const id = makeId(item, parentPath, siblingIdx);
    const role = item.role || XCUI_ROLE_MAP[type] || null;
    const label = String(item.label || item.title || '').trim();
    const valStr = item.value !== undefined && item.value !== null && typeof item.value !== 'object' ? String(item.value).trim() : '';
    const text = (label || valStr).trim();

    const isPopover = POPOVER_TYPES.has(type) || Boolean(item.isPopover);
    const isFloating = isPopover || Boolean(item.isFloating);

    // Optional Tier-2 fields from Swift `#if DEBUG` UIWindow debug hook:
    // `clipsToBounds`, `contentSize: { width, height }`, `intrinsicSize: { width, height }` (UILabel.sizeThatFits)
    const clips = Boolean(item.clipsToBounds);
    const isScrollView = type === 'XCUIElementTypeScrollView' || Boolean(item.isScrollable);
    const contentW = item.contentSize?.width ?? item.intrinsicSize?.width ?? w;
    const contentH = item.contentSize?.height ?? item.intrinsicSize?.height ?? h;

    const overflowMode = clips ? 'hidden' : isScrollView ? 'auto' : 'visible';

    const spatialNode = {
      id,
      parentId,
      tag: shortType(type),
      role,
      label: (label || valStr || shortType(type)).slice(0, 60),
      rect: { x, y, w, h },
      viewportRect: { x, y, w, h },
      display: 'block',
      position: isFloating ? 'fixed' : 'static',
      overflow: overflowMode,
      overflowX: overflowMode,
      overflowY: overflowMode,
      scrollWidth: round(Math.max(w, contentW)),
      clientWidth: w,
      scrollHeight: round(Math.max(h, contentH)),
      clientHeight: h,
      isLeaf: true,
      isInteractive,
      isPopover,
      isFloating,
      ignored: Boolean(item.ignored),
      peerGroup: detectPeerGroup(item, parentItem, parentId),
      gridRow: null,
      gridCol: null,
      gridRowTrackPx: null,
      textSnippet: text.slice(0, 512),
    };

    nodes.push(spatialNode);
    rectById.set(id, { x, y, w, h });

    if (role || text) {
      semanticNodes.push({
        id,
        parentId: semanticParentId,
        role,
        name: label || item.name || text || id,
        label,
        text,
        visible: true,
        rectPt: { x, y, w, h },
      });
    }

    let emitted = 0;
    const children = Array.isArray(item.children) ? item.children : [];
    for (let i = 0; i < children.length; i++) {
      emitted += walk(children[i], id, item, id, i, role || text ? id : semanticParentId);
    }
    spatialNode.isLeaf = emitted === 0;
    return 1;
  }

  // Skip synthetic Application wrapper if present so top views sit cleanly at parentId: root
  walk(rootObj, null, null, '', 0);

  return {
    snapshot: {
      viewportId,
      viewportWidthPx: screenWidthPt,
      viewportHeightPx: screenHeightPt,
      url: meta.bundleId ? `ios://${meta.bundleId}` : 'ios://app',
      nodes,
    },
    semanticNodes,
    rectById,
  };
}
