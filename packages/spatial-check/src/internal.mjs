// Helpers shared by the CLIs, MCP servers and reporters of @spatial-check/core and
// @spatial-check/stateflow. Not a public API: it may change in any release.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const SARIF_SCHEMA_URI = 'https://json.schemastore.org/sarif-2.1.0.json';
export const SARIF_VERSION = '2.1.0';
export const INFORMATION_URI = 'https://github.com/skad0/spatial-check';

/** True when the module at `metaUrl` is the script being run, also through a symlinked bin. */
export function isDirectEntry(metaUrl) {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(metaUrl));
  } catch {
    return metaUrl === pathToFileURL(process.argv[1]).href;
  }
}

export function writeReportFile(filePath, content) {
  const resolved = path.resolve(filePath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  fs.writeFileSync(resolved, content, 'utf8');
}

export function finiteNum(n, fallback = 0) {
  return typeof n === 'number' && Number.isFinite(n) ? n : fallback;
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/`/g, '&#96;');
}

const INVALID_XML_CHARS_RE = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F\uFFFE\uFFFF]/g;

export function escapeXml(value) {
  return String(value ?? '')
    .replace(INVALID_XML_CHARS_RE, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function escapeXmlAttr(value) {
  return escapeXml(String(value ?? '').replace(/[\r\n\t]+/g, ' '));
}

export function formatSeconds(ms) {
  const n = typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 ? ms : 0;
  return (n / 1000).toFixed(3);
}

export function formatMetricsSuffix(metrics) {
  if (!metrics || typeof metrics !== 'object') return '';
  const entries = Object.entries(metrics).filter(([, v]) => v !== undefined && v !== null);
  if (entries.length === 0) return '';
  return ` (${entries.map(([k, v]) => `${k}=${v}`).join(', ')})`;
}

/** Repo-relative POSIX path when possible, which GitHub Code Scanning needs to place annotations. */
export function normalizeArtifactUri(rawUri, fallback) {
  if (!rawUri || typeof rawUri !== 'string') return fallback;
  const trimmed = rawUri.trim();
  if (!trimmed) return fallback;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  // Convert absolute paths inside cwd to clean repo-relative POSIX URIs for GitHub Code Scanning
  try {
    const abs = path.isAbsolute(trimmed) ? trimmed : path.resolve(trimmed);
    const rel = path.relative(process.cwd(), abs);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
      return rel.split(path.sep).join('/');
    }
  } catch {
    // fall back to posix-normalized raw string
  }
  return trimmed.replace(/\\/g, '/').replace(/^\/+/, '') || fallback;
}

/** Stable SHA-256 over the parts that identify a finding. */
export function computeSarifFingerprint(parts) {
  const canonical = parts.map((p) => String(p ?? '')).join('\0');
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

/** Version of the package that owns the module at `metaUrl` (a file directly inside `src/`). */
export function readPackageVersion(metaUrl) {
  return JSON.parse(fs.readFileSync(new URL('../package.json', metaUrl), 'utf8')).version;
}
