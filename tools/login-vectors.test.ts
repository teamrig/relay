import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LIMIT_SETTINGS } from '../src/server/config.ts';
import { startRelay } from '../src/server/relay.ts';
import { FakeAdmission, FakeClock, fakeRandom } from '../src/testing/fakes.ts';
import { memberOf, textOf } from '../src/testing/login.ts';
import { fromBase64url } from '../src/wire/base64url.ts';
import { buildVectors } from './vectors.ts';

const NOW = 1_766_300_000_000;
const { homes, loginRelay, loginCases } = buildVectors();

function bytes(text: string): Uint8Array {
  const value = fromBase64url(text);
  assert.ok(value, `${text} is canonical base64url`);
  return value;
}

/** A relay as the vectors describe it: at their origin, admitting their homes, its first challenge theirs. */
function startVectorRelay(): ReturnType<typeof startRelay> {
  const limits = {
    openChallenges: LIMIT_SETTINGS.openChallenges.fallback,
    jsonBodyBytes: LIMIT_SETTINGS.jsonBodyBytes.fallback,
  };
  return startRelay(
    { host: '127.0.0.1', port: 0, origin: loginRelay.origin, operatorPort: undefined, limits },
    {
      clock: new FakeClock(NOW),
      random: fakeRandom(bytes(loginRelay.challenge)),
      admission: new FakeAdmission(loginRelay.admitted.map(bytes)),
      mailboxes: { counters: () => ({ mailboxes: 0, envelopes: 0, bytes: 0, oldestAgeSeconds: 0, quotaRefusals: 0 }) },
      operatorToken: undefined,
      log: (line) => assert.fail(line),
    },
  );
}

describe('the login cases of the contract vectors, against a live relay', () => {
  it('hold a taken login and every refusal a login can meet', () => {
    const codes = new Set(loginCases.map(({ code }) => code));
    assert.deepEqual(codes, new Set([null, 'challenge', 'origin', 'bad-signature', 'not-admitted', 'malformed']));
  });

  for (const { name, body, status, code } of loginCases) {
    it(`${name}: ${status}${code === null ? '' : ` ${code}`}`, async () => {
      const relay = await startVectorRelay();
      try {
        const base = `http://127.0.0.1:${relay.publicAddress.port}/v1/login`;
        const issued: unknown = await (await fetch(`${base}/challenge`, { method: 'POST', body: '{}' })).json();
        assert.equal(textOf(issued, 'challenge'), loginRelay.challenge);
        const response = await fetch(base, { method: 'POST', body });
        const answer: unknown = await response.json();
        assert.equal(response.status, status);
        if (code === null) {
          assert.equal(memberOf(answer, 'homeId'), homes.find(({ publicKey }) => publicKey === loginRelay.admitted[0])?.homeId);
        } else {
          assert.deepEqual(answer, { code });
        }
      } finally {
        await relay.close();
      }
    });
  }
});
