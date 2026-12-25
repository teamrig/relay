// Reads a call's JSON body as contract/protocol.md (JSON bodies) asks. Past the cap it keeps nothing more in memory and
// answers at once, while the rest of the body is still drained so the connection can carry the answer.

import type { IncomingMessage } from 'node:http';

export type JsonBody =
  | { readonly kind: 'json'; readonly value: unknown }
  | { readonly kind: 'refused'; readonly code: 'malformed' | 'too-large' }
  /** The caller hung up before the end, so nobody is there to answer. */
  | { readonly kind: 'gone' };

function parse(bytes: Buffer): JsonBody {
  try {
    // fatal refuses bytes that are not UTF-8; ignoreBOM keeps a byte order mark in the text, which JSON.parse refuses.
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    const value: unknown = JSON.parse(text);
    return { kind: 'json', value };
  } catch {
    return { kind: 'refused', code: 'malformed' };
  }
}

export function readJsonBody(request: IncomingMessage, maxBytes: number): Promise<JsonBody> {
  return new Promise((resolve) => {
    let chunks: Buffer[] = [];
    let size = 0;
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        chunks = [];
        resolve({ kind: 'refused', code: 'too-large' });
        return;
      }
      chunks.push(chunk);
    });
    // A promise settles once, so an end after the refusal above, or a close after the end, changes nothing.
    request.on('end', () => resolve(parse(Buffer.concat(chunks))));
    request.on('error', () => resolve({ kind: 'gone' }));
    request.on('close', () => resolve({ kind: 'gone' }));
  });
}

export type JsonObject = Readonly<Record<string, unknown>>;

/** Whether `value` is a JSON object with no member but those `names` lists: the contract refuses an unknown one. */
export function isObjectOf(value: unknown, names: readonly string[]): value is JsonObject {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).every((name) => names.includes(name))
  );
}
