// Types for `driver.cjs`: the measures, with the editor and the person passed in.
import type { MeasureResults } from './measure.cjs';

export interface FakeableTerminal {
  readonly exitStatus: { readonly code: number | undefined; readonly reason: number | undefined } | undefined;
  readonly shellIntegration?: {
    executeCommand(line: string): { read(): AsyncIterable<string> };
  };
  show(preserveFocus?: boolean): void;
  dispose(): void;
}

export interface MeasureVscode {
  readonly version: string;
  readonly env: { readonly remoteName: string | undefined };
  readonly window: {
    createTerminal(options: { name: string; shellPath?: string; shellArgs?: string[] }): FakeableTerminal;
    onDidCloseTerminal(listener: (terminal: FakeableTerminal) => void): { dispose(): void };
    onDidChangeTerminalShellIntegration?(listener: (event: { terminal: FakeableTerminal; shellIntegration: NonNullable<FakeableTerminal['shellIntegration']> }) => void): { dispose(): void };
  };
}

export interface MeasureDeps {
  vscode: MeasureVscode;
  ui: { tell(text: string): void; choose(question: string, options: string[]): Promise<string | undefined> };
  config: { label: string; target?: string; sshProgram?: string; nodeProgram?: string; spaceDir?: string; outBase: string };
  collection: { replace(name: string, value: string): void; delete?(name: string): void; description?: string };
  pid: number;
  extensionKind?: number | string;
  results?: MeasureResults;
  save(): Promise<void>;
  readFile?(file: string): string;
  removeFile?(file: string): void;
  clock?: { now(): number; sleep(ms: number): Promise<void> };
}

export const CASE_WAIT_MS: number;
export function runMeasure(deps: MeasureDeps): Promise<MeasureResults>;
export function recordRestored(deps: { ui: MeasureDeps['ui']; save(): Promise<void> }, results: MeasureResults): Promise<void>;
