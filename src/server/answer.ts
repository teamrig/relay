// What a call answers: a body, or a refusal as contract/protocol.md (The relay API) names it, a code and never text.

/** Each refusal code the relay writes, with its status; the contract says which call answers which. */
export const REFUSAL_STATUS = {
  malformed: 400,
  challenge: 401,
  'bad-signature': 401,
  origin: 401,
  'not-admitted': 403,
  'not-found': 404,
  'too-large': 413,
  'rate-limited': 429,
  internal: 500,
} as const;

export type RefusalCode = keyof typeof REFUSAL_STATUS;

export interface Answer {
  readonly status: number;
  readonly body: object;
}

export function accept(body: object): Answer {
  return { status: 200, body };
}

/** `retryAfter`, in seconds, goes with a limit. */
export function refuse(code: RefusalCode, retryAfter?: number): Answer {
  return { status: REFUSAL_STATUS[code], body: retryAfter === undefined ? { code } : { code, retryAfter } };
}
