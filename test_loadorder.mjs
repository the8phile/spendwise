// Run with: node --test test_loadorder.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('./public/index.html', import.meta.url), 'utf8');

// The initial load reads USER_PROFILE.accountEmail inside a try/catch: declared
// later, it silently starts empty and the next save() overwrites the stored data.
test('USER_PROFILE is declared exactly once, before the initial load', () => {
  const decls = [...html.matchAll(/\bvar USER_PROFILE\b/g)];
  assert.equal(decls.length, 1);
  const load = html.indexOf('// Initial load');
  assert.ok(load !== -1, 'initial load comment not found');
  assert.ok(decls[0].index < load);
});

test('entering guest mode or signing up never clears a storage bucket', () => {
  for (const name of ['agDoGuest', 'agDoSignUp']) {
    const body = html.split(`function ${name}()`)[1]?.split(/\r?\n\}/)[0];
    assert.ok(body, `${name} not found`);
    assert.match(body, /switchToUserAccount\(/);
    assert.doesNotMatch(body, /expenses\s*=\s*\[\]/);
  }
});
