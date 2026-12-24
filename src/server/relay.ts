// Starts and stops the relay's listeners: the public one on the configured address, and the operator one, when a
// port is set, on 127.0.0.1 only. Timeouts are short, so a client that opens a connection and sends slowly cannot
// hold it for Node's five-minute default.

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type AppDeps, createHandler, type ListenerKind } from './app.ts';
import type { RelayConfig } from './config.ts';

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

function listen(deps: AppDeps, kind: ListenerKind, host: string, port: number): Promise<Server> {
  const server = createServer(createHandler(deps, kind));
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

export async function startRelay(
  config: Pick<RelayConfig, 'host' | 'port' | 'operatorPort'>,
  deps: AppDeps,
): Promise<RunningRelay> {
  const publicServer = await listen(deps, 'public', config.host, config.port);
  let operatorServer: Server | undefined;
  if (config.operatorPort !== undefined) {
    try {
      operatorServer = await listen(deps, 'operator', OPERATOR_HOST, config.operatorPort);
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
