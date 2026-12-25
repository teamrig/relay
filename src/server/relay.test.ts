import assert from 'node:assert/strict';
import { createServer, request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { FakeAdmission, FakeClock, fakeHome, fakeRandom } from '../testing/fakes.ts';
import { memberOf, signedLogin, textOf } from '../testing/login.ts';
import { fromBase64url, toBase64url } from '../wire/base64url.ts';
import { homeId } from '../wire/keys.ts';
import { RELAY_TIME_HEADER } from './app.ts';
import {
  type ListenAddress,
  type MailboxSource,
  OPERATOR_HOST,
  type RelayDeps,
  type RelaySettings,
  type RunningRelay,
  startRelay,
} from './relay.ts';

const NOW = 1_766_300_000_000;
const TOKEN = 'operator-token-of-at-least-32-chars';
const HELD: ReturnType<MailboxSource['counters']> = {
  mailboxes: 1,
  envelopes: 3,
  bytes: 900,
  oldestAgeSeconds: 12,
  quotaRefusals: 5,
};
const COUNTERS = { ...HELD, loginFailures: 0 };
const settings: RelaySettings = {
  host: '127.0.0.1',
  port: 0,
  origin: undefined,
  operatorPort: 0,
  limits: { openChallenges: 10, jsonBodyBytes: 1024 },
};
const home = fakeHome(1);
const stranger = fakeHome(9);

function depsWith(changes: Partial<RelayDeps> = {}): RelayDeps {
  return {
    clock: new FakeClock(NOW),
    random: fakeRandom(),
    admission: new FakeAdmission([home.publicKey]),
    mailboxes: { counters: () => HELD },
    operatorToken: TOKEN,
    log: (line) => assert.fail(line),
    ...changes,
  };
}

function operatorOf(relay: RunningRelay): ListenAddress {
  assert.ok(relay.operatorAddress !== undefined);
  return relay.operatorAddress;
}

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

async function post(address: ListenAddress, path: string, body: string): Promise<{ status: number; body: unknown }> {
  const answer = await call(address, path, { method: 'POST', body });
  return { status: answer.status, body: answer.body };
}

async function challengeOf(address: ListenAddress): Promise<Uint8Array> {
  const challenge = fromBase64url(textOf((await post(address, '/v1/login/challenge', '{}')).body, 'challenge'));
  assert.ok(challenge);
  return challenge;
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
    relay = await startRelay(settings, depsWith());
    operator = operatorOf(relay);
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

  it('refuses a body over the cap as too-large, and serves the next call', async () => {
    const answer = await post(relay.publicAddress, '/v1/login', 'x'.repeat(4096));
    assert.deepEqual(answer, { status: 413, body: { code: 'too-large' } });
    assert.equal((await call(relay.publicAddress, '/v1/health')).status, 200);
  });
});

describe('a login over HTTP, with no origin set', () => {
  it('takes one signed for the bound port, and counts a refused one for the operator', async () => {
    const relay = await startRelay(settings, depsWith());
    try {
      const { publicAddress } = relay;
      const origin = `http://127.0.0.1:${publicAddress.port}`;
      const good = signedLogin(home, await challengeOf(publicAddress), origin);
      const taken = await post(publicAddress, '/v1/login', JSON.stringify(good));
      assert.equal(taken.status, 200);
      assert.equal(memberOf(taken.body, 'homeId'), toBase64url(homeId(home.publicKey)));
      assert.deepEqual((await call(operatorOf(relay), '/v1/health')).body, { ok: true, ...COUNTERS });

      const refused = signedLogin(stranger, await challengeOf(publicAddress), origin);
      assert.deepEqual(await post(publicAddress, '/v1/login', JSON.stringify(refused)), {
        status: 403,
        body: { code: 'not-admitted' },
      });
      assert.deepEqual((await call(operatorOf(relay), '/v1/health')).body, { ok: true, ...COUNTERS, loginFailures: 1 });
    } finally {
      await relay.close();
    }
  });
});

describe('a call that fails inside the relay', () => {
  it('answers internal, logs one line without the message, and serves on', async () => {
    const lines: string[] = [];
    const mailboxes: MailboxSource = {
      counters: () => {
        throw new RangeError('what a caller sent');
      },
    };
    const relay = await startRelay(settings, depsWith({ mailboxes, log: (line) => lines.push(line) }));
    try {
      const answer = await call(operatorOf(relay), '/v1/health');
      assert.equal(answer.status, 500);
      assert.deepEqual(answer.body, { code: 'internal' });
      assert.equal(answer.headers.get(RELAY_TIME_HEADER), String(NOW));
      assert.equal(lines.length, 1);
      assert.match(lines.join(), /^a call failed: RangeError at /);
      assert.ok(!lines.join().includes('what a caller sent'));
      assert.equal((await call(relay.publicAddress, '/v1/health')).status, 200);
    } finally {
      await relay.close();
    }
  });
});

describe('startRelay with no operator port', () => {
  it('opens only the public listener', async () => {
    const relay = await startRelay({ ...settings, operatorPort: undefined }, depsWith());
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
      await assert.rejects(startRelay({ ...settings, operatorPort: taken.port }, depsWith()), {
        code: 'EADDRINUSE',
      });
    } finally {
      await new Promise<void>((resolve) => blocker.close(() => resolve()));
    }
  });
});
