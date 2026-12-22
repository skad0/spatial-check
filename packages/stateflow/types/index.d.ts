import type { AuditFindingKind, DiffFindingKind, SpatialReport, SpatialSnapshot } from '@spatial-check/core';

export interface SemanticNode {
  id?: string;
  /** Nearest enclosing semantic node. Lets `menu ["Edit"]` require the item inside the menu. */
  parentId?: string | null;
  role?: string | null;
  name?: string;
  label?: string;
  text?: string;
  visible?: boolean;
}

export interface DriverCapabilities {
  platform: 'web' | 'electron' | 'android' | 'ios' | 'macos' | 'windows';
  supportsViewportResize: boolean;
  supportsHover: boolean;
  supportsTouchTap: boolean;
  geometryTier: 'tier1-bounds' | 'tier2-full-layout';
  supportedAuditRules: AuditFindingKind[];
}

export interface ActionStep {
  kind: 'action' | 'use' | 'hook';
  verbs?: string[];
  verb?: string;
  target?: Record<string, unknown>;
  value?: unknown;
  key?: string;
  url?: string;
  direction?: string;
  durationMs?: number;
  setup?: string;
  hook?: string;
  args?: Record<string, unknown>;
}

export interface AppDriver {
  readonly capabilities: DriverCapabilities;
  start(): Promise<void>;
  stop(): Promise<void>;
  /**
   * Resize the app. With it, the runner repeats the whole plan at each viewport width; without it, every
   * state is observed at all widths through `observeGeometry(viewports)`.
   */
  setViewport?(width: number): Promise<void>;
  reset(entryUrlOrDeepLink?: string): Promise<void>;
  perform(step: ActionStep, hooks?: Record<string, Function>): Promise<void>;
  observeSemantics(): Promise<SemanticNode[]>;
  observeGeometry(viewports?: number[]): Promise<SpatialSnapshot[]>;
  screenshot(outPath: string): Promise<string>;
}

export interface StateGraphIR {
  irVersion: 1;
  app: string;
  sourceFile?: string;
  baseUrl: string | null;
  viewports: number[];
  always: {
    layoutRules: AuditFindingKind[];
    minTargetPx: number | null;
    forbiddenText: Array<{ pattern?: string; flags?: string; literal?: string }>;
  };
  aliases: Record<string, unknown>;
  setups: Record<string, ActionStep[]>;
  entryStates: string[];
  states: Record<string, {
    name: string;
    line?: number;
    entry: ActionStep[];
    assertions: Array<{ kind: 'see'; negated: boolean; target: Record<string, unknown> }>;
    assertionLines?: number[];
    diffRules: DiffFindingKind[];
    captureScreenshot: boolean;
  }>;
  transitions: Array<{
    id: string;
    from: string;
    to: string;
    variant: string;
    multiInput: boolean;
    steps: ActionStep[];
    line?: number;
  }>;
  flows: Array<{ name: string; states: string[] }>;
  validation?: { valid: boolean; errors: string[]; warnings: string[] };
}

export function parseStateflow(source: string, options?: { expandVerbCombos?: boolean; baseDir?: string }): StateGraphIR;
export function parseStateflowFile(filePath: string, options?: { expandVerbCombos?: boolean }): StateGraphIR;
export function exportMermaid(ir: StateGraphIR): string;
export function runStateflow(
  irOrSource: StateGraphIR | string,
  driver: AppDriver,
  options?: {
    strategy?: 'smart' | 'all-paths' | 'explicit' | 'fuzz';
    flowName?: string;
    steps?: number;
    seed?: number;
    shrink?: boolean;
    screenshots?: boolean;
    screenshotDir?: string;
    recordDir?: string;
    /** Overrides the spec's `@` viewports. */
    viewports?: number[];
    /** How long `see` / `not see` may take to become true (default 3000). */
    assertTimeoutMs?: number;
    hooks?: Record<string, Function>;
  },
): Promise<{
  ok: boolean;
  app: string;
  strategy: string;
  platform: string;
  geometryTier: string;
  totalGeometryFindings: number;
  totalSemanticFailures: number;
  /** Actions that could not be performed. Their target states were not reached. */
  totalActionFailures: number;
  screenshotsCaptured: number;
  durationMs: number;
  runs: Array<{ name: string; viewport?: number; ok: boolean; steps: Array<{ state: string; ok: boolean; audit: SpatialReport; actionError?: { kind: 'ACTION_FAILED'; message: string; action: string; line?: number } }> }>;
}>;
export interface StateflowHtmlReportOptions {
  ir?: StateGraphIR;
  title?: string;
  embedScreenshots?: boolean;
  maxScreenshotBytes?: number;
}

export interface StateflowJunitOptions {
  suiteName?: string;
}

export interface StateflowSarifOptions {
  ir?: StateGraphIR;
  specPath?: string;
  artifactUri?: string;
  toolName?: string;
}

export const STATEFLOW_SEMANTIC_SARIF_RULES: ReadonlyArray<Record<string, unknown>>;

export function formatStateflowReport(result: unknown): string;
export function formatStateflowCompact(result: unknown, maxFailures?: number): string;
export function formatStateflowHtmlReport(result: unknown, options?: StateflowHtmlReportOptions): string;
export function formatStateflowJunitXml(result: unknown, options?: StateflowJunitOptions): string;
export function formatStateflowSarif(result: unknown, options?: StateflowSarifOptions): string;
