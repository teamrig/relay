import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FakeClock, fakeRandom } from '../testing/fakes.ts';
import { CHALLENGE_BYTES } from '../wire/login.ts';
import { CHALLENGE_LIFE_MS, Challenges } from './challenges.ts';

const START = 1_766_300_000_000;

function open(challenges: Challenges): { challenge: Uint8Array; expiresAt: number } {
  const issued = challenges.issue();
  assert.ok(issued.ok, 'the challenge was refused');
  return issued;
}

describe('Challenges', () => {
  it('gives 32 bytes that end in 60 seconds', () => {
    const { challenge, expiresAt } = open(new Challenges(new FakeClock(START), fakeRandom(), 10));
    assert.equal(challenge.length, CHALLENGE_BYTES);
    assert.equal(expiresAt, START + 60_000);
  });

  it('takes a challenge once', () => {
    const challenges = new Challenges(new FakeClock(START), fakeRandom(), 10);
    const { challenge } = open(challenges);
    assert.equal(challenges.take(challenge), true);
    assert.equal(challenges.take(challenge), false);
  });

  it('refuses a challenge it never gave', () => {
    const challenges = new Challenges(new FakeClock(START), fakeRandom(), 10);
    open(challenges);
    assert.equal(challenges.take(new Uint8Array(CHALLENGE_BYTES).fill(0xff)), false);
  });

  it('takes a challenge in its last millisecond and refuses it at its end', () => {
    const clock = new FakeClock(START);
    const challenges = new Challenges(clock, fakeRandom(), 10);
    const first = open(challenges);
    const second = open(challenges);
    clock.advance(CHALLENGE_LIFE_MS - 1);
    assert.equal(challenges.take(first.challenge), true);
    clock.advance(1);
    assert.equal(challenges.take(second.challenge), false);
  });

  it('refuses past the cap, saying when the oldest one ends, and gives again from then on', () => {
    const clock = new FakeClock(START);
    const challenges = new Challenges(clock, fakeRandom(), 2);
    open(challenges);
    clock.advance(10_500);
    open(challenges);
    assert.deepEqual(challenges.issue(), { ok: false, retryAfterSeconds: 50 });
    clock.advance(49_500);
    open(challenges);
    assert.equal(challenges.issue().ok, false);
  });

  it('frees the place of a challenge that was used', () => {
    const challenges = new Challenges(new FakeClock(START), fakeRandom(), 1);
    const { challenge } = open(challenges);
    assert.equal(challenges.issue().ok, false);
    challenges.take(challenge);
    assert.equal(challenges.issue().ok, true);
  });
});
