import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, request as httpRequest, type Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import { isObjectOf, type JsonBody, readJsonBody } from './json-body.ts';

const MAX_BYTES = 32;

describe('readJsonBody', () => {
  let server: Server;
  let port: number;
  let onRequest: (request: IncomingMessage) => void;

  before(async () => {
    server = createServer((request, response) => {
      onRequest(request);
      request.on('end', () => response.end());
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    assert.ok(address !== null && typeof address !== 'string');
    port = address.port;
  });

  after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  function read(): Promise<JsonBody> {
    return new Promise((resolve, reject) => {
      onRequest = (request) => {
        readJsonBody(request, MAX_BYTES).then(resolve, reject);
      };
    });
  }

  async function post(body: string | Uint8Array): Promise<JsonBody> {
    const result = read();
    const response = await fetch(`http://127.0.0.1:${port}/`, { method: 'POST', body });
    await response.arrayBuffer();
    return result;
  }

  it('reads a body of up to the cap', async () => {
    const body = JSON.stringify('x'.repeat(MAX_BYTES - 2));
    assert.equal(Buffer.byteLength(body), MAX_BYTES);
    assert.deepEqual(await post(body), { kind: 'json', value: 'x'.repeat(MAX_BYTES - 2) });
  });

  it('refuses a body one byte over the cap as too-large', async () => {
    assert.deepEqual(await post(JSON.stringify('x'.repeat(MAX_BYTES - 1))), { kind: 'refused', code: 'too-large' });
  });

  it('refuses no body, broken JSON, bytes that are not UTF-8 and a byte order mark as malformed', async () => {
    const bodies = ['', '{"a":', Uint8Array.of(0x22, 0xff, 0x22), Uint8Array.of(0xef, 0xbb, 0xbf, 0x7b, 0x7d)];
    for (const [index, body] of bodies.entries()) {
      assert.deepEqual(await post(body), { kind: 'refused', code: 'malformed' }, `body ${index}`);
    }
  });

  it('settles as gone when the caller hangs up before the end', { timeout: 20_000 }, async () => {
    const result = read();
    const request = httpRequest({ host: '127.0.0.1', port, method: 'POST', headers: { 'content-length': 20 } });
    request.on('error', () => undefined);
    request.write('{"a":');
    await new Promise<void>((resolve) => server.once('request', () => resolve()));
    request.destroy();
    assert.deepEqual(await result, { kind: 'gone' });
  });
});

describe('isObjectOf', () => {
  it('takes an object with no member but the names', () => {
    assert.equal(isObjectOf({}, []), true);
    assert.equal(isObjectOf({ a: 1 }, ['a', 'b']), true);
  });

  it('refuses another member, and what is no object', () => {
    assert.equal(isObjectOf({ a: 1, c: 1 }, ['a', 'b']), false);
    for (const value of [null, [], 'a', 1, undefined]) {
      assert.equal(isObjectOf(value, ['a']), false, JSON.stringify(value));
    }
  });
});
