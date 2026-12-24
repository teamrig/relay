// The relay's time, behind a port so specs set it: every answer carries it, and tokens, challenges and expiry read it.

export interface Clock {
  /** Milliseconds since 1970-01-01 UTC. */
  now(): number;
}

export const systemClock: Clock = { now: () => Date.now() };
