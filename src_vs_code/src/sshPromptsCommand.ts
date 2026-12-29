import * as vscode from 'vscode';
import { detailedNode } from './commandTargets';
import { NO_PAUSED_PROMPTS, promptsResumedNotice } from './sshAgentTexts';
import type { PausedKey } from './sshPromptPauses';

/**
 * *Resume SSH Agent Prompts* (#260, coai code round finding 1): the way back that outlives the pause notice. A closed
 * notice must not leave a key whose prompts only ten quiet minutes can bring back while something — an autofetch, a
 * loop — keeps asking and so keeps the pause alive. `credSshManager.resumeAgentPrompts`, registered by `wireSshAgent`: in the Command
 * Palette, and on a paused key's row (`:promptspaused`).
 */

/** What the command needs of the agent. */
export interface PromptsAgent {
  pausedKeys(): PausedKey[];
  resumePrompts(entityId: string): boolean;
}

/**
 * Resumes the key the command is for — the row it was run from, else the one paused key, else the one picked among
 * several — and tells the person. `false` when nothing was resumed: none paused (said), or the pick was closed (silent).
 */
export async function resumeAgentPrompts(agent: PromptsAgent, target: unknown): Promise<boolean> {
  const key = await keyFor(agent, target);
  if (key === undefined) {
    return false;
  }
  const resumed = agent.resumePrompts(key.entityId);
  void vscode.window.showInformationMessage(resumed ? promptsResumedNotice(key.name) : NO_PAUSED_PROMPTS);
  return resumed;
}

/** The row's key; from the palette the one paused key or a pick. `undefined`: nothing to do (and, if none paused, said). */
async function keyFor(agent: PromptsAgent, target: unknown): Promise<PausedKey | undefined> {
  const row = detailedNode(target);
  if (row !== undefined) {
    return { entityId: row.node.id, name: row.node.name };
  }
  const paused = agent.pausedKeys();
  if (paused.length === 0) {
    void vscode.window.showInformationMessage(NO_PAUSED_PROMPTS);
    return undefined;
  }
  return paused.length === 1 ? paused[0] : pickPaused(paused);
}

async function pickPaused(paused: PausedKey[]): Promise<PausedKey | undefined> {
  const picked = await vscode.window.showQuickPick(
    paused.map((key) => ({ label: key.name, key })),
    { placeHolder: 'Which key should ask again?' },
  );
  return picked?.key;
}
