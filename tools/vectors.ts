// Builds contract/vectors/v1.json, the bytes both sides of the wire must agree on: three homes from fixed seeds, a login
// and an envelope with their signed bytes and signatures, and the cases each side must refuse. Ed25519 signs
// deterministically, so the same seeds give the same file on every run and machine; vectors.test.ts fails when the
// committed file and this tool differ.

import { REFUSAL_STATUS, type RefusalCode } from '../src/server/answer.ts';
import { toBase64url } from '../src/wire/base64url.ts';
import type { WireRefusal } from '../src/wire/canonical.ts';
import { encodeEnvelope, envelopeSignedBytes, signEnvelope, type UnsignedEnvelope } from '../src/wire/envelope.ts';
import { homeId, privateKeyFromSeed, rawPublicKey } from '../src/wire/keys.ts';
import { loginSignedBytes, signLogin, type LoginStatement } from '../src/wire/login.ts';
import { CLOCK_SKEW_MS, MAIL_LIFE_MS, type ReceiverRefusal } from '../src/wire/receive.ts';

export type HomeVector = { name: string; seed: string; publicKey: string; homeId: string };
export type LoginVector = { challenge: string; origin: string; publicKey: string; signedBytes: string; signature: string };
export type LoginRefusalVector = { name: string; challenge: string; origin: string; publicKey: string; signature: string };
export type LoginRelayVector = { origin: string; challenge: string; admitted: string[] };
export type LoginCaseVector = { name: string; body: string; status: number; code: RefusalCode | null };
export type EnvelopeVector = {
  v: number;
  from: string;
  to: string;
  epoch: string;
  seq: string;
  at: string;
  sealKey: string;
  ephemeral: string;
  sealed: string;
  signedBytes: string;
  signature: string;
  bytes: string;
};
export type EnvelopeRefusalVector = { name: string; bytes: string; refusal: WireRefusal };
export type SignatureRefusalVector = { name: string; bytes: string; senderPublicKey: string };
export type ReceiverVector = {
  homeId: string;
  version: number;
  now: string;
  highWater: { from: string; epoch: string; seq: string };
};
export type ReceiverCaseVector = { name: string; bytes: string; senderPublicKey: string; refusal: ReceiverRefusal | null };

export type Vectors = {
  protocol: 1;
  generatedBy: string;
  homes: HomeVector[];
  login: LoginVector;
  loginRefusals: LoginRefusalVector[];
  loginRelay: LoginRelayVector;
  loginCases: LoginCaseVector[];
  envelope: EnvelopeVector;
  envelopeRefusals: EnvelopeRefusalVector[];
  signatureRefusals: SignatureRefusalVector[];
  receiver: ReceiverVector;
  receiverCases: ReceiverCaseVector[];
};

export const RELAY_ORIGIN = 'https://relay.example';

function filled(length: number, start: number): Uint8Array {
  return Uint8Array.from({ length }, (_, index) => (start + index) % 256);
}

/** A copy of `bytes` with the length of canonical field `index` (from 0) set to `length`. */
export function withFieldLength(bytes: Uint8Array, index: number, length: number): Uint8Array {
  const copy = Uint8Array.from(bytes);
  const view = new DataView(copy.buffer);
  let at = 0;
  for (let field = 0; field < index; field += 1) {
    at += 4 + view.getUint32(at);
  }
  view.setUint32(at, length);
  return copy;
}

function home(name: string, seed: Uint8Array): HomeVector & { key: ReturnType<typeof privateKeyFromSeed> } {
  const key = privateKeyFromSeed(seed);
  const publicKey = rawPublicKey(key);
  return { name, seed: toBase64url(seed), publicKey: toBase64url(publicKey), homeId: toBase64url(homeId(publicKey)), key };
}

function loginRefusal(name: string, statement: LoginStatement, signature: Uint8Array): LoginRefusalVector {
  return {
    name,
    challenge: toBase64url(statement.challenge),
    origin: statement.origin,
    publicKey: toBase64url(statement.publicKey),
    signature: toBase64url(signature),
  };
}

type SigningHome = ReturnType<typeof home>;

/**
 * The bodies a relay at `origin` meets that holds `challenge` open and admits `admitted` alone. The cases with two
 * faults pin the order of the checks: challenge, origin, signature, and admission last.
 */
function loginCases(admitted: SigningHome, stranger: SigningHome, challenge: Uint8Array, unknown: Uint8Array): LoginCaseVector[] {
  const otherOrigin = 'https://other.example';
  // The body names `challenge` and `origin`, while the signature covers `signedFor`.
  const bodyOf = (by: SigningHome, sent: { challenge?: Uint8Array; origin?: string; signedFor?: Uint8Array } = {}): object => {
    const sentChallenge = sent.challenge ?? challenge;
    const origin = sent.origin ?? RELAY_ORIGIN;
    const statement = { challenge: sent.signedFor ?? sentChallenge, origin, publicKey: rawPublicKey(by.key) };
    return {
      publicKey: by.publicKey,
      challenge: toBase64url(sentChallenge),
      origin,
      signature: toBase64url(signLogin(by.key, statement)),
    };
  };
  const refused = (name: string, body: object | string, code: RefusalCode): LoginCaseVector => ({
    name,
    body: typeof body === 'string' ? body : JSON.stringify(body),
    status: REFUSAL_STATUS[code],
    code,
  });
  const good = bodyOf(admitted);
  const text = JSON.stringify(good);
  return [
    { name: 'an admitted home', body: text, status: 200, code: null },
    refused('a challenge the relay does not hold', bodyOf(admitted, { challenge: unknown }), 'challenge'),
    refused('another origin, signed as sent', bodyOf(admitted, { origin: otherOrigin }), 'origin'),
    refused('a signature over another challenge', bodyOf(admitted, { signedFor: unknown }), 'bad-signature'),
    refused('a home that is not registered', bodyOf(stranger), 'not-admitted'),
    refused('an unknown challenge and another origin', bodyOf(admitted, { challenge: unknown, origin: otherOrigin }), 'challenge'),
    refused('another origin and a bad signature', bodyOf(admitted, { origin: otherOrigin, signedFor: unknown }), 'origin'),
    refused('a home that is not registered and a bad signature', bodyOf(stranger, { signedFor: unknown }), 'bad-signature'),
    refused('no JSON', text.slice(0, -1), 'malformed'),
    refused('an array', [good], 'malformed'),
    refused('no signature', { ...good, signature: undefined }, 'malformed'),
    refused('a member the call does not name', { ...good, home: 'a' }, 'malformed'),
    refused('an origin that is not text', { ...good, origin: null }, 'malformed'),
    refused('a key with padding', { ...good, publicKey: `${admitted.publicKey}=` }, 'malformed'),
    refused('a challenge of 31 bytes', { ...good, challenge: toBase64url(challenge.subarray(0, 31)) }, 'malformed'),
    refused('an admission token that is not text', { ...good, admissionToken: 1 }, 'malformed'),
  ];
}

export function buildVectors(): Vectors {
  const a = home('a', filled(32, 0x01));
  const b = home('b', filled(32, 0x81));
  const c = home('c', filled(32, 0xc1));
  const aPublic = rawPublicKey(a.key);
  const bPublic = rawPublicKey(b.key);
  const cPublic = rawPublicKey(c.key);

  const statement: LoginStatement = { challenge: filled(32, 0x40), origin: RELAY_ORIGIN, publicKey: aPublic };
  const loginSignature = signLogin(a.key, statement);
  const otherChallenge = filled(32, 0x60);

  const unsigned: UnsignedEnvelope = {
    v: 1,
    from: homeId(aPublic),
    to: homeId(bPublic),
    epoch: filled(8, 0xe0),
    seq: 1n,
    at: 1_765_000_000_000n,
    sealKey: filled(16, 0x20),
    ephemeral: filled(32, 0xa0),
    sealed: filled(64, 0x00),
  };
  const envelope = signEnvelope(a.key, unsigned);
  const bytes = encodeEnvelope(envelope);
  const tampered = encodeEnvelope({ ...envelope, seq: 2n });

  // Home b receives from a a minute after the envelope's at, having taken up to seq 3 of a's epoch already.
  const now = unsigned.at + 60_000n;
  const highWater = 3n;
  const receiverCase = (
    name: string,
    change: Partial<UnsignedEnvelope>,
    refusal: ReceiverRefusal | null,
    senderPublicKey: Uint8Array = aPublic,
  ): ReceiverCaseVector => ({
    name,
    bytes: toBase64url(encodeEnvelope(signEnvelope(a.key, { ...unsigned, seq: highWater + 1n, ...change }))),
    senderPublicKey: toBase64url(senderPublicKey),
    refusal,
  });

  return {
    protocol: 1,
    generatedBy: 'tools/vectors.ts (npm run vectors)',
    homes: [a, b, c].map(({ name, seed, publicKey, homeId: id }) => ({ name, seed, publicKey, homeId: id })),
    login: {
      challenge: toBase64url(statement.challenge),
      origin: statement.origin,
      publicKey: toBase64url(statement.publicKey),
      signedBytes: toBase64url(loginSignedBytes(statement)),
      signature: toBase64url(loginSignature),
    },
    loginRefusals: [
      loginRefusal('signed for another relay', statement, signLogin(a.key, { ...statement, origin: 'https://other.example' })),
      loginRefusal('signed for another challenge', statement, signLogin(a.key, { ...statement, challenge: otherChallenge })),
      loginRefusal('another home claims the signature', { ...statement, publicKey: bPublic }, loginSignature),
    ],
    loginRelay: { origin: RELAY_ORIGIN, challenge: toBase64url(statement.challenge), admitted: [a.publicKey] },
    loginCases: loginCases(a, b, statement.challenge, otherChallenge),
    envelope: {
      v: unsigned.v,
      from: toBase64url(unsigned.from),
      to: toBase64url(unsigned.to),
      epoch: toBase64url(unsigned.epoch),
      seq: unsigned.seq.toString(),
      at: unsigned.at.toString(),
      sealKey: toBase64url(unsigned.sealKey),
      ephemeral: toBase64url(unsigned.ephemeral),
      sealed: toBase64url(unsigned.sealed),
      signedBytes: toBase64url(envelopeSignedBytes(unsigned)),
      signature: toBase64url(envelope.signature),
      bytes: toBase64url(bytes),
    },
    envelopeRefusals: [
      { name: 'cut short', bytes: toBase64url(bytes.subarray(0, bytes.length - 1)), refusal: 'truncated' },
      { name: 'a byte after the signature', bytes: toBase64url(Uint8Array.of(...bytes, 0)), refusal: 'trailing' },
      { name: 'from of 31 bytes', bytes: toBase64url(withFieldLength(bytes, 1, 31)), refusal: 'length' },
      { name: 'an empty sealed body', bytes: toBase64url(withFieldLength(bytes, 8, 0)), refusal: 'length' },
      { name: 'a sealed body over 65,536 bytes', bytes: toBase64url(withFieldLength(bytes, 8, 65_537)), refusal: 'length' },
      { name: 'a signature of 63 bytes', bytes: toBase64url(withFieldLength(bytes, 9, 63)), refusal: 'length' },
    ],
    signatureRefusals: [
      { name: 'seq changed after signing', bytes: toBase64url(tampered), senderPublicKey: toBase64url(aPublic) },
      { name: 'checked against another home', bytes: toBase64url(bytes), senderPublicKey: toBase64url(bPublic) },
    ],
    receiver: {
      homeId: b.homeId,
      version: unsigned.v,
      now: now.toString(),
      highWater: { from: a.homeId, epoch: toBase64url(unsigned.epoch), seq: highWater.toString() },
    },
    receiverCases: [
      receiverCase('the next seq, for b, in its window', {}, null),
      receiverCase('checked with a key whose home id is not from', {}, 'sender-key', cPublic),
      receiverCase('signed by a for c, re-delivered to b', { to: homeId(cPublic) }, 'not-for-me'),
      receiverCase('a version b did not announce', { v: 2 }, 'version'),
      receiverCase('the seq b already took', { seq: highWater }, 'replayed'),
      receiverCase('at past the mail life plus skew', { at: now - MAIL_LIFE_MS - CLOCK_SKEW_MS - 1n }, 'stale'),
      receiverCase('at further ahead than the skew', { at: now + CLOCK_SKEW_MS + 1n }, 'future'),
    ],
  };
}

export function renderVectors(): string {
  return `${JSON.stringify(buildVectors(), null, 2)}\n`;
}
