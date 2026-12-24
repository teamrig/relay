// The relay API's request handler: routes each call and writes every answer the way contract/protocol.md (The relay
// API) asks, the relay's time header on each and a refusal as a code, never text. One handler serves each listener;
// the operator listener, bound to 127.0.0.1, is the only one whose health answer carries the counters unasked.

import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Clock } from './clock.ts';
import { type HealthSource, healthAnswer, holdsOperatorToken } from './health.ts';

export const RELAY_TIME_HEADER = 'teamrig-relay-time';

export type ListenerKind = 'public' | 'operator';

export interface AppDeps {
  readonly clock: Clock;
  readonly health: HealthSource;
  readonly operatorToken: string | undefined;
}

/** The refusal codes the relay writes; contract/protocol.md says which call answers each. */
export type RefusalCode = 'not-found';

const REFUSAL_STATUS: { readonly [C in RefusalCode]: number } = { 'not-found': 404 };

export type RequestHandler = (request: IncomingMessage, response: ServerResponse) => void;

function send(response: ServerResponse, clock: Clock, status: number, body: object): void {
  const text = JSON.stringify(body);
  response.writeHead(status, {
    [RELAY_TIME_HEADER]: String(clock.now()),
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store',
  });
  response.end(text);
}

function refuse(response: ServerResponse, clock: Clock, code: RefusalCode): void {
  send(response, clock, REFUSAL_STATUS[code], { code });
}

/** The path a call names, or undefined for a target URL cannot parse, such as `//`: anyone can send one. */
function pathOf(request: IncomingMessage): string | undefined {
  // The base only lets URL parse a request target; its host is never read.
  return URL.parse(request.url ?? '/', 'http://relay.invalid')?.pathname;
}

export function createHandler(deps: AppDeps, listener: ListenerKind): RequestHandler {
  return (request, response) => {
    // A body this shell does not read is drained, so the connection can serve the next call.
    request.resume();
    if (request.method === 'GET' && pathOf(request) === '/v1/health') {
      const operator =
        listener === 'operator' || holdsOperatorToken(request.headers.authorization, deps.operatorToken);
      send(response, deps.clock, 200, healthAnswer(deps.health, operator));
      return;
    }
    refuse(response, deps.clock, 'not-found');
  };
}
