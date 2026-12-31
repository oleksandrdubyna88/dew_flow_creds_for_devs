import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { formPageScript } from '../entityFormScript';
import { EntityMetadata } from '../types';

/**
 * The values that cross from the host into the form's page script (audit A3).
 *
 * <p>`webviewHtml.test.ts` already PARSES this script for every kind, which covers the trap
 * that motivated it — a backtick inside a CSS comment ending the template. What it does not
 * cover is the three host values interpolated into it, and those are the only way anything
 * from a vault reaches the page as CODE rather than as text.</p>
 *
 * <p>That makes one case worth checking explicitly: `JSON.stringify` escapes quotes but NOT
 * `&lt;/script&gt;`, so a stored value containing that sequence closes the inline script tag
 * early and everything after it is parsed as markup. The values here come from a SYNCED
 * vault — a colleague's entity, or a restored backup — so "our own user typed it" is not an
 * argument. The tests below record what this module actually does with such a value.</p>
 */

const NONCE = 'test-nonce-value';

const entity = (extra: Partial<EntityMetadata>): EntityMetadata =>
  ({ id: 'e1', name: 'x', kind: 'ssh', ...extra }) as unknown as EntityMetadata;

/** The `const INITIAL_X = …;` literal the script starts from. */
function literal(script: string, name: string): string {
  const found = new RegExp(`const ${name} = (.*);`).exec(script);
  assert.ok(found !== null, `${name} is not declared in the script`);
  return found[1];
}

test('stored command arguments arrive as data the page can edit', () => {
  const script = formPageScript(
    NONCE,
    entity({ commandArgs: [{ name: '--region', value: 'eu-west-1' }] } as Partial<EntityMetadata>),
  );

  assert.deepEqual(JSON.parse(literal(script, 'INITIAL_ARGS')), [
    { name: '--region', value: 'eu-west-1' },
  ]);
});

test('a DISABLED forward stays disabled — it is a saved rule, not a deleted one', () => {
  const script = formPageScript(
    NONCE,
    entity({
      portForwards: [
        { kind: 'local', bindPort: 1, host: 'h', hostPort: 2, disabled: true },
        { kind: 'local', bindPort: 3, host: 'h', hostPort: 4 },
      ],
    } as Partial<EntityMetadata>),
  );

  const parsed = JSON.parse(literal(script, 'INITIAL_FORWARDS')) as { disabled: boolean }[];
  assert.deepEqual(parsed.map((f) => f.disabled), [true, false]);
});

test('a stored value containing </script> does not end the inline script tag', () => {
  // The one that is not obvious: JSON.stringify escapes quotes and backslashes but leaves
  // `</script>` alone, and an HTML parser ends a script element at that sequence REGARDLESS of
  // the JavaScript context it appears in. The value comes from a synced vault, so it is not
  // necessarily this person's own text.
  const script = formPageScript(
    NONCE,
    entity({
      commandArgs: [{ name: 'x', value: '</script><img src=x onerror=alert(1)>' }],
    } as Partial<EntityMetadata>),
  );

  const body = script.slice(script.indexOf('>') + 1);
  const endsAt = body.indexOf('</script>');
  assert.equal(
    body.slice(endsAt + '</script>'.length).trim(),
    '',
    'markup after the first </script> means the tag was closed early:\n' + body.slice(endsAt, endsAt + 200),
  );
});

test('a_redis_that_must_have_tls_still_must_after_a_field_of_it_was_edited', () => {
  const script = formPageScript(NONCE, entity({ kind: 'db' }));
  const between = (from: string, to: string): string => script.slice(script.indexOf(from), script.indexOf(to));
  const parts = `${between('  function cleanHostValue(', '  function collapseDoubleScheme(')}${between('  function decodedOr(', '  function syncPartsFromString(')}`;
  const rebuilt = (stored: string): string =>
    runInNewContext(`${parts}; buildConn('redis', { host: 'h', port: '6380', database: '', user: '', password: 'pw' })`, { val: () => stored }) as string;
  for (const stored of ['rediss://:pw@h', 'redis://:pw@h?tls=true', 'redis://:pw@h/0?db=1&TLS=true', 'redis://:pw@h?%74ls=true', 'redis://:pw@h?tls=%74rue', 'redis://:pw@h?tls=true#a']) {
    assert.equal(rebuilt(stored), 'rediss://:pw@h:6380', stored);
  }
  assert.equal(rebuilt('redis://:pw@h?tls=trueish'), 'redis://:pw@h:6380');
  assert.equal(rebuilt('redis://:a&tls=true&b@h'), 'redis://:pw@h:6380', 'a password is no option');
  const fields: Record<string, string> = { dbType: 'redis', host: ' h ', password: ' pw ' };
  const read = runInNewContext(`const dbPartIds = { host: 'host', password: 'password' }; ${parts}; dbPartValues()`, { val: (id: string) => fields[id] ?? '' }) as Record<string, string>;
  assert.deepEqual([read.host, read.password], ['h', ' pw '], 'the spaces of a password stay');
});
