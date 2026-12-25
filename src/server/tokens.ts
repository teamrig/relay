// The hour tokens a login gives (contract/protocol.md, Log in). Only the SHA-256 of a token is kept, and a token is
// looked up by that hash: what the lookup's time can tell a caller is about a hash, from which no token can be worked
// out. Each check asks the admission again, so a home taken out of the admission file loses every token it holds.

import { createHash } from 'node:crypto';
import { fromBase64url, toBase64url } from '../wire/base64url.ts';
import { homeId } from '../wire/keys.ts';
import type { Admission } from './admission.ts';
import type { Clock } from './clock.ts';
import type { RandomSource } from './random.ts';

export const TOKEN_BYTES = 32;
export const TOKEN_LIFE_MS = 3_600_000;

export interface IssuedToken {
  readonly token: string;
  readonly expiresAt: number;
}

interface HeldToken {
  readonly publicKey: Uint8Array;
  readonly expiresAt: number;
}

function hashOf(token: Uint8Array): string {
  return createHash('sha256').update(token).digest('base64url');
}

export class Tokens {
  private readonly clock: Clock;
  private readonly random: RandomSource;
  private readonly admission: Pick<Admission, 'stillAdmits'>;
  /** By token hash; the oldest comes first, since all live equally long. */
  private readonly held = new Map<string, HeldToken>();

  constructor(clock: Clock, random: RandomSource, admission: Pick<Admission, 'stillAdmits'>) {
    this.clock = clock;
    this.random = random;
    this.admission = admission;
  }

  issue(publicKey: Uint8Array): IssuedToken {
    const now = this.clock.now();
    this.dropEnded(now);
    const token = this.random(TOKEN_BYTES);
    const expiresAt = now + TOKEN_LIFE_MS;
    this.held.set(hashOf(token), { publicKey, expiresAt });
    return { token: toBase64url(token), expiresAt };
  }

  /** The id of the home `token` was given to, or undefined when it is unknown, ended or its home is admitted no more. */
  homeOf(token: string): Uint8Array | undefined {
    const bytes = fromBase64url(token, TOKEN_BYTES);
    if (bytes === undefined) {
      return undefined;
    }
    const hash = hashOf(bytes);
    const held = this.held.get(hash);
    if (held === undefined) {
      return undefined;
    }
    if (this.clock.now() >= held.expiresAt) {
      this.held.delete(hash);
      return undefined;
    }
    if (!this.admission.stillAdmits(held.publicKey)) {
      this.dropHome(held.publicKey);
      return undefined;
    }
    return homeId(held.publicKey);
  }

  private dropHome(publicKey: Uint8Array): void {
    const gone = toBase64url(publicKey);
    for (const [hash, held] of this.held) {
      if (toBase64url(held.publicKey) === gone) {
        this.held.delete(hash);
      }
    }
  }

  private dropEnded(now: number): void {
    for (const [hash, held] of this.held) {
      if (now < held.expiresAt) {
        return;
      }
      this.held.delete(hash);
    }
  }
}
