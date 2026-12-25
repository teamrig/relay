import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { describeFault } from './app.ts';

describe('describeFault', () => {
  it('names the error and its code line, never its message', () => {
    const line = describeFault(new TypeError('a secret\n    at a line of the message'));
    assert.match(line, /^a call failed: TypeError at .*app\.test\.ts/);
    assert.ok(!line.includes('secret') && !line.includes('of the message'), line);
  });

  it('leaves the code line out when the stack does not hold the message', () => {
    const error = new Error('first');
    // A runtime may write the stack at its first read, so it is read before the message changes.
    assert.match(error.stack ?? '', /^Error: first/);
    error.message = 'changed later';
    assert.equal(describeFault(error), 'a call failed: Error');
  });

  it('says nothing of a thrown value that is no error', () => {
    assert.equal(describeFault('a secret'), 'a call failed on a thrown value that is no error');
  });
});
