import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FakeAdmission, FakeClock, fakeHome, fakeRandom } from '../testing/fakes.ts';
import { memberOf, signedLogin, textOf } from '../testing/login.ts';
import { fromBase64url, toBase64url } from '../wire/base64url.ts';
import { homeId } from '../wire/keys.ts';
import { type Admission, createAdmission } from './admission.ts';
import { Challenges } from './challenges.ts';
import { Login } from './login.ts';
import { Tokens } from './tokens.ts';

const START = 1_766_300_000_000;
const ORIGIN = 'https://relay.example';
const a = fakeHome(1);
const stranger = fakeHome(9);

function setUp(admission: Admission = new FakeAdmission([a.publicKey]), cap = 10): { login: Login; tokens: Tokens; clock: FakeClock } {
  const clock = new FakeClock(START);
  const random = fakeRandom();
  const tokens = new Tokens(clock, random, admission);
  return { login: new Login({ origin: ORIGIN, admission, challenges: new Challenges(clock, random, cap), tokens }), tokens, clock };
}

function challengeOf(login: Login): Uint8Array {
  const answer = login.challenge({});
  assert.equal(answer.status, 200);
  const challenge = fromBase64url(textOf(answer.body, 'challenge'));
  assert.ok(challenge);
  return challenge;
}

function signed(challenge: Uint8Array, home = a, origin = ORIGIN): Record<string, unknown> {
  return signedLogin(home, challenge, origin);
}

describe('Login.challenge', () => {
  it('gives a challenge, its end and the envelope versions', () => {
    const { login } = setUp();
    const { status, body } = login.challenge({});
    assert.equal(status, 200);
    assert.deepEqual(Object.keys(body), ['challenge', 'expiresAt', 'versions']);
    assert.equal(memberOf(body, 'expiresAt'), START + 60_000);
    assert.deepEqual(memberOf(body, 'versions'), { min: 1, max: 1 });
  });

  it('refuses a body with a member, or that is no object, as malformed', () => {
    const { login } = setUp();
    for (const body of [{ a: 1 }, [], null, 'x']) {
      assert.deepEqual(login.challenge(body), { status: 400, body: { code: 'malformed' } });
    }
  });

  it('answers rate-limited, with the wait, past the open-challenge cap', () => {
    const { login } = setUp(undefined, 1);
    challengeOf(login);
    assert.deepEqual(login.challenge({}), { status: 429, body: { code: 'rate-limited', retryAfter: 60 } });
    assert.equal(login.failures, 0);
  });
});

describe('Login.login', () => {
  it('gives an admitted home a token that names it for an hour', () => {
    const { login, tokens } = setUp();
    const { status, body } = login.login(signed(challengeOf(login)));
    assert.equal(status, 200);
    assert.deepEqual(Object.keys(body), ['token', 'homeId', 'expiresAt']);
    assert.equal(textOf(body, 'homeId'), toBase64url(homeId(a.publicKey)));
    assert.equal(memberOf(body, 'expiresAt'), START + 3_600_000);
    assert.deepEqual(tokens.homeOf(textOf(body, 'token')), homeId(a.publicKey));
    assert.equal(login.failures, 0);
  });

  it('refuses the same login twice', () => {
    const { login } = setUp();
    const body = signed(challengeOf(login));
    assert.equal(login.login(body).status, 200);
    assert.deepEqual(login.login(body), { status: 401, body: { code: 'challenge' } });
  });

  it('refuses a challenge past its 60 seconds', () => {
    const { login, clock } = setUp();
    const body = signed(challengeOf(login));
    clock.advance(60_000);
    assert.deepEqual(login.login(body), { status: 401, body: { code: 'challenge' } });
  });

  it('uses the challenge up on a refused login, and keeps it on a malformed one', () => {
    const { login } = setUp();
    const challenge = challengeOf(login);
    const good = signed(challenge);
    assert.deepEqual(login.login({ ...good, extra: 1 }), { status: 400, body: { code: 'malformed' } });
    assert.deepEqual(login.login(signed(challenge, stranger)), { status: 403, body: { code: 'not-admitted' } });
    assert.deepEqual(login.login(good), { status: 401, body: { code: 'challenge' } });
  });

  it('counts the logins it refuses, and no malformed one', () => {
    const { login } = setUp();
    login.login({});
    assert.equal(login.failures, 0);
    login.login(signed(challengeOf(login), stranger));
    login.login(signed(challengeOf(login), a, 'https://other.example'));
    login.login(signed(new Uint8Array(32)));
    assert.equal(login.failures, 3);
  });

  it('admits by the operator token when one is set, whoever the home is', () => {
    const token = 'admission-'.repeat(4);
    const { login } = setUp(createAdmission({ kind: 'token', token }));
    assert.equal(login.login({ ...signed(challengeOf(login), stranger), admissionToken: token }).status, 200);
    for (const other of [{ admissionToken: `${token}x` }, {}]) {
      const body = { ...signed(challengeOf(login), stranger), ...other };
      assert.deepEqual(login.login(body), { status: 403, body: { code: 'not-admitted' } });
    }
  });

  it('does not show, by an admission token it was sent, that it goes by the file', () => {
    const { login } = setUp();
    assert.equal(login.login({ ...signed(challengeOf(login)), admissionToken: 'any' }).status, 200);
    const refused = login.login({ ...signed(challengeOf(login), stranger), admissionToken: 'any' });
    assert.deepEqual(refused, { status: 403, body: { code: 'not-admitted' } });
    assert.equal(login.login({ ...signed(challengeOf(login)), admissionToken: 1 }).status, 400);
  });
});
