import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FakeAdmission, FakeClock, fakeHome, fakeRandom } from '../testing/fakes.ts';
import { fromBase64url, toBase64url } from '../wire/base64url.ts';
import { homeId } from '../wire/keys.ts';
import { TOKEN_BYTES, TOKEN_LIFE_MS, Tokens } from './tokens.ts';

const START = 1_766_300_000_000;
const a = fakeHome(1).publicKey;
const b = fakeHome(2).publicKey;

function setUp(): { clock: FakeClock; admission: FakeAdmission; tokens: Tokens } {
  const clock = new FakeClock(START);
  const admission = new FakeAdmission([a, b]);
  return { clock, admission, tokens: new Tokens(clock, fakeRandom(), admission) };
}

describe('Tokens', () => {
  it('gives 32 bytes that name the home for one hour', () => {
    const { clock, tokens } = setUp();
    const { token, expiresAt } = tokens.issue(a);
    assert.equal(fromBase64url(token, TOKEN_BYTES)?.length, TOKEN_BYTES);
    assert.equal(expiresAt, START + 3_600_000);
    clock.advance(TOKEN_LIFE_MS - 1);
    assert.deepEqual(tokens.homeOf(token), homeId(a));
    clock.advance(1);
    assert.equal(tokens.homeOf(token), undefined);
  });

  it('tells the homes of two tokens apart', () => {
    const { tokens } = setUp();
    const ofA = tokens.issue(a).token;
    const ofB = tokens.issue(b).token;
    assert.deepEqual(tokens.homeOf(ofA), homeId(a));
    assert.deepEqual(tokens.homeOf(ofB), homeId(b));
  });

  it('knows no home for a token it never gave, or for text that is no token', () => {
    const { tokens } = setUp();
    const { token } = tokens.issue(a);
    for (const other of [toBase64url(new Uint8Array(TOKEN_BYTES).fill(0xff)), '', token.slice(1), `${token}=`, 'no token']) {
      assert.equal(tokens.homeOf(other), undefined, JSON.stringify(other));
    }
  });

  it('drops every token of a home taken out of the admission, and no other home\'s', () => {
    const { admission, tokens } = setUp();
    const first = tokens.issue(a).token;
    const second = tokens.issue(a).token;
    const ofB = tokens.issue(b).token;
    admission.remove(a);
    assert.equal(tokens.homeOf(first), undefined);
    assert.equal(tokens.homeOf(second), undefined);
    assert.deepEqual(tokens.homeOf(ofB), homeId(b));
  });

  it('gives a removed home no old token back once a call saw it gone', () => {
    const clock = new FakeClock(START);
    let admitted = true;
    const tokens = new Tokens(clock, fakeRandom(), { stillAdmits: () => admitted });
    const first = tokens.issue(a).token;
    const second = tokens.issue(a).token;
    admitted = false;
    assert.equal(tokens.homeOf(first), undefined);
    admitted = true;
    assert.equal(tokens.homeOf(first), undefined);
    assert.equal(tokens.homeOf(second), undefined);
  });
});
