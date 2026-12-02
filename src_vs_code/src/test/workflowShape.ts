import * as fs from 'node:fs';
import * as path from 'node:path';
import * as assert from 'node:assert/strict';

/**
 * Reading a workflow of this repository as text, for the tests that pin its wiring (`releaseSigning.test.ts`, `releaseExtension.test.ts`).
 *
 * <p>`src_vs_code` has no YAML parser and this adds none. A job is the lines under `  <name>:`, a step is the lines under `      - `, and a
 * comment line is dropped first, so a sentence that explains a rule can never satisfy it or break it. This is the ONE slicer of the two suites:
 * a second copy would be a second place to count indentation wrong.</p>
 */

const WORKFLOWS = path.join(__dirname, '..', '..', '..', '.github', 'workflows');

/** The file with LF endings and no comment lines. A Windows checkout may hold CRLF. */
export function readWorkflow(file = 'release.yml'): string {
  const text = fs.readFileSync(path.join(WORKFLOWS, file), 'utf8').replace(/\r\n/g, '\n');
  return text
    .split('\n')
    .filter((line) => !/^\s*#/.test(line))
    .join('\n');
}

/** Everything before `jobs:` — the workflow-level keys. */
export function header(text: string): string {
  const at = text.search(/^jobs:\s*$/m);
  assert.ok(at >= 0, 'the workflow has no `jobs:` key');
  return text.slice(0, at);
}

/** The jobs of the file: name → its text (the lines after its `  <name>:` line). */
export function jobsOf(text: string): Map<string, string> {
  const at = text.search(/^jobs:\s*$/m);
  assert.ok(at >= 0, 'the workflow has no `jobs:` key');
  const lines = text.slice(at).split('\n').slice(1);
  const jobs = new Map<string, string[]>();
  let current: string[] | undefined;
  for (const line of lines) {
    const head = /^  ([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (head) {
      current = [];
      jobs.set(head[1]!, current);
    } else if (current) {
      current.push(line);
    }
  }
  return new Map([...jobs].map(([name, body]) => [name, body.join('\n')]));
}

export function job(jobs: Map<string, string>, name: string): string {
  const body = jobs.get(name);
  assert.ok(body !== undefined, `the workflow has no job named ${name}; it has ${[...jobs.keys()].join(', ')}`);
  return body;
}

export interface Step {
  /** The step's lines, its keys re-indented to 8 spaces (the dash line included). */
  readonly text: string;
  readonly name: string | undefined;
  readonly uses: string | undefined;
}

/** The step-level key's value, or undefined. A `with:` key is 10 spaces deep and never matches. */
export function stepKey(step: string, key: string): string | undefined {
  return new RegExp(`^ {8}${key}:[ \\t]*(\\S.*)$`, 'm').exec(step)?.[1]?.trim();
}

export function stepsOf(jobText: string): Step[] {
  const at = jobText.search(/^ {4}steps:\s*$/m);
  assert.ok(at >= 0, 'the job has no steps');
  const parts = jobText
    .slice(at)
    .split('\n')
    .slice(1)
    .reduce<string[][]>((all, line) => {
      if (/^ {6}- /.test(line)) {
        all.push([line.replace(/^ {6}- /, '        ')]);
      } else if (all.length > 0) {
        all[all.length - 1]!.push(line);
      }
      return all;
    }, []);
  return parts.map((lines) => {
    const text = lines.join('\n');
    return { text, name: stepKey(text, 'name'), uses: stepKey(text, 'uses') };
  });
}

export function stepNamed(steps: Step[], name: string): Step {
  const found = steps.filter((s) => s.name === name);
  assert.equal(found.length, 1, `expected exactly one step named "${name}", found ${found.length}`);
  return found[0]!;
}

export function uploadsOf(steps: Step[]): Step[] {
  return steps.filter((s) => s.uses?.startsWith('actions/upload-artifact@'));
}

/** A key of the step's `with:` block (10 spaces deep). */
export function withKey(step: Step, key: string): string | undefined {
  return new RegExp(`^ {10}${key}:[ \\t]*(\\S.*)$`, 'm').exec(step.text)?.[1]?.trim();
}

/** A job-level scalar (4 spaces deep). */
export function jobKey(jobText: string, key: string): string | undefined {
  return new RegExp(`^ {4}${key}:[ \\t]*(\\S.*)$`, 'm').exec(jobText)?.[1]?.trim();
}

/** The job-level block under `key:` (children 6 spaces deep) as key → value. */
export function jobBlock(jobText: string, key: string): Record<string, string> {
  const lines = jobText.split('\n');
  const at = lines.findIndex((l) => l === `    ${key}:`);
  const out: Record<string, string> = {};
  if (at < 0) {
    return out;
  }
  for (const line of lines.slice(at + 1)) {
    const m = /^ {6}([A-Za-z0-9_-]+):[ \t]*(.*)$/.exec(line);
    if (!m) {
      break;
    }
    out[m[1]!] = m[2]!.trim();
  }
  return out;
}

/** The `- item` lines under a job-level `key:` with no inline value (items 6 spaces deep). */
export function blockListOf(jobText: string, key: string): string[] {
  const lines = jobText.split('\n');
  const at = lines.findIndex((l) => l === `    ${key}:`);
  if (at < 0) {
    return [];
  }
  const out: string[] = [];
  for (const line of lines.slice(at + 1)) {
    const m = /^ {6}- (\S+)\s*$/.exec(line);
    if (!m) {
      break;
    }
    out.push(m[1]!);
  }
  return out;
}

/** `needs:` as a list, whether written `a`, `[a, b]` or a block. */
export function needsOf(jobText: string): string[] {
  const inline = jobKey(jobText, 'needs');
  if (inline === undefined) {
    return blockListOf(jobText, 'needs');
  }
  return inline.replace(/^\[|\]$/g, '').split(',').map((s) => s.trim()).filter((s) => s.length > 0);
}

/** The workflow files of the repository, by name. */
export function workflowFiles(): string[] {
  return fs
    .readdirSync(WORKFLOWS)
    .filter((name) => name.endsWith('.yml'))
    .sort();
}

/** The lines of a block scalar that starts after `lines[at]`: the ones indented 10 spaces or more (blank lines included), dedented. */
function blockScalar(lines: string[], at: number): string {
  const body: string[] = [];
  for (const line of lines.slice(at + 1)) {
    if (line.trim() !== '' && !line.startsWith('          ')) {
      break;
    }
    body.push(line.slice(10));
  }
  return body.join('\n').replace(/\n+$/, '\n');
}

const RUN_LINE = /^ {8}run:[ \t]*(.*)$/;

/** The script of the step's `run:` (a block scalar or one line), dedented. Undefined when the step runs no script. */
export function runOf(step: Step): string | undefined {
  const lines = step.text.split('\n');
  const at = lines.findIndex((l) => RUN_LINE.test(l));
  if (at < 0) {
    return undefined;
  }
  const value = RUN_LINE.exec(lines[at]!)![1]!.trim();
  return /^[|>][-+]?$/.test(value) ? blockScalar(lines, at) : value;
}

/** The step's `env:` keys (10 spaces deep) as key → value. */
export function envOf(step: Step): Record<string, string> {
  const lines = step.text.split('\n');
  const at = lines.findIndex((l) => l === '        env:');
  const out: Record<string, string> = {};
  if (at < 0) {
    return out;
  }
  for (const line of lines.slice(at + 1)) {
    const m = /^ {10}([A-Za-z0-9_-]+):[ \t]*(.*)$/.exec(line);
    if (!m) {
      break;
    }
    out[m[1]!] = m[2]!.trim();
  }
  return out;
}
