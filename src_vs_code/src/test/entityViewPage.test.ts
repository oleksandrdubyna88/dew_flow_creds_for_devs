import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  EntityViewOptions,
  copyValueFor,
  renderEntityViewHtml,
  snippetAnswer,
} from '../entityViewPage';
import { copiedLineOf } from '../remoteLaunch';
import { EntityMetadata } from '../types';
import { NAME_REFUSAL } from '../commandName';

/**
 * The read-only viewer's markup.
 *
 * <p>These are layout assertions, which is unusual and deliberate. The viewer grew a second column
 * in 0.77.0 for the "Read this from code" panel and kept the body width it had chosen when it was
 * one column, so both columns rendered at roughly half the old width and a config body wrapped
 * mid-word. Nothing could see that: the page was built inside a `vscode`-importing module, so no
 * test could reach it, and the defect survived until somebody looked at a screenshot.</p>
 *
 * <p>So what is pinned here is not pixels but two RELATIONS that carry the intent — the viewer is
 * at least as wide as the form it mirrors, and the page's one whole-entity action is reachable
 * before the long content rather than after it. Both survive restyling; a hard-coded pixel count
 * would not, and would be deleted the first time it got in the way.</p>
 */

function metadata(overrides: Partial<EntityMetadata> = {}): EntityMetadata {
  return { id: 'e1', name: 'conf1', ...overrides } as EntityMetadata;
}

function options(overrides: Partial<EntityViewOptions> = {}): EntityViewOptions {
  return {
    details: metadata(),
    /** The caller always reads it with storage; an entry with no link reads as `local`. */
    sshCopy: copiedLineOf(overrides.details ?? metadata(), () => undefined),
    hasPassword: false,
    hasPrivateKey: false,
    hasVpnConfig: false,
    hasDbConnection: false,
    dbPortIsDefault: false,
    dbHasPassword: false,
    hasAttachment: false,
    history: [],
    resolveSecret: async () => undefined,
    copyAllText: async () => '',
    saveVpnConfig: async () => {},
    saveAttachment: async () => {},
    setEnv: async () => true,
    checkEnv: () => {},
    ...overrides,
  } as EntityViewOptions;
}




// ---------- `{name}` in a terminal command (parent PLAN_terminal_folder_run.md §1, story S2) ----------

/** A terminal entry named `name` whose one argument row holds `{name}`. */
function named(name: string): EntityViewOptions {
  return options({ details: metadata({ name, isTerminal: true, command: 'tmux attach', commandArgs: [{ value: '-t {name}' }] }) });
}

test('the_viewer_copies_the_line_or_the_template_and_the_reason', async () => {
  const fine = named('alert');
  const refused = named('a b');

  assert.equal(await copyValueFor(fine, 'fullCommand'), 'tmux attach -t alert');
  assert.equal(await copyValueFor(refused, 'fullCommand'), 'tmux attach -t {name}');
  assert.equal(await copyValueFor(fine, 'commandRefusal'), undefined);
  assert.equal(await copyValueFor(refused, 'commandRefusal'), NAME_REFUSAL);
});

test('the answer to a language change carries the last line under the code, and the page writes it (#611)', () => {
  const config = options({ details: { id: 'c1', name: 'app', isConfig: true } as EntityMetadata });
  const depth = (language: string): unknown => snippetAnswer(config, `${language}|`).depth;
  assert.match(String(depth('csharp')), /configuration system/);
  assert.match(String(depth('python')), /hands you the parsed document/);
  const page = renderEntityViewHtml(config);
  for (const id of ['snippetWhere', 'snippetDoes', 'snippetDepth']) {
    assert.ok(page.includes(`id="${id}"`) && page.includes(`${id}: msg.${id.slice(7).toLowerCase()}`), `${id} is on the page and is written from its own field`);
  }
});
