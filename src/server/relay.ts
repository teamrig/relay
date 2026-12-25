// Starts and stops the relay's listeners: the public one on the configured address, and the operator one, when a
// port is set, on 127.0.0.1 only. Timeouts are short, so a client that opens a connection and sends slowly cannot
// hold it for Node's five-minute default.

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Admission } from './admission.ts';
import { type AppDeps, createHandler, type Log } from './app.ts';
import { Challenges } from './challenges.ts';
import type { Clock } from './clock.ts';
import type { RelayConfig, RelayLimits } from './config.ts';
import type { HealthCounters } from './health.ts';
import { Login } from './login.ts';
import type { RandomSource } from './random.ts';
import { Tokens } from './tokens.ts';

export const OPERATOR_HOST = '127.0.0.1';
const HEADERS_TIMEOUT_MS = 10_000;
const REQUEST_TIMEOUT_MS = 30_000;
const KEEP_ALIVE_TIMEOUT_MS = 5_000;

export interface ListenAddress {
  readonly host: string;
  readonly port: number;
}

export interface RunningRelay {
  readonly publicAddress: ListenAddress;
  readonly operatorAddress: ListenAddress | undefined;
  close(): Promise<void>;
}

/** What the mailboxes count; the logins count their own failures. */
export interface MailboxSource {
  counters(): Omit<HealthCounters, 'loginFailures'>;
}

export interface RelayDeps {
  readonly clock: Clock;
  readonly random: RandomSource;
  readonly admission: Admission;
  readonly mailboxes: MailboxSource;
  readonly operatorToken: string | undefined;
  readonly log: Log;
}

export type RelaySettings = Pick<RelayConfig, 'host' | 'port' | 'origin' | 'operatorPort'> & {
  readonly limits: Pick<RelayLimits, 'openChallenges' | 'jsonBodyBytes'>;
};

/** Binds the address; the caller adds the handler in the same turn, before any request can be read. */
function listen(host: string, port: number): Promise<Server> {
  const server = createServer();
  server.headersTimeout = HEADERS_TIMEOUT_MS;
  server.requestTimeout = REQUEST_TIMEOUT_MS;
  server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve(server);
    });
  });
}

function addressOf(server: Server): ListenAddress {
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('the relay listens on TCP, so its address has a host and a port');
  }
  const info: AddressInfo = address;
  return { host: info.address, port: info.port };
}

function stop(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error === undefined ? resolve() : reject(error)));
    server.closeIdleConnections();
  });
}

function createApp(settings: RelaySettings, deps: RelayDeps, origin: string): AppDeps {
  const { clock, random, admission, mailboxes, operatorToken, log } = deps;
  const login = new Login({
    origin,
    admission,
    challenges: new Challenges(clock, random, settings.limits.openChallenges),
    tokens: new Tokens(clock, random, admission),
  });
  const health = { counters: () => ({ ...mailboxes.counters(), loginFailures: login.failures }) };
  return { clock, health, operatorToken, login, jsonBodyBytes: settings.limits.jsonBodyBytes, log };
}

export async function startRelay(settings: RelaySettings, deps: RelayDeps): Promise<RunningRelay> {
  const publicServer = await listen(settings.host, settings.port);
  // With port 0 the system picks the port, so an unset origin is known only now; URL leaves out port 80.
  const origin = settings.origin ?? new URL(`http://127.0.0.1:${addressOf(publicServer).port}`).origin;
  const app = createApp(settings, deps, origin);
  publicServer.on('request', createHandler(app, 'public'));
  let operatorServer: Server | undefined;
  if (settings.operatorPort !== undefined) {
    try {
      operatorServer = await listen(OPERATOR_HOST, settings.operatorPort);
      operatorServer.on('request', createHandler(app, 'operator'));
    } catch (error) {
      await stop(publicServer);
      throw error;
    }
  }
  const servers = operatorServer === undefined ? [publicServer] : [publicServer, operatorServer];
  return {
    publicAddress: addressOf(publicServer),
    operatorAddress: operatorServer === undefined ? undefined : addressOf(operatorServer),
    close: async () => {
      await Promise.all(servers.map(stop));
    },
  };
}
