// Pure zero-dependency macOS AXUIElement & Windows UIA JSON -> canonical SpatialSnapshot & SemanticNode[] mappers.

const MACOS_ROLES = {
  AXButton: 'button',
  AXLink: 'link',
  AXStaticText: 'text',
  AXTextField: 'textbox',
  AXTextArea: 'textbox',
  AXComboBox: 'combobox',
  AXPopUpButton: 'combobox',
  AXCheckBox: 'checkbox',
  AXRadioButton: 'radio',
  AXTab: 'tab',
  AXTabGroup: 'navigation',
  AXToolbar: 'banner',
  AXList: 'list',
  AXOutline: 'list',
  AXRow: 'listitem',
  AXMenu: 'menu',
  AXMenuItem: 'menuitem',
  AXSheet: 'dialog',
  AXPopover: 'menu',
  AXDialog: 'dialog',
  AXImage: 'img',
  AXHeading: 'heading',
};

const MACOS_POPOVERS = new Set(['AXMenu', 'AXPopover', 'AXSheet', 'AXDialog']);
const MACOS_INTERACTIVE = new Set(['AXButton', 'AXLink', 'AXTextField', 'AXTextArea', 'AXCheckBox', 'AXRadioButton', 'AXComboBox', 'AXPopUpButton', 'AXTab', 'AXMenuItem']);

const WIN_ROLES = {
  Button: 'button',
  Hyperlink: 'link',
  Text: 'text',
  Edit: 'textbox',
  ComboBox: 'combobox',
  CheckBox: 'checkbox',
  RadioButton: 'radio',
  TabItem: 'tab',
  List: 'list',
  ListItem: 'listitem',
  Menu: 'menu',
  MenuItem: 'menuitem',
  ToolBar: 'banner',
  Image: 'img',
  Pane: null,
  Window: 'dialog',
};

const WIN_POPOVERS = new Set(['Menu', 'ToolTip']);
const WIN_INTERACTIVE = new Set(['Button', 'Hyperlink', 'Edit', 'ComboBox', 'CheckBox', 'RadioButton', 'TabItem', 'MenuItem']);

function round(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

/**
 * Convert a macOS AXUIElement JSON tree into window-relative SpatialSnapshot + SemanticNode[].
 */
export function macosAxToSpatial(axTree, meta = {}) {
  const originX = axTree?.AXPosition?.x ?? 0;
  const originY = axTree?.AXPosition?.y ?? 0;
  const winW = Math.round(meta.viewportWidthPx || axTree?.AXSize?.width || 1280);
  const winH = Math.round(meta.viewportHeightPx || axTree?.AXSize?.height || 800);
  const viewportId = meta.viewportId || `macos-${winW}`;

  const usedIds = new Map();
  const nodes = [];
  const semanticNodes = [];

  function makeId(item, parentPath, idx) {
    const ident = item.AXIdentifier || item.id;
    const tag = String(item.AXRole || 'AXUnknown').replace(/^AX/, '').toLowerCase();
    let base = ident ? String(ident) : parentPath ? `${parentPath} > ${tag}:nth(${idx})` : `${tag}:nth(${idx})`;
    const n = usedIds.get(base) || 0;
    usedIds.set(base, n + 1);
    return n === 0 ? base : `${base}#${n + 1}`;
  }

  function walk(item, parentId, parentPath, idx, isRoot, semanticParentId = null) {
    if (!item || typeof item !== 'object') return 0;
    if (item.AXHidden === true) return 0;

    const rawX = item.AXPosition?.x ?? originX;
    const rawY = item.AXPosition?.y ?? originY;
    const w = round(item.AXSize?.width ?? 0);
    const h = round(item.AXSize?.height ?? 0);
    const x = round(rawX - originX);
    const y = round(rawY - originY);

    const axRole = item.AXRole || 'AXGroup';
    const role = MACOS_ROLES[axRole] || null;
    const isInteractive = MACOS_INTERACTIVE.has(axRole) && item.AXEnabled !== false;
    if (w <= 0 && h <= 0 && !isInteractive) {
      // An empty container can still hold visible controls.
      const path = `${parentPath}${parentPath ? ' > ' : ''}${axRole.replace(/^AX/, '').toLowerCase()}:nth(${idx})`;
      return (item.AXChildren || []).reduce((n, ch, i) => n + walk(ch, parentId, path, i, false, semanticParentId), 0);
    }

    const id = makeId(item, parentPath, idx);
    const label = String(item.AXTitle || item.AXDescription || '').trim();
    const valStr = typeof item.AXValue === 'string' ? item.AXValue.trim() : '';
    // A field shows its value, whatever its label.
    const text = role === 'textbox' && label && valStr ? `${label} ${valStr}` : label || valStr;
    const isPopover = !isRoot && MACOS_POPOVERS.has(axRole);
    const isFloating = isPopover || Boolean(item.isFloating);

    const node = {
      id,
      parentId,
      tag: axRole.replace(/^AX/, '').toLowerCase(),
      role,
      label: (label || valStr || axRole).slice(0, 60),
      rect: { x, y, w, h },
      viewportRect: { x, y, w, h },
      display: 'block',
      position: isFloating ? 'fixed' : 'static',
      overflow: 'visible',
      overflowX: 'visible',
      overflowY: 'visible',
      scrollWidth: w,
      clientWidth: w,
      scrollHeight: h,
      clientHeight: h,
      isLeaf: true,
      isInteractive,
      isPopover,
      isFloating,
      ignored: Boolean(item.ignored),
      peerGroup: item.peerGroup || null,
      gridRow: null,
      gridCol: null,
      gridRowTrackPx: null,
      textSnippet: text.slice(0, 512),
    };
    nodes.push(node);

    if (role || text) {
      semanticNodes.push({
        id,
        parentId: semanticParentId,
        role,
        name: label || text, // not the identifier, which nobody can see
        label,
        text,
        visible: true,
        screenRect: { x: rawX, y: rawY, w, h },
      });
    }

    let emitted = 0;
    const children = Array.isArray(item.AXChildren) ? item.AXChildren : [];
    for (let i = 0; i < children.length; i++) {
      emitted += walk(children[i], id, id, i, false, role || text ? id : semanticParentId);
    }
    node.isLeaf = emitted === 0;
    return 1;
  }

  walk(axTree, null, '', 0, true);
  return {
    snapshot: {
      viewportId,
      viewportWidthPx: winW,
      viewportHeightPx: winH,
      url: meta.appName ? `macos://${meta.appName}` : 'macos://app',
      nodes,
    },
    semanticNodes,
    origin: { x: originX, y: originY },
  };
}

/**
 * Convert a Windows UI Automation (IUIAutomationElement) JSON tree into window-relative SpatialSnapshot + SemanticNode[].
 */
export function windowsUiaToSpatial(uiaTree, meta = {}) {
  const rootRect = uiaTree?.BoundingRectangle || { left: 0, top: 0, right: 1280, bottom: 800 };
  const originX = rootRect.left ?? 0;
  const originY = rootRect.top ?? 0;
  const winW = Math.round(meta.viewportWidthPx || (rootRect.right - rootRect.left) || 1280);
  const winH = Math.round(meta.viewportHeightPx || (rootRect.bottom - rootRect.top) || 800);
  const viewportId = meta.viewportId || `windows-${winW}`;

  const usedIds = new Map();
  const nodes = [];
  const semanticNodes = [];

  function makeId(item, parentPath, idx) {
    const ctrl = String(item.ControlType || 'Custom').replace(/^ControlType\./, '');
    const tag = ctrl.toLowerCase();
    const ident = item.AutomationId || item.id;
    let base = ident ? String(ident) : parentPath ? `${parentPath} > ${tag}:nth(${idx})` : `${tag}:nth(${idx})`;
    const n = usedIds.get(base) || 0;
    usedIds.set(base, n + 1);
    return n === 0 ? base : `${base}#${n + 1}`;
  }

  function walk(item, parentId, parentPath, idx, isRoot, semanticParentId = null) {
    if (!item || typeof item !== 'object' || item.IsOffscreen === true) return 0;

    const br = item.BoundingRectangle || {};
    const x = round((br.left ?? originX) - originX);
    const y = round((br.top ?? originY) - originY);
    const w = round(Math.max(0, (br.right ?? br.left ?? 0) - (br.left ?? 0)));
    const h = round(Math.max(0, (br.bottom ?? br.top ?? 0) - (br.top ?? 0)));

    const ctrl = String(item.ControlType || 'Custom').replace(/^ControlType\./, '');
    const role = ctrl in WIN_ROLES ? WIN_ROLES[ctrl] : null;
    const isInteractive = WIN_INTERACTIVE.has(ctrl) && item.IsEnabled !== false;
    if (w <= 0 && h <= 0 && !isInteractive) {
      // An empty container can still hold visible controls.
      const path = `${parentPath}${parentPath ? ' > ' : ''}${ctrl.toLowerCase()}:nth(${idx})`;
      return (item.Children || []).reduce((n, ch, i) => n + walk(ch, parentId, path, i, false, semanticParentId), 0);
    }

    const id = makeId(item, parentPath, idx);
    const name = String(item.Name || '').trim();
    const valStr = typeof item.Value === 'string' ? item.Value.trim() : '';
    const text = role === 'textbox' && name && valStr ? `${name} ${valStr}` : name || valStr;
    const isPopover = !isRoot && (WIN_POPOVERS.has(ctrl) || Boolean(item.IsDialog));
    const isFloating = isPopover || Boolean(item.isFloating);

    const node = {
      id,
      parentId,
      tag: ctrl.toLowerCase(),
      role: isRoot ? null : role,
      label: (name || ctrl).slice(0, 60),
      rect: { x, y, w, h },
      viewportRect: { x, y, w, h },
      display: 'block',
      position: isFloating ? 'fixed' : 'static',
      overflow: 'visible',
      overflowX: 'visible',
      overflowY: 'visible',
      scrollWidth: w,
      clientWidth: w,
      scrollHeight: h,
      clientHeight: h,
      isLeaf: true,
      isInteractive,
      isPopover,
      isFloating,
      ignored: Boolean(item.ignored),
      peerGroup: item.peerGroup || null,
      gridRow: null,
      gridCol: null,
      gridRowTrackPx: null,
      textSnippet: text.slice(0, 512),
    };
    nodes.push(node);

    if (node.role || text) {
      semanticNodes.push({
        id,
        parentId: semanticParentId,
        role: node.role,
        name: name || text,
        label: name,
        text,
        visible: true,
        screenRect: { x: br.left ?? 0, y: br.top ?? 0, w, h },
      });
    }

    let emitted = 0;
    const children = Array.isArray(item.Children) ? item.Children : [];
    for (let i = 0; i < children.length; i++) {
      emitted += walk(children[i], id, id, i, false, node.role || text ? id : semanticParentId);
    }
    node.isLeaf = emitted === 0;
    return 1;
  }

  walk(uiaTree, null, '', 0, true);
  return {
    snapshot: {
      viewportId,
      viewportWidthPx: winW,
      viewportHeightPx: winH,
      url: meta.appName ? `windows://${meta.appName}` : 'windows://app',
      nodes,
    },
    semanticNodes,
    origin: { x: originX, y: originY },
  };
}
