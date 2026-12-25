// The two login calls (contract/protocol.md, Log in): hands out a challenge, then checks the signed answer and gives
// the home its hour token. The checks run in the contract's order, admission last, so only the holder of a key learns
// whether that key is admitted. A well-formed login uses its challenge up whatever the outcome.

import { fromBase64url, toBase64url } from '../wire/base64url.ts';
import { ED25519_KEY_BYTES, ED25519_SIGNATURE_BYTES, homeId } from '../wire/keys.ts';
import { CHALLENGE_BYTES, verifyLogin } from '../wire/login.ts';
import type { Admission } from './admission.ts';
import { accept, type Answer, type RefusalCode, refuse } from './answer.ts';
import type { Challenges } from './challenges.ts';
import { isObjectOf } from './json-body.ts';
import type { Tokens } from './tokens.ts';

/** The envelope versions the relay carries, told with each challenge. */
export const ENVELOPE_VERSIONS = { min: 1, max: 1 } as const;

export interface LoginDeps {
  /** This relay's origin; a login must be signed for exactly these bytes. */
  readonly origin: string;
  readonly admission: Pick<Admission, 'admits'>;
  readonly challenges: Challenges;
  readonly tokens: Tokens;
}

interface LoginRequest {
  readonly publicKey: Uint8Array;
  readonly challenge: Uint8Array;
  readonly origin: string;
  readonly signature: Uint8Array;
  readonly admissionToken: string | undefined;
}

const LOGIN_MEMBERS = ['publicKey', 'challenge', 'origin', 'signature', 'admissionToken'] as const;

function bytesOf(value: unknown, length: number): Uint8Array | undefined {
  return typeof value === 'string' ? fromBase64url(value, length) : undefined;
}

function readLogin(body: unknown): LoginRequest | undefined {
  if (!isObjectOf(body, LOGIN_MEMBERS)) {
    return undefined;
  }
  const publicKey = bytesOf(body['publicKey'], ED25519_KEY_BYTES);
  const challenge = bytesOf(body['challenge'], CHALLENGE_BYTES);
  const signature = bytesOf(body['signature'], ED25519_SIGNATURE_BYTES);
  const { origin, admissionToken } = body;
  if (publicKey === undefined || challenge === undefined || signature === undefined || typeof origin !== 'string') {
    return undefined;
  }
  if (admissionToken !== undefined && typeof admissionToken !== 'string') {
    return undefined;
  }
  return { publicKey, challenge, origin, signature, admissionToken };
}

export class Login {
  private readonly deps: LoginDeps;
  private refused = 0;

  constructor(deps: LoginDeps) {
    this.deps = deps;
  }

  /** Logins refused with 401 or 403 since the start, for the operator's counters. */
  get failures(): number {
    return this.refused;
  }

  challenge(body: unknown): Answer {
    if (!isObjectOf(body, [])) {
      return refuse('malformed');
    }
    const issued = this.deps.challenges.issue();
    if (!issued.ok) {
      return refuse('rate-limited', issued.retryAfterSeconds);
    }
    const { challenge, expiresAt } = issued;
    return accept({ challenge: toBase64url(challenge), expiresAt, versions: ENVELOPE_VERSIONS });
  }

  login(body: unknown): Answer {
    const request = readLogin(body);
    if (request === undefined) {
      return refuse('malformed');
    }
    const refusal = this.refusalOf(request);
    if (refusal !== undefined) {
      this.refused += 1;
      return refuse(refusal);
    }
    const { token, expiresAt } = this.deps.tokens.issue(request.publicKey);
    return accept({ token, homeId: toBase64url(homeId(request.publicKey)), expiresAt });
  }

  private refusalOf(request: LoginRequest): RefusalCode | undefined {
    if (!this.deps.challenges.take(request.challenge)) {
      return 'challenge';
    }
    if (request.origin !== this.deps.origin) {
      return 'origin';
    }
    if (!verifyLogin(request, request.signature)) {
      return 'bad-signature';
    }
    return this.deps.admission.admits(request.publicKey, request.admissionToken) ? undefined : 'not-admitted';
  }
}
