// TypeScript declarations for spatial-check

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SpatialNode {
  id: string;
  parentId: string | null;
  tag: string;
  role: string | null;
  label: string;
  rect: Rect;
  viewportRect?: Rect;
  display: string;
  position: string;
  overflow: string;
  overflowX: string;
  overflowY: string;
  scrollWidth: number;
  clientWidth: number;
  scrollHeight: number;
  clientHeight: number;
  isLeaf: boolean;
  isInteractive: boolean;
  isPopover: boolean;
  isFloating: boolean;
  ignored: boolean;
  /** Where the element paints its text, or its box for controls and media, after clipping. */
  inkRect?: Rect | null;
  /** Axis on which content is cut on purpose: ellipsis (`x`), line clamp (`y`), clip-path (`both`). */
  clipIntent?: 'x' | 'y' | 'both' | null;
  /** The bounding box legitimately intersects siblings: float, sticky, or wrapped inline text. */
  allowsOverlap?: boolean;
  /** Wraps the whole page and cuts off what is too wide for the viewport. */
  isPageWrapper?: boolean;
  /** Placed or moved by a CSS transform, like the track of a slider. */
  isTransformed?: boolean;
  /** The element in front of this one's text, and how much of the text it hides. */
  occludedBy?: { id: string; coveredPx: number; textPx: number };
  /** The first word in this element's text that is split over several lines. */
  brokenWord?: { word: string; lines: number };
  /** A section without height because its content is missing. */
  isCollapsed?: boolean;
  peerGroup: string | null;
  gridRow: number | null;
  gridCol: number | null;
  gridRowTrackPx: number | null;
  textSnippet: string;
}

export interface SpatialSnapshot {
  viewportId: string;
  viewportWidthPx: number;
  viewportHeightPx: number;
  url?: string;
  /** `occludedBy` was measured, so its absence means that the text is visible. */
  measuresHiddenText?: boolean;
  nodes: SpatialNode[];
}

export type AuditFindingKind =
  | 'HORIZONTAL_OVERFLOW'
  | 'UNINTENDED_OVERLAP'
  | 'CONTAINER_CLIP'
  | 'POPOVER_CLIP'
  | 'GRID_ROW_CRUSH'
  | 'PEER_ASYMMETRY'
  | 'TARGET_TOO_SMALL'
  | 'FORBIDDEN_TEXT'
  | 'TEXT_OCCLUDED'
  | 'BROKEN_WORD'
  | 'SECTION_COLLAPSE';

export type DiffFindingKind =
  | 'OVERLAP'
  | 'GAP_COLLAPSE'
  | 'ALIGNMENT_DRIFT'
  | 'CONTAINER_CLIP'
  | 'GRID_ROW_CRUSH'
  | 'PEER_ASYMMETRY'
  | 'BREAKPOINT_OVERFLOW'
  | 'SECTION_COLLAPSE';

export type FindingKind = AuditFindingKind | DiffFindingKind;

export type Severity = 'error' | 'warning';
export type RuleSetting = boolean | Severity;

export interface Finding {
  kind: FindingKind;
  severity: Severity;
  viewportId: string;
  nodeId: string;
  secondaryNodeId?: string;
  message: string;
  metrics: Record<string, number | string | boolean | null>;
}

export interface SpatialReport {
  ok: boolean;
  mode: 'audit' | 'diff';
  durationMs: number;
  viewportsChecked: string[];
  findings: Finding[];
}

export interface AuditOptions {
  tolerancePx?: number;
  overlapFloorPx?: number;
  clipTolPx?: number;
  noiseFloorPx?: number;
  peerAsymmetryPx?: number;
  hiddenTextPx?: number;
  minTargetPx?: number | boolean | null;
  forbiddenText?: Array<RegExp | string | { pattern: string; flags?: string }> | RegExp | string | null;
  /** Kinds to check, or per kind: on, off, or on with this severity. */
  rules?: FindingKind[] | Partial<Record<FindingKind, RuleSetting>> | null;
  ignoreIds?: string[] | null;
}

export interface DiffOptions {
  proximityMaxPx?: number;
  perpOverlapMin?: number;
  alignBeforeTolPx?: number;
  alignMaxDistPx?: number;
  noiseFloorPx?: number;
  overlapFloorPx?: number;
  gapMinBeforePx?: number;
  minGapPx?: number;
  gapCollapseRatio?: number;
  tolerancePx?: number;
  clipTolPx?: number;
  peerAsymmetryPx?: number;
  hiddenTextPx?: number;
  rules?: DiffFindingKind[] | Partial<Record<DiffFindingKind, RuleSetting>> | null;
  ignoreIds?: string[] | null;
}

export interface ProbeOptions {
  viewportId?: string;
  viewportWidthPx?: number;
  viewportHeightPx?: number;
  rootSelector?: string;
  ignoreSelectors?: string[];
  idAttributes?: string[];
  maxTextLength?: number;
  forbiddenText?: string[];
}

export interface ViewportSpec {
  id?: string;
  width: number;
  height?: number;
}

export interface CaptureOptions {
  viewports?: Array<number | ViewportSpec>;
  height?: number;
  rootSelector?: string;
  ignoreSelectors?: string[];
  /** Attributes that name an element in findings, most preferred first. Default: `data-testid`, `id`. */
  idAttributes?: string[];
  /** Runs at each viewport after the resize and before measuring, e.g. to close a phone-only banner. */
  beforeCapture?: (page: any, viewport: Required<ViewportSpec>) => Promise<void> | void;
}

export interface AuditPageOptions extends CaptureOptions, AuditOptions {}

export interface JourneyStep {
  name: string;
  act?: (page: unknown) => Promise<void> | void;
  diffFromPrev?: boolean;
  rules?: AuditOptions & DiffOptions;
}

export interface JourneyOptions extends CaptureOptions {
  steps: JourneyStep[];
  rules?: AuditOptions & DiffOptions;
}

export interface JourneyStepResult {
  name: string;
  ok: boolean;
  snapshots: SpatialSnapshot[];
  audit: SpatialReport;
  diff?: SpatialReport;
  mismatches?: string[];
  failures?: RecordedFailure[];
}

export interface JourneyResult {
  ok: boolean;
  steps: JourneyStepResult[];
  totalFindings: number;
  durationMs: number;
}

/** A failure observed live that cannot be recomputed from snapshots (semantic assertion, action). */
export interface RecordedFailure {
  kind: string;
  message: string;
}

export interface RecordingBundle {
  name?: string;
  url?: string;
  createdAt?: string;
  rules?: AuditOptions & DiffOptions;
  snapshots?: SpatialSnapshot[];
  steps?: Array<{
    name: string;
    snapshots: SpatialSnapshot[];
    diffFromPrev?: boolean;
    rules?: AuditOptions;
    diffRules?: DiffFindingKind[];
    failures?: RecordedFailure[];
  }>;
}

export interface SaveRecordingResult {
  dir: string;
  manifestPath: string;
  blobCount: number;
  stepCount: number;
  manifest: Record<string, unknown>;
}

export interface ReplayResult {
  ok: boolean;
  name: string;
  dir: string;
  verifiedBlobs: number;
  totalFindings: number;
  totalFailures: number;
  durationMs: number;
  steps: JourneyStepResult[];
}

export const DEFAULT_AUDIT_OPTIONS: Readonly<Required<AuditOptions>>;
export const DEFAULT_DIFF_OPTIONS: Readonly<Required<DiffOptions>>;

export function audit(snapshots: SpatialSnapshot | SpatialSnapshot[], options?: AuditOptions): SpatialReport;
export function diff(
  before: SpatialSnapshot | SpatialSnapshot[],
  after: SpatialSnapshot | SpatialSnapshot[],
  options?: DiffOptions,
): SpatialReport;

export function saveRecording(dir: string, journey: RecordingBundle | SpatialSnapshot[]): SaveRecordingResult;
export function replayRecording(dir: string, options?: AuditOptions & DiffOptions): ReplayResult;
export const record: typeof saveRecording;
export const replay: typeof replayRecording;

export interface HtmlReportOptions {
  snapshots?: SpatialSnapshot | SpatialSnapshot[];
  title?: string;
  maxWireframeNodes?: number;
}

export interface JunitReportOptions {
  suiteName?: string;
}

export interface SarifReportOptions {
  artifactUri?: string;
  toolName?: string;
}

export const SPATIAL_SARIF_RULES: ReadonlyArray<Record<string, unknown>>;

export function formatReport(report: SpatialReport): string;
/** Details for every failing step of a replayed recording. */
export function formatReplayFailures(result: ReplayResult): string;
export function formatCompactForAgent(report: SpatialReport, maxFindings?: number): string;
export function formatHtmlReport(report: SpatialReport | ReplayResult | JourneyResult, options?: HtmlReportOptions): string;
export function formatJunitXml(report: SpatialReport | ReplayResult | JourneyResult, options?: JunitReportOptions): string;
export function formatSarif(report: SpatialReport | ReplayResult | JourneyResult, options?: SarifReportOptions): string;

export function captureDomSnapshot(options?: ProbeOptions): SpatialSnapshot;
export function capture(page: unknown, options?: CaptureOptions): Promise<SpatialSnapshot[]>;
export function auditPage(page: unknown, options?: AuditPageOptions): Promise<SpatialReport>;
export function runJourney(page: unknown, options: JourneyOptions): Promise<JourneyResult>;

export interface SpatialMatcherResult {
  pass: boolean;
  message: () => string;
}

export const spatialMatchers: {
  toPassSpatialAudit(received: unknown, options?: AuditPageOptions): Promise<SpatialMatcherResult>;
  toHaveNoSpatialRegressions(received: SpatialReport): SpatialMatcherResult;
  toPassAllSteps(received: JourneyResult): SpatialMatcherResult;
};

export interface WasmEngine {
  isWasm: boolean;
  wasmPath: string | null;
  audit(snapshots: SpatialSnapshot | SpatialSnapshot[], options?: AuditOptions): SpatialReport;
  diff(
    before: SpatialSnapshot | SpatialSnapshot[],
    after: SpatialSnapshot | SpatialSnapshot[],
    options?: DiffOptions,
  ): SpatialReport;
}

export function loadWasmEngine(options?: {
  wasmPath?: string;
  fallbackToJs?: boolean;
}): Promise<WasmEngine>;

export function loadPlaywright(): Promise<{ chromium: unknown; module: unknown }>;
export function launchChromium(options?: Record<string, unknown>): Promise<unknown>;
export function runCli(
  argv: string[],
  io?: { stdout?: NodeJS.WritableStream; stderr?: NodeJS.WritableStream },
): Promise<number | null>;
export function startMcpServer(
  input?: NodeJS.ReadableStream,
  output?: NodeJS.WritableStream,
): { handler: { handleMessage(msg: unknown): Promise<unknown>; close(): Promise<void> }; shutdown(): void };
