// Zero-dependency WebAssembly loader for crates/spatial-check (wasm32-unknown-unknown).
// Loads compiled `spatial_check.wasm` directly via standard WebAssembly.instantiate,
// with transparent fallback to the pure JS geometry engine when WASM is unavailable.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { audit as jsAudit, roundPx } from './audit.mjs';
import { diff as jsDiff, normalizeDiffOptions } from './diff.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_WASM_CANDIDATES = [
  path.resolve(__dirname, '../wasm/spatial_check.wasm'),
  path.resolve(__dirname, '../../../target/wasm32-unknown-unknown/release/spatial_check.wasm'),
];

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function resolveWasmPath(customPath) {
  if (customPath && fs.existsSync(customPath)) return customPath;
  for (const p of DEFAULT_WASM_CANDIDATES) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

const ESCAPE_RE = /[.*+?^${}()|[\]\\]/g;

/**
 * Translate a JS pattern into Rust `regex` syntax. Rust rejects a bare `{` that JS reads as text,
 * and takes flags inline. Constructs Rust lacks (lookaround, backreferences) are left as they are,
 * so the engine rejects them instead of silently matching nothing.
 */
function toRustPattern(item) {
  let source;
  let flags = '';
  if (item instanceof RegExp || typeof item?.pattern === 'string') {
    source = item instanceof RegExp ? item.source : item.pattern;
    flags = (item.flags || '').replace(/[^ims]/g, '');
  } else {
    source = String(item);
    try {
      new RegExp(source);
    } catch {
      return source.replace(ESCAPE_RE, '\\$&'); // JS falls back to a literal match here too
    }
  }
  const body = source.replace(/\\(?:[pP]\{[^}]*\}|u\{[^}]*\}|x\{[^}]*\}|[\s\S])|\{(?!\d+(?:,\d*)?\})/g, (m) =>
    m === '{' ? '\\{' : m,
  );
  return flags ? `(?${flags})${body}` : body;
}

function describePattern(item) {
  if (item instanceof RegExp) return item.toString();
  return typeof item?.pattern === 'string' ? new RegExp(item.pattern, item.flags || '').toString() : String(item);
}

/** Drop unset options and convert the rest to the engine's wire format. */
function serializeOptions(options, patternSources) {
  const clean = Object.fromEntries(Object.entries(options).filter(([, v]) => v !== null && v !== undefined));
  if (clean.forbiddenText) {
    const list = Array.isArray(clean.forbiddenText) ? clean.forbiddenText : [clean.forbiddenText];
    clean.forbiddenText = list.filter(Boolean).map((item) => {
      const pattern = toRustPattern(item);
      patternSources?.set(pattern, describePattern(item));
      return pattern;
    });
  }
  if (clean.minTargetPx === true) clean.minTargetPx = 24;
  if (clean.minTargetPx === false) delete clean.minTargetPx;
  if (clean.rules && !Array.isArray(clean.rules)) {
    clean.rules =
      typeof clean.rules === 'object'
        ? Object.fromEntries(Object.entries(clean.rules).map(([kind, on]) => [kind, Boolean(on)]))
        : {};
  }
  return clean;
}

const DIFF_WIRE_FIELDS = [
  'proximityMaxPx', 'perpOverlapMin', 'alignBeforeTolPx', 'alignMaxDistPx', 'noiseFloorPx', 'overlapFloorPx',
  'gapMinBeforePx', 'minGapPx', 'gapCollapseRatio', 'tolerancePx', 'clipTolPx', 'peerAsymmetryPx',
  'rules', 'ignoreIds', 'ignoreSelectors',
];

function serializeDiffOptions(options) {
  const opts = normalizeDiffOptions(options);
  return serializeOptions(Object.fromEntries(DIFF_WIRE_FIELDS.map((k) => [k, opts[k]])));
}

function unwrap(report) {
  if (report.error) throw new Error(`spatial_check.wasm: ${report.error}`);
  return report;
}

function callWasmJson(exports, fnName, payload) {
  const bytes = encoder.encode(JSON.stringify(payload));
  const inPtr = exports.alloc(bytes.length);
  try {
    new Uint8Array(exports.memory.buffer, inPtr, bytes.length).set(bytes);
    const packed = exports[fnName](inPtr, bytes.length);
    const outPtr = Number(packed >> 32n);
    const outLen = Number(packed & 0xffffffffn);
    try {
      const outBytes = new Uint8Array(exports.memory.buffer, outPtr, outLen);
      return JSON.parse(decoder.decode(outBytes));
    } finally {
      exports.dealloc(outPtr, outLen);
    }
  } finally {
    exports.dealloc(inPtr, bytes.length);
  }
}

/**
 * Load the compiled Rust WASM geometry core (`audit` & `diff`).
 * Falls back cleanly to pure JS if `spatial_check.wasm` is absent and `fallbackToJs !== false`.
 */
export async function loadWasmEngine(options = {}) {
  const wasmPath = resolveWasmPath(options.wasmPath);
  if (!wasmPath) {
    if (options.fallbackToJs === false) {
      throw new Error('spatial_check.wasm not found. Build with: cargo build --release --target wasm32-unknown-unknown --lib');
    }
    return {
      isWasm: false,
      wasmPath: null,
      audit: jsAudit,
      diff: jsDiff,
    };
  }

  const wasmBytes = fs.readFileSync(wasmPath);
  const { instance } = await WebAssembly.instantiate(wasmBytes, {});
  const exports = instance.exports;

  return {
    isWasm: true,
    wasmPath,
    audit(snapshots, auditOptions = {}) {
      const t0 = performance.now();
      const list = !snapshots ? [] : Array.isArray(snapshots) ? snapshots : [snapshots];
      const patternSources = new Map();
      const report = unwrap(
        callWasmJson(exports, 'audit_json', {
          snapshots: list,
          options: serializeOptions(auditOptions, patternSources),
        }),
      );
      for (const f of report.findings) {
        if (f.kind === 'FORBIDDEN_TEXT') f.metrics.pattern = patternSources.get(f.metrics.pattern) ?? f.metrics.pattern;
      }
      report.durationMs = roundPx(performance.now() - t0);
      return report;
    },
    diff(before, after, diffOptions = {}) {
      const t0 = performance.now();
      const beforeList = !before ? [] : Array.isArray(before) ? before : [before];
      const afterList = !after ? [] : Array.isArray(after) ? after : [after];
      const report = unwrap(
        callWasmJson(exports, 'diff_json', {
          before: beforeList,
          after: afterList,
          options: serializeDiffOptions(diffOptions),
        }),
      );
      report.durationMs = roundPx(performance.now() - t0);
      return report;
    },
  };
}
