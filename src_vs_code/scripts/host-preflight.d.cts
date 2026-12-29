// The types of host-preflight.cjs, for its test (src/test/hostPreflight.test.ts).
export declare const DOWNLOAD_ATTEMPTS: number;
export declare const DOWNLOAD_WAITS_MS: readonly number[];
export declare const DOWNLOAD_WALL_MS: number;

export interface PreflightArgs {
  readonly vsix?: string;
  readonly exportEnv?: string;
  readonly vscodeVersion?: string;
  readonly error?: string;
}
export declare function parseArgs(argv: readonly string[]): PreflightArgs;
export declare function displaySocket(display: string): { socket?: string; network?: true; unsupported?: true };

export interface CommandResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}
export interface TestElectronSeam {
  downloadAndUnzipVSCode(options: Record<string, unknown>): Promise<string>;
  resolveCliArgsFromVSCodeExecutablePath(path: string, options?: Record<string, unknown>): string[];
}
export interface PreflightSeams {
  argv?: readonly string[];
  importTestElectron?: () => Promise<TestElectronSeam>;
  exists?: (path: string) => boolean;
  nonEmpty?: (path: string) => boolean;
  socketAnswers?: (path: string) => Promise<string | undefined>;
  executable?: (path: string) => void;
  run?: (file: string, args: readonly string[], options: { env: NodeJS.ProcessEnv }) => Promise<CommandResult>;
  sleep?: (ms: number) => Promise<void>;
  makeTemp?: () => string;
  removeTemp?: (folder: string) => void;
  appendEnv?: (file: string, line: string) => void;
  root?: string;
  manifest?: () => { publisher: string; name: string; version: string; main?: string };
  env?: NodeJS.ProcessEnv;
  platform?: string;
  waits?: readonly number[];
  wallMs?: number;
  log?: (line: string) => void;
  error?: (line: string) => void;
}
export declare function preflight(seams?: PreflightSeams): Promise<number>;
