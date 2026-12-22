// Capability-tiered AppDriver contract, validation, and cross-platform verb resolution.

export { findSemanticTarget, pointOutside, waitForSemanticTarget } from './semantics.mjs';

export const TIER1_AUDIT_RULES = Object.freeze([
  'HORIZONTAL_OVERFLOW',
  'UNINTENDED_OVERLAP',
  'POPOVER_CLIP',
  'PEER_ASYMMETRY',
  'TARGET_TOO_SMALL',
  'FORBIDDEN_TEXT',
]);

export const TIER2_AUDIT_RULES = Object.freeze([
  ...TIER1_AUDIT_RULES,
  'CONTAINER_CLIP',
  'GRID_ROW_CRUSH',
  'TEXT_OCCLUDED',
  'BROKEN_WORD',
  'SECTION_COLLAPSE',
]);

/** Rules about CSS or browser rendering, which the native bridges cannot measure. */
const WEB_ONLY_RULES = ['GRID_ROW_CRUSH', 'TEXT_OCCLUDED', 'BROKEN_WORD', 'SECTION_COLLAPSE'];

export const NATIVE_TIER2_AUDIT_RULES = Object.freeze(TIER2_AUDIT_RULES.filter((rule) => !WEB_ONLY_RULES.includes(rule)));

const TIER2_ONLY_RULES = new Set(TIER2_AUDIT_RULES.filter((rule) => !TIER1_AUDIT_RULES.includes(rule)));

const REQUIRED_METHODS = ['start', 'stop', 'reset', 'perform', 'observeSemantics', 'observeGeometry', 'screenshot'];

export function validateDriverCapabilities(driver) {
  if (!driver || typeof driver !== 'object') {
    throw new Error('AppDriver instance is required');
  }
  for (const method of REQUIRED_METHODS) {
    if (typeof driver[method] !== 'function') {
      throw new Error(`AppDriver missing required method "${method}()"`);
    }
  }
  const caps = driver.capabilities || {};
  const tier = caps.geometryTier === 'tier1-bounds' ? 'tier1-bounds' : 'tier2-full-layout';
  const defaultRules = tier === 'tier1-bounds' ? TIER1_AUDIT_RULES : TIER2_AUDIT_RULES;
  return {
    platform: caps.platform || 'web',
    supportsViewportResize: caps.supportsViewportResize ?? (caps.platform === 'web' || caps.platform === 'electron' || !caps.platform),
    supportsHover: caps.supportsHover ?? (caps.platform !== 'android' && caps.platform !== 'ios'),
    supportsTouchTap: caps.supportsTouchTap ?? true,
    geometryTier: tier,
    supportedAuditRules: Array.isArray(caps.supportedAuditRules) && caps.supportedAuditRules.length > 0
      ? caps.supportedAuditRules
      : [...defaultRules],
  };
}

/**
 * Partition requested layout rules into `activeRules` supported by the driver
 * and `skippedRules` unsupported by the driver's capability tier.
 */
export function filterRulesByCapabilities(requestedRules, capabilities) {
  const supported = new Set(capabilities.supportedAuditRules || TIER2_AUDIT_RULES);
  const activeRules = [];
  const skippedRules = [];
  for (const rule of requestedRules || []) {
    if (supported.has(rule)) {
      activeRules.push(rule);
    } else {
      skippedRules.push({
        rule,
        reason: `unsupported by driver tier "${capabilities.geometryTier}" (${capabilities.platform})`,
      });
    }
  }
  return { activeRules, skippedRules };
}

/** Same partition for `keep:` rules, where only the Tier 2 kinds depend on the driver. */
export function filterDiffRulesByCapabilities(diffRules, capabilities) {
  const supported = new Set(capabilities.supportedAuditRules || TIER2_AUDIT_RULES);
  const isActive = (rule) => !TIER2_ONLY_RULES.has(rule) || supported.has(rule);
  return {
    activeRules: (diffRules || []).filter(isActive),
    skippedRules: (diffRules || [])
      .filter((rule) => !isActive(rule))
      .map((rule) => ({ rule: `DIFF:${rule}`, reason: `unsupported by driver tier "${capabilities.geometryTier}" (${capabilities.platform})` })),
  };
}

/**
 * Resolve a multi-verb combo (e.g. `['click', 'tap']`) to the best single verb
 * supported by the active driver platform & capabilities.
 */
export function resolveVerbForDriver(verbs, capabilities) {
  const list = Array.isArray(verbs) && verbs.length > 0 ? verbs : ['click'];
  const isMobile = capabilities.platform === 'android' || capabilities.platform === 'ios';

  if (isMobile) {
    if (list.includes('tap')) return 'tap';
    if (list.includes('click')) return 'tap'; // automatic mobile fallback
  } else {
    if (list.includes('click')) return 'click';
    if (list.includes('tap') && capabilities.supportsTouchTap) return 'tap';
    if (list.includes('tap')) return 'click';
  }

  for (const v of list) {
    if (v === 'hover' && !capabilities.supportsHover) continue;
    return v;
  }
  return list[0];
}
