// spatial-check: zero-dependency geometry-first visual verification engine.

export { audit, DEFAULT_AUDIT_OPTIONS } from './audit.mjs';
export { diff, DEFAULT_DIFF_OPTIONS } from './diff.mjs';
export { saveRecording, replayRecording, record, replay } from './recordings.mjs';
export { formatReport, formatCompactForAgent, formatReplayFailures } from './format.mjs';
export { formatHtmlReport } from './html.mjs';
export { formatJunitXml } from './junit.mjs';
export { formatSarif, SPATIAL_SARIF_RULES } from './sarif.mjs';
export { captureDomSnapshot } from './probe.mjs';
export { loadWasmEngine } from './wasm.mjs';
