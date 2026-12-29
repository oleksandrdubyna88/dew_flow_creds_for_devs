import assert from 'node:assert/strict';
import { test } from 'node:test';
import { siteUrlToOpen } from '../siteUrl';


function refused(raw: string): string {
  const result = siteUrlToOpen(raw);
  assert.equal(result.ok, false, `${raw} must not open`);
  return result.ok ? '' : result.reason;
}

test('every other scheme is refused BY NAME — a stored URL is untrusted input', () => {
  for (const [raw, scheme] of [
    ['file:///etc/passwd', 'file:'],
    ['vscode://settings/foo', 'vscode:'],
    ['command:workbench.action.terminal.new', 'command:'],
    ['javascript:alert(1)', 'javascript:'],
    ['data:text/html,<script>1</script>', 'data:'],
    ['ftp://files.example.com', 'ftp:'],
    ['JAVASCRIPT:alert(1)', 'javascript:'],
  ]) {
    // A substring, not a RegExp built from the table: the `.` in an address is not a wildcard here.
    assert.ok(refused(raw).includes(`"${scheme}"`), `${raw}: ${refused(raw)}`);
  }
});
