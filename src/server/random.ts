// Where challenges and tokens come from, behind a port so a spec can log in with the contract's fixed challenge.

import { randomBytes } from 'node:crypto';

export type RandomSource = (length: number) => Uint8Array;

export const systemRandom: RandomSource = (length) => new Uint8Array(randomBytes(length));
