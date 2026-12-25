// The login challenges held open (contract/protocol.md, Log in): each is good for 60 seconds and one login. Asking for
// one needs no token, so their number is capped: past the cap a caller waits until the oldest one ends.

import { toBase64url } from '../wire/base64url.ts';
import { CHALLENGE_BYTES } from '../wire/login.ts';
import type { Clock } from './clock.ts';
import type { RandomSource } from './random.ts';

export const CHALLENGE_LIFE_MS = 60_000;

export type ChallengeResult =
  | { readonly ok: true; readonly challenge: Uint8Array; readonly expiresAt: number }
  | { readonly ok: false; readonly retryAfterSeconds: number };

export class Challenges {
  private readonly clock: Clock;
  private readonly random: RandomSource;
  private readonly cap: number;
  /** When each open challenge ends, by its base64url; the oldest comes first, since all live equally long. */
  private readonly open = new Map<string, number>();

  constructor(clock: Clock, random: RandomSource, cap: number) {
    this.clock = clock;
    this.random = random;
    this.cap = cap;
  }

  issue(): ChallengeResult {
    const now = this.clock.now();
    this.dropEnded(now);
    const [oldestEnd] = this.open.values();
    if (oldestEnd !== undefined && this.open.size >= this.cap) {
      return { ok: false, retryAfterSeconds: Math.ceil((oldestEnd - now) / 1000) };
    }
    const challenge = this.random(CHALLENGE_BYTES);
    const expiresAt = now + CHALLENGE_LIFE_MS;
    this.open.set(toBase64url(challenge), expiresAt);
    return { ok: true, challenge, expiresAt };
  }

  /** Uses the challenge up: true only the first time, and only before it ends. */
  take(challenge: Uint8Array): boolean {
    const key = toBase64url(challenge);
    const expiresAt = this.open.get(key);
    this.open.delete(key);
    return expiresAt !== undefined && this.clock.now() < expiresAt;
  }

  private dropEnded(now: number): void {
    for (const [key, expiresAt] of this.open) {
      if (now < expiresAt) {
        return;
      }
      this.open.delete(key);
    }
  }
}
