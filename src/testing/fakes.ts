// What specs give the relay in place of the machine: a clock they move, random bytes they choose and fixed homes.

import type { KeyObject } from 'node:crypto';
import type { Admission } from '../server/admission.ts';
import type { Clock } from '../server/clock.ts';
import type { RandomSource } from '../server/random.ts';
import { toBase64url } from '../wire/base64url.ts';
import { privateKeyFromSeed, rawPublicKey } from '../wire/keys.ts';

export class FakeClock implements Clock {
  private time: number;

  constructor(start: number) {
    this.time = start;
  }

  now(): number {
    return this.time;
  }

  advance(ms: number): void {
    this.time += ms;
  }
}

/** Gives `first` once, when set, then bytes that differ at each call: the call's number fills the whole length. */
export function fakeRandom(first?: Uint8Array): RandomSource {
  let calls = 0;
  let next = first;
  return (length) => {
    if (next !== undefined && next.length === length) {
      const given = next;
      next = undefined;
      return given;
    }
    calls += 1;
    return new Uint8Array(length).fill(calls);
  };
}

export interface FakeHome {
  readonly key: KeyObject;
  readonly publicKey: Uint8Array;
}

export function fakeHome(seedByte: number): FakeHome {
  const key = privateKeyFromSeed(new Uint8Array(32).fill(seedByte));
  return { key, publicKey: rawPublicKey(key) };
}

/** An admission of registered homes that a spec can take one out of. */
export class FakeAdmission implements Admission {
  private readonly keys: Set<string>;

  constructor(publicKeys: readonly Uint8Array[]) {
    this.keys = new Set(publicKeys.map(toBase64url));
  }

  admits(publicKey: Uint8Array): boolean {
    return this.keys.has(toBase64url(publicKey));
  }

  stillAdmits(publicKey: Uint8Array): boolean {
    return this.admits(publicKey);
  }

  remove(publicKey: Uint8Array): void {
    this.keys.delete(toBase64url(publicKey));
  }
}
