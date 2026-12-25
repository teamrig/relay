import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { sameSecret } from './secret.ts';

describe('sameSecret', () => {
  it('takes only the same text, whatever the length of the other', () => {
    assert.equal(sameSecret('one value', 'one value'), true);
    for (const other of ['one valuE', 'one value ', 'one valu', '']) {
      assert.equal(sameSecret(other, 'one value'), false, JSON.stringify(other));
    }
  });
});
