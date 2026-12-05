// Types for `start.cjs`: the run-folder writer of the session-terminal measuring tool.
import type { MeasureOptions } from './measure.cjs';

export interface RunConfig {
  label: string;
  runDir: string;
  outBase: string;
  target: string | undefined;
  sshProgram: string | undefined;
  nodeProgram: string;
  spaceDir: string;
}

export function labelOf(options: MeasureOptions): string;
export function sshProgramOf(options: MeasureOptions, exists: (file: string) => boolean): string | undefined;
export function prepare(options: MeasureOptions, here: string, stamp: string): { config: RunConfig; extDir: string; runDir: string };
