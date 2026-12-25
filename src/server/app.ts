// The relay API's request handler: routes each call and writes every answer the way contract/protocol.md (The relay
// API) asks, the relay's time header on each and a refusal as a code, never text. One handler serves each listener;
// the operator listener, bound to 127.0.0.1, is the only one whose health answer carries the counters unasked.

import type { IncomingMessage, ServerResponse } from 'node:http';
import { accept, type Answer, refuse } from './answer.ts';
import type { Clock } from './clock.ts';
import { type HealthSource, healthAnswer, holdsOperatorToken } from './health.ts';
import { readJsonBody } from './json-body.ts';
import type { Login } from './login.ts';

export const RELAY_TIME_HEADER = 'teamrig-relay-time';

export type ListenerKind = 'public' | 'operator';

/** Writes one line for the operator; no line names a home, a token or anything a caller sent. */
export type Log = (line: string) => void;

export interface AppDeps {
  readonly clock: Clock;
  readonly health: HealthSource;
  readonly operatorToken: string | undefined;
  readonly login: Pick<Login, 'challenge' | 'login'>;
  /** The largest JSON body, in bytes. */
  readonly jsonBodyBytes: number;
  readonly log: Log;
}

export type RequestHandler = (request: IncomingMessage, response: ServerResponse) => void;

function send(response: ServerResponse, clock: Clock, { status, body }: Answer): void {
  const text = JSON.stringify(body);
  response.writeHead(status, {
    [RELAY_TIME_HEADER]: String(clock.now()),
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store',
  });
  response.end(text);
}

/** The path a call names, or undefined for a target URL cannot parse, such as `//`: anyone can send one. */
function pathOf(request: IncomingMessage): string | undefined {
  // The base only lets URL parse a request target; its host is never read.
  return URL.parse(request.url ?? '/', 'http://relay.invalid')?.pathname;
}

/** What `call` answers to the request's JSON body, or undefined when the caller hung up. */
async function answerJson(
  request: IncomingMessage,
  maxBytes: number,
  call: (body: unknown) => Answer,
): Promise<Answer | undefined> {
  const body = await readJsonBody(request, maxBytes);
  switch (body.kind) {
    case 'json':
      return call(body.value);
    case 'refused':
      return refuse(body.code);
    case 'gone':
      return undefined;
  }
}

async function answerTo(request: IncomingMessage, deps: AppDeps, listener: ListenerKind): Promise<Answer | undefined> {
  switch (`${request.method} ${pathOf(request)}`) {
    case 'GET /v1/health': {
      const operator =
        listener === 'operator' || holdsOperatorToken(request.headers.authorization, deps.operatorToken);
      return accept(healthAnswer(deps.health, operator));
    }
    case 'POST /v1/login/challenge':
      return answerJson(request, deps.jsonBodyBytes, (body) => deps.login.challenge(body));
    case 'POST /v1/login':
      return answerJson(request, deps.jsonBodyBytes, (body) => deps.login.login(body));
    default:
      return refuse('not-found');
  }
}

/** Names a fault by its error's name and the code line it came from, never its message, which may quote a caller. */
export function describeFault(error: unknown): string {
  if (!(error instanceof Error)) {
    return 'a call failed on a thrown value that is no error';
  }
  const stack = error.stack ?? '';
  const messageAt = stack.indexOf(error.message);
  // The frames are looked for after the message only, as a message can hold a line that looks like one.
  const frames = messageAt === -1 ? '' : stack.slice(messageAt + error.message.length);
  const frame = frames.split('\n').find((line) => line.startsWith('    at '));
  return `a call failed: ${error.name}${frame === undefined ? '' : ` ${frame.trim()}`}`;
}

export function createHandler(deps: AppDeps, listener: ListenerKind): RequestHandler {
  const serve = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    let answer: Answer | undefined;
    try {
      answer = await answerTo(request, deps, listener);
    } catch (error) {
      // Uncaught, a fault in one call would end the process and with it every other home's calls.
      deps.log(describeFault(error));
      answer = refuse('internal');
    }
    if (answer !== undefined) {
      send(response, deps.clock, answer);
    }
    // A body no call read is drained, so the connection can serve the next call.
    request.resume();
  };
  return (request, response) => {
    void serve(request, response);
  };
}
