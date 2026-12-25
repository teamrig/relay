// Compares a secret a caller sent with one the relay holds. Both sides are hashed first, so the compare takes the same
// time whatever the given value's length and wherever it first differs.

import { createHash, timingSafeEqual } from 'node:crypto';

function digest(text: string): Buffer {
  return createHash('sha256').update(text, 'utf8').digest();
}

export function sameSecret(given: string, held: string): boolean {
  return timingSafeEqual(digest(given), digest(held));
}
