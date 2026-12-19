// Zero-dependency WebAssembly loader for crates/spatial-check (wasm32-unknown-unknown).
// Loads compiled `spatial_check.wasm` directly via standard WebAssembly.instantiate,
// with transparent fallback to the pure JS geometry engine when WASM is unavailable.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { audit as jsAudit, roundPx } from './audit.mjs';
import { diff as jsDiff } from './diff.mjs';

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

function serializeOptionsForWasm(options = {}) {
  const clean = { ...options };
  if (clean.forbiddenText) {
    const list = Array.isArray(clean.forbiddenText) ? clean.forbiddenText : [clean.forbiddenText];
    clean.forbiddenText = list
      .map((item) => (item instanceof RegExp ? item.source : String(item)))
      .filter(Boolean);
  }
  if (clean.minTargetPx === true) clean.minTargetPx = 24;
  if (clean.minTargetPx === false) delete clean.minTargetPx;
  return clean;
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
      const report = callWasmJson(exports, 'audit_json', {
        snapshots: list,
        options: serializeOptionsForWasm(auditOptions),
      });
      report.durationMs = roundPx(performance.now() - t0);
      return report;
    },
    diff(before, after, diffOptions = {}) {
      const t0 = performance.now();
      const beforeList = !before ? [] : Array.isArray(before) ? before : [before];
      const afterList = !after ? [] : Array.isArray(after) ? after : [after];
      const report = callWasmJson(exports, 'diff_json', {
        before: beforeList,
        after: afterList,
        options: serializeOptionsForWasm(diffOptions),
      });
      report.durationMs = roundPx(performance.now() - t0);
      return report;
    },
  };
}
