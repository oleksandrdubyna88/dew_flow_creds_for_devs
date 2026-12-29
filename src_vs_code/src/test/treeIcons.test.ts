import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadWithVscode } from './vscodeStub';
import { TreeNode } from '../types';

/**
 * What a tree row looks like (audit A3).
 *
 * <p>Two guarantees, one of them security.</p>
 *
 * <p><b>The tooltip must not render markdown it did not write.</b> An entity's name, host, key
 * path and notes can arrive from another person through an accepted share, so a tooltip built
 * with `appendMarkdown` would let a sender embed a link, an image that phones home when the row
 * is hovered, or a command URI. `appendText` escapes every metacharacter and `isTrusted` stays
 * false; the tests below assert the escaping actually happened rather than that the right method
 * was called.</p>
 *
 * <p><b>Every entity kind has an icon.</b> The switch has no `default` on purpose (audit A4), so
 * a kind added to `ENTITY_KINDS` without one is a compile error rather than a padlock that
 * silently stands in for the new type. A compile error is invisible to a test, so what is
 * checked here is the other half: that the mapping is total today, and that no two kinds
 * accidentally share the icon that makes them tellable apart.</p>
 */

type Icons = typeof import('../treeIcons');

interface Markdown {
  value: string;
  isTrusted: boolean;
  supportThemeIcons: boolean;
  appendedAsMarkdown: string[];
}

interface World {
  mod: Icons;
  /** Every MarkdownString built during the test. */
  markdowns: Markdown[];
}

function world(): World {
  const w: World = { mod: undefined as never, markdowns: [] };

  class StubMarkdownString implements Markdown {
    value = '';
    isTrusted = false;
    supportThemeIcons = true;
    readonly appendedAsMarkdown: string[] = [];

    constructor() {
      w.markdowns.push(this);
    }

    /** Escapes, as VS Code's does — that escaping is what the test is about. */
    appendText(text: string): this {
      this.value += text.replace(/[\\`*_{}[\]()#+\-.!|<>]/g, (c) => `\\${c}`);
      return this;
    }

    appendMarkdown(text: string): this {
      this.appendedAsMarkdown.push(text);
      this.value += text;
      return this;
    }
  }

  w.mod = loadWithVscode<Icons>('../treeIcons', {
    ThemeColor: class {
      constructor(readonly id: string) {}
    },
    ThemeIcon: class {
      constructor(
        readonly id: string,
        readonly color?: { id: string },
      ) {}
    },
    MarkdownString: StubMarkdownString,
  });
  return w;
}

const node = (name: string, details: Record<string, unknown> = {}): TreeNode =>
  ({ id: 'e1', name, type: 'entity', details: { id: 'e1', name, ...details } }) as unknown as TreeNode;

test('a shared entity’s NOTES cannot embed an image that phones home on hover', () => {
  // The worst version: `![](https://attacker/…)` fetches on render, so merely hovering the row
  // would tell a sender that a recipient still holds their entry — and from which IP.
  const w = world();

  w.mod.buildTooltip(node('prod', { notes: '![x](https://attacker.example/beacon.png)' }));

  assert.deepEqual(w.markdowns[0].appendedAsMarkdown, []);
  assert.ok(!w.markdowns[0].value.includes('![x]('), w.markdowns[0].value);
});



