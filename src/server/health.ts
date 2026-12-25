// GET /v1/health, as contract/protocol.md (Health) writes it: anyone learns only that the relay is up, since the
// counters would show when a small relay's homes are active. The operator sees them by the token set at deploy or on
// the listener bound to 127.0.0.1. No answer here names a home.

import { sameSecret } from './secret.ts';

export interface HealthCounters {
  readonly mailboxes: number;
  readonly envelopes: number;
  readonly bytes: number;
  /** The age of the oldest envelope held, 0 when none is. */
  readonly oldestAgeSeconds: number;
  readonly loginFailures: number;
  readonly quotaRefusals: number;
}

/** Where the counters come from: the mailbox store and the call handlers. */
export interface HealthSource {
  counters(): HealthCounters;
}

export type HealthAnswer = { readonly ok: true } | ({ readonly ok: true } & HealthCounters);

export function healthAnswer(source: HealthSource, operator: boolean): HealthAnswer {
  return operator ? { ok: true, ...source.counters() } : { ok: true };
}

const BEARER = 'Bearer ';

/** Whether `authorization` carries the operator token. */
export function holdsOperatorToken(authorization: string | undefined, operatorToken: string | undefined): boolean {
  if (operatorToken === undefined || authorization === undefined || !authorization.startsWith(BEARER)) {
    return false;
  }
  return sameSecret(authorization.slice(BEARER.length), operatorToken);
}
