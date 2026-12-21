// The page's own Trusted Types policy (src/web/trusted-types.ts): it takes one markup and the blob URLs it made, nothing
// else. That the built page holds the rules is checked in the browser (e2e-web/trusted-types.spec.ts).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTrust, POLICY_NAME, SANDBOX_MARKUP } from '../src/web/trusted-types.ts';

/** A browser with Trusted Types, as far as the policy goes: it keeps the rules and marks what they made. */
function host() {
  const taken = {};
  const made = (kind) => (value) => ({ kind, value: taken.rules[kind](value) });
  return {
    taken,
    host: {
      trustedTypes: {
        createPolicy(name, rules) {
          taken.name = name;
          taken.rules = rules;
          return { createHTML: made('createHTML'), createScriptURL: made('createScriptURL') };
        },
      },
    },
  };
}

test('the policy is the one the CSP names, and takes only the sandbox markup', () => {
  const { host: win, taken } = host();
  const trust = createTrust(win);
  assert.equal(taken.name, POLICY_NAME);
  assert.deepEqual(trust.sandboxMarkup(), { kind: 'createHTML', value: SANDBOX_MARKUP });
  assert.throws(() => taken.rules.createHTML('<img src=x onerror=alert(1)>'), TypeError);
  assert.throws(() => taken.rules.createHTML(`${SANDBOX_MARKUP} `), TypeError);
});

test('a script address is only a blob the page just made', () => {
  const { host: win, taken } = host();
  const trust = createTrust(win);
  const urls = { createObjectURL: () => 'blob:null/1234' };
  assert.deepEqual(trust.workerUrl(new Blob(['1']), urls), { kind: 'createScriptURL', value: 'blob:null/1234' });
  assert.throws(() => taken.rules.createScriptURL('blob:null/other'), TypeError);
  assert.throws(() => taken.rules.createScriptURL('https://example.invalid/x.js'), TypeError);
});

test('a browser without Trusted Types gets the plain strings', () => {
  const trust = createTrust({});
  assert.equal(trust.sandboxMarkup(), SANDBOX_MARKUP);
  assert.equal(trust.workerUrl(new Blob(['1']), { createObjectURL: () => 'blob:x' }), 'blob:x');
});
