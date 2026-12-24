import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { type HealthCounters, healthAnswer, holdsOperatorToken } from './health.ts';

const COUNTERS: HealthCounters = {
  mailboxes: 2,
  envelopes: 14,
  bytes: 28672,
  oldestAgeSeconds: 840,
  loginFailures: 0,
  quotaRefusals: 0,
};
const source = { counters: () => COUNTERS };
const TOKEN = 'operator-token-of-at-least-32-chars';

describe('healthAnswer', () => {
  it('tells a stranger only that the relay is up', () => {
    assert.deepEqual(healthAnswer(source, false), { ok: true });
  });

  it('gives the operator the counters the contract lists', () => {
    assert.deepEqual(healthAnswer(source, true), { ok: true, ...COUNTERS });
  });
});

describe('holdsOperatorToken', () => {
  it('takes the operator token as a bearer token', () => {
    assert.equal(holdsOperatorToken(`Bearer ${TOKEN}`, TOKEN), true);
  });

  it('refuses a wrong, longer, shorter or empty token', () => {
    assert.equal(holdsOperatorToken(`Bearer ${TOKEN}x`, TOKEN), false);
    assert.equal(holdsOperatorToken(`Bearer ${TOKEN.slice(1)}`, TOKEN), false);
    assert.equal(holdsOperatorToken('Bearer ', TOKEN), false);
  });

  it('refuses the token under another scheme or with no scheme', () => {
    assert.equal(holdsOperatorToken(TOKEN, TOKEN), false);
    assert.equal(holdsOperatorToken(`Basic ${TOKEN}`, TOKEN), false);
    assert.equal(holdsOperatorToken(`bearer ${TOKEN}`, TOKEN), false);
  });

  it('refuses everyone when no operator token is set or none is sent', () => {
    assert.equal(holdsOperatorToken('Bearer ', undefined), false);
    assert.equal(holdsOperatorToken(undefined, TOKEN), false);
  });
});
