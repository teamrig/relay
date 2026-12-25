// What specs of the login calls share: the body a home sends to log in, and reads of an answer's members.

import assert from 'node:assert/strict';
import { toBase64url } from '../wire/base64url.ts';
import { signLogin } from '../wire/login.ts';
import type { FakeHome } from './fakes.ts';

/** The body `home` sends to log in at `origin`, its signature over the same challenge and origin it names. */
export function signedLogin(home: FakeHome, challenge: Uint8Array, origin: string): Record<string, unknown> {
  const { key, publicKey } = home;
  return {
    publicKey: toBase64url(publicKey),
    challenge: toBase64url(challenge),
    origin,
    signature: toBase64url(signLogin(key, { challenge, origin, publicKey })),
  };
}

export function memberOf(body: unknown, name: string): unknown {
  assert.ok(typeof body === 'object' && body !== null, 'the answer is an object');
  return Object.entries(body).find(([key]) => key === name)?.[1];
}

export function textOf(body: unknown, name: string): string {
  const value = memberOf(body, name);
  assert.ok(typeof value === 'string', `${name} is text`);
  return value;
}
