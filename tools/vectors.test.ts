import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { fromBase64url } from '../src/wire/base64url.ts';
import { WireError } from '../src/wire/canonical.ts';
import { decodeEnvelope, verifyEnvelope } from '../src/wire/envelope.ts';
import { homeId } from '../src/wire/keys.ts';
import { verifyLogin } from '../src/wire/login.ts';
import { receiverRefusal, type ReceiverState } from '../src/wire/receive.ts';
import { buildVectors, renderVectors, withFieldLength } from './vectors.ts';

function bytes(text: string): Uint8Array {
  const value = fromBase64url(text);
  assert.ok(value, `${text} is canonical base64url`);
  return value;
}

const vectors = buildVectors();

describe('contract vectors', () => {
  it('match the committed contract/vectors/v1.json', () => {
    const committed = readFileSync(new URL('../contract/vectors/v1.json', import.meta.url), 'utf8');
    assert.equal(committed, renderVectors());
  });

  it('give each home id as the SHA-256 of its public key', () => {
    for (const home of vectors.homes) {
      assert.deepEqual(homeId(bytes(home.publicKey)), bytes(home.homeId));
    }
  });

  it('hold a login that verifies, and refusals that do not', () => {
    const { login } = vectors;
    const statement = { challenge: bytes(login.challenge), origin: login.origin, publicKey: bytes(login.publicKey) };
    assert.equal(verifyLogin(statement, bytes(login.signature)), true);
    assert.equal(vectors.loginRefusals.length, 3);
    for (const refusal of vectors.loginRefusals) {
      const refused = { challenge: bytes(refusal.challenge), origin: refusal.origin, publicKey: bytes(refusal.publicKey) };
      assert.equal(verifyLogin(refused, bytes(refusal.signature)), false, refusal.name);
    }
  });

  it('hold an envelope whose bytes decode to its fields and verify from its sender', () => {
    const { envelope } = vectors;
    const decoded = decodeEnvelope(bytes(envelope.bytes));
    assert.equal(decoded.v, envelope.v);
    assert.deepEqual(decoded.from, bytes(envelope.from));
    assert.deepEqual(decoded.to, bytes(envelope.to));
    assert.equal(decoded.seq.toString(), envelope.seq);
    assert.equal(decoded.at.toString(), envelope.at);
    assert.deepEqual(decoded.sealed, bytes(envelope.sealed));
    const sender = vectors.homes[0];
    assert.ok(sender);
    assert.equal(verifyEnvelope(decoded, bytes(sender.publicKey)), true);
  });

  it('hold envelope refusals each refused for its stated reason', () => {
    for (const refusal of vectors.envelopeRefusals) {
      assert.throws(
        () => decodeEnvelope(bytes(refusal.bytes)),
        (error: unknown) => error instanceof WireError && error.refusal === refusal.refusal,
        refusal.name,
      );
    }
  });

  it('hold receiver cases the receiving home takes or refuses for their stated reason', () => {
    const { receiver } = vectors;
    const mark = receiver.highWater;
    const state: ReceiverState = {
      homeId: bytes(receiver.homeId),
      version: receiver.version,
      now: BigInt(receiver.now),
      highWater: (from, epoch) =>
        Buffer.from(from).equals(bytes(mark.from)) && Buffer.from(epoch).equals(bytes(mark.epoch)) ? BigInt(mark.seq) : undefined,
    };
    assert.deepEqual(
      vectors.receiverCases.map((entry) => entry.refusal),
      [null, 'sender-key', 'not-for-me', 'version', 'replayed', 'stale', 'future'],
    );
    for (const entry of vectors.receiverCases) {
      const refusal = receiverRefusal(decodeEnvelope(bytes(entry.bytes)), bytes(entry.senderPublicKey), state);
      assert.equal(refusal ?? null, entry.refusal, entry.name);
    }
  });

  it('hold signature refusals that decode yet do not verify', () => {
    for (const refusal of vectors.signatureRefusals) {
      assert.equal(verifyEnvelope(decodeEnvelope(bytes(refusal.bytes)), bytes(refusal.senderPublicKey)), false, refusal.name);
    }
  });
});

describe('withFieldLength', () => {
  it('rewrites the length of the field it names and nothing else', () => {
    const input = Uint8Array.of(0, 0, 0, 1, 9, 0, 0, 0, 2, 7, 7);
    assert.deepEqual([...withFieldLength(input, 1, 5)], [0, 0, 0, 1, 9, 0, 0, 0, 5, 7, 7]);
    assert.deepEqual([...input], [0, 0, 0, 1, 9, 0, 0, 0, 2, 7, 7]);
  });
});
