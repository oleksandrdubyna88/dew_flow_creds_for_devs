import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { formHeaderHtml } from '../pageChrome';


test('the header renders the three ids both page scripts bind', () => {
  const html = formHeaderHtml({ heading: 'Edit: prod', uiScale: 0 });

  assert.ok(html.includes('id="save"'), 'Save');
  assert.ok(html.includes('id="cancel"'), 'Cancel');
  assert.ok(html.includes('id="error"'), 'the validation line the save gate writes into');
  assert.ok(html.includes('data-zoom="-1"') && html.includes('data-zoom="1"'), 'the text-size control');
  assert.match(html, /<h2>Edit: prod/, 'and the heading, as the page that asked for it spelled it');
});
