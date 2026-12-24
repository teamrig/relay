import assert from 'node:assert/strict';
import { createServer, request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { RELAY_TIME_HEADER } from './app.ts';
import type { HealthCounters } from './health.ts';
import { type ListenAddress, OPERATOR_HOST, type RunningRelay, startRelay } from './relay.ts';

const NOW = 1_766_300_000_000;
const TOKEN = 'operator-token-of-at-least-32-chars';
const COUNTERS: HealthCounters = {
  mailboxes: 1,
  envelopes: 3,
  bytes: 900,
  oldestAgeSeconds: 12,
  loginFailures: 4,
  quotaRefusals: 5,
};
const deps = { clock: { now: () => NOW }, health: { counters: () => COUNTERS }, operatorToken: TOKEN };

function urlOf(address: ListenAddress, path: string): string {
  return `http://${address.host}:${address.port}${path}`;
}

async function call(
  address: ListenAddress,
  path: string,
  init: RequestInit = {},
): Promise<{ status: number; body: unknown; headers: Headers }> {
  const response = await fetch(urlOf(address, path), init);
  return { status: response.status, body: await response.json(), headers: response.headers };
}

/** Sends `target` as written: fetch would resolve it to another URL first. */
function callRaw(address: ListenAddress, target: string, signal: AbortSignal): Promise<{ status: number | undefined; body: unknown }> {
  return new Promise((resolve, reject) => {
    const request = httpRequest({ host: address.host, port: address.port, path: target, agent: false, signal }, (response) => {
      let text = '';
      response.setEncoding('utf8');
      response.on('data', (chunk: string) => {
        text += chunk;
      });
      response.on('end', () => {
        const body: unknown = JSON.parse(text);
        resolve({ status: response.statusCode, body });
      });
      response.on('error', reject);
    });
    request.on('error', reject);
    request.end();
  });
}

describe('startRelay', () => {
  let relay: RunningRelay;
  let operator: ListenAddress;

  before(async () => {
    relay = await startRelay({ host: '127.0.0.1', port: 0, operatorPort: 0 }, deps);
    assert.ok(relay.operatorAddress !== undefined);
    operator = relay.operatorAddress;
  });

  after(async () => {
    await relay.close();
  });

  it('answers a stranger health with only that it is up, and the relay time', async () => {
    const answer = await call(relay.publicAddress, '/v1/health');
    assert.equal(answer.status, 200);
    assert.deepEqual(answer.body, { ok: true });
    assert.equal(answer.headers.get(RELAY_TIME_HEADER), String(NOW));
    assert.equal(answer.headers.get('content-type'), 'application/json; charset=utf-8');
    assert.equal(answer.headers.get('cache-control'), 'no-store');
  });

  it('gives the counters to a caller with the operator token', async () => {
    const answer = await call(relay.publicAddress, '/v1/health', { headers: { authorization: `Bearer ${TOKEN}` } });
    assert.deepEqual(answer.body, { ok: true, ...COUNTERS });
  });

  it('gives no counters for a wrong token', async () => {
    const answer = await call(relay.publicAddress, '/v1/health', { headers: { authorization: 'Bearer wrong' } });
    assert.deepEqual(answer.body, { ok: true });
  });

  it('gives the counters on the operator listener, bound to 127.0.0.1, with no token', async () => {
    assert.equal(operator.host, OPERATOR_HOST);
    const answer = await call(operator, '/v1/health');
    assert.deepEqual(answer.body, { ok: true, ...COUNTERS });
  });

  it('reads health with a query string as health', async () => {
    assert.deepEqual((await call(relay.publicAddress, '/v1/health?x=1')).body, { ok: true });
  });

  for (const [method, path] of [
    ['GET', '/'],
    ['GET', '/v1/health/'],
    ['GET', '/v2/health'],
    ['POST', '/v1/health'],
    ['GET', '/v1/envelopes'],
  ] as const) {
    it(`refuses ${method} ${path} as not-found, with the relay time`, async () => {
      const answer = await call(relay.publicAddress, path, { method });
      assert.equal(answer.status, 404);
      assert.deepEqual(answer.body, { code: 'not-found' });
      assert.equal(answer.headers.get(RELAY_TIME_HEADER), String(NOW));
    });
  }

  // URL refuses these targets, and a handler that throws ends the process: one call by a stranger would stop the relay.
  for (const target of ['//', '//:80', '//[/v1/health']) {
    it(`refuses the unparsable target ${target} as not-found, and serves on`, { timeout: 20_000 }, async (t) => {
      assert.deepEqual(await callRaw(relay.publicAddress, target, t.signal), { status: 404, body: { code: 'not-found' } });
      assert.equal((await call(relay.publicAddress, '/v1/health')).status, 200);
    });
  }

  it('serves the next call on a connection whose body it did not read', async () => {
    const first = await call(relay.publicAddress, '/v1/envelopes', { method: 'POST', body: 'x'.repeat(4096) });
    assert.equal(first.status, 404);
    assert.equal((await call(relay.publicAddress, '/v1/health')).status, 200);
  });
});

describe('startRelay with no operator port', () => {
  it('opens only the public listener', async () => {
    const relay = await startRelay({ host: '127.0.0.1', port: 0, operatorPort: undefined }, deps);
    try {
      assert.equal(relay.operatorAddress, undefined);
      assert.deepEqual((await call(relay.publicAddress, '/v1/health')).body, { ok: true });
    } finally {
      await relay.close();
    }
  });
});

describe('startRelay when the operator port is taken', () => {
  it('fails the start with the listen error', async () => {
    const blocker = createServer();
    await new Promise<void>((resolve) => blocker.listen(0, OPERATOR_HOST, resolve));
    const address = blocker.address();
    assert.ok(address !== null && typeof address !== 'string');
    const taken: AddressInfo = address;
    try {
      await assert.rejects(startRelay({ host: '127.0.0.1', port: 0, operatorPort: taken.port }, deps), {
        code: 'EADDRINUSE',
      });
    } finally {
      await new Promise<void>((resolve) => blocker.close(() => resolve()));
    }
  });
});
