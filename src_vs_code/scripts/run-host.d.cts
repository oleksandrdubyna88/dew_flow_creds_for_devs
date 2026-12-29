// The types of run-host.cjs, for its test (src/test/runHost.test.ts).
import type { Scope } from './lib/leftovers.cjs';

export declare const PASSED_MARKER: string;
export declare function editorEnv(home: string, env?: NodeJS.ProcessEnv): NodeJS.ProcessEnv;

export interface LaunchOptions {
  readonly vscodeExecutablePath?: string;
  readonly extensionDevelopmentPath: string;
  readonly extensionTestsPath: string;
  readonly launchArgs: readonly string[];
  readonly extensionTestsEnv: { readonly CREDS_HOST_HOME: string; readonly CREDS_HOST_USER_DATA: string; readonly CREDS_HOST_OUT: string };
}
export interface RunHostSeams {
  launch?: (options: LaunchOptions) => Promise<unknown>;
  missing?: (vscodeExecutablePath: string | undefined) => string | undefined;
  scope?: Scope;
  env?: NodeJS.ProcessEnv;
  platform?: string;
  log?: (line: string) => void;
  error?: (line: string) => void;
}
export declare function main(seams?: RunHostSeams): Promise<number>;
