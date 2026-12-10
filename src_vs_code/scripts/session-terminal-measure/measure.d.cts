// Types for `measure.cjs`: the pure parts of the session-terminal measuring tool (S0 of todo/PLAN_open_terminal_attaches_a_session.md).

export interface MeasureOptions {
  target?: string;
  label?: string;
  out?: string;
  code?: string;
  ssh?: string;
  remoteWsl?: string;
  wslFolder?: string;
  prepareOnly?: boolean;
  help?: boolean;
}

export interface Who {
  home?: string;
  user?: string;
  hostname?: string;
}

/** One case of the run: a terminal whose own process is `shellPath`, or a case that says why it cannot run. */
export interface MeasureCase {
  id: string;
  row: 'M2' | 'M3' | 'M4';
  title: string;
  shellPath?: string;
  shellArgs?: string[];
  expectCode?: number;
  ask?: boolean;
  skip?: string;
  // What the driver adds after it ran the case.
  closed?: boolean;
  code?: number;
  reason?: string;
  ms?: number;
  waitedMs?: number;
  exitStatusSeen?: { code: number | undefined; reason: string };
  createError?: string;
  seen?: string;
  argCheck?: string[];
}

export interface CaseContext {
  remote: 'wsl' | undefined;
  platform: string;
  target: string | undefined;
  sshProgram: string | undefined;
  nodeProgram: string | undefined;
  spaceDir: string | undefined;
}

export interface MeasureResults {
  label: string;
  startedAt: string;
  finishedAt?: string;
  host: Record<string, string>;
  cases: MeasureCase[];
  m5: Record<string, string>;
  notes: string[];
}

export const ARG_SAMPLES: readonly (readonly [string, string])[];
export const DISTRO: RegExp;
export const HELP: string;
export const LABEL: RegExp;
export const MARKER_COMMAND: string;
export const PROBE_CONFIG: string;
export const SAFE_OPTIONS: readonly string[];
export const SEEN_OPTIONS: readonly string[];
export const TARGET: RegExp;
export const UNRESOLVABLE_HOST: string;
export const WSL_WINDOWS_SSH: string;

export function argMismatches(expected: readonly (readonly [string, string])[], actual: unknown): string[];
export function buildCases(context: CaseContext): MeasureCase[];
export function cell(value: unknown): string;
export function codeMatch(one: MeasureCase): string;
export function editorArgs(options: MeasureOptions, extDir: string, workspace: string): string[];
export function editorCommand(options: MeasureOptions, args: string[], env: Record<string, string | undefined>, exists: (file: string) => boolean, platform: string): { target: string; args: string[] };
export function draftJson(results: MeasureResults, who: Who): string;
export function exitReasonName(reason: number | undefined): string;
export function restoredRefusal(results: MeasureResults, running: boolean): string | undefined;
export function isAbsolutePath(value: unknown, platform?: string): boolean;
export function manifestFor(kind: 'ui' | 'default'): Record<string, unknown>;
export function markerMatches(output: unknown, pid: number | string): boolean;
export function newResults(label: string, startedAt: string): MeasureResults;
export function outcomeText(one: MeasureCase): string;
export function parseArgs(argv: readonly string[]): MeasureOptions;
export function redact(text: unknown, who: Who | undefined): string;
export function render(results: MeasureResults, who: Who | undefined): string;
