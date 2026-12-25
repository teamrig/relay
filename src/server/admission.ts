// Who may log in, as contract/protocol.md (Admission) writes it: the homes registered in the admission file, or whoever
// sends the operator's admission token. The file is read again at each question, so a home taken out of it is refused
// from the next call on, with no restart. A file that is missing or cannot be read admits nobody.

import { readFileSync } from 'node:fs';
import { fromBase64url, toBase64url } from '../wire/base64url.ts';
import { ED25519_KEY_BYTES } from '../wire/keys.ts';
import type { AdmissionSetting } from './config.ts';
import { sameSecret } from './secret.ts';

export interface Admission {
  /** Whether a home that proved `publicKey` may log in; `admissionToken` is what its login sent. */
  admits(publicKey: Uint8Array, admissionToken: string | undefined): boolean;
  /** Whether a home that logged in before may still act. */
  stillAdmits(publicKey: Uint8Array): boolean;
}

export interface AdmissionLines {
  /** The admitted public keys, in base64url. */
  readonly keys: ReadonlySet<string>;
  /** The numbers, from 1, of the lines that admit nobody and are neither blank nor a comment. */
  readonly badLines: readonly number[];
}

const ADMIT_LINE = /^admit[ \t]+(\S+)$/;

export function parseAdmission(text: string): AdmissionLines {
  const keys = new Set<string>();
  const badLines: number[] = [];
  // trim also drops the carriage return of a file written on Windows, and a byte order mark.
  for (const [index, line] of text.split('\n').map((raw) => raw.trim()).entries()) {
    if (line === '' || line.startsWith('#')) {
      continue;
    }
    const key = ADMIT_LINE.exec(line)?.[1];
    if (key === undefined || fromBase64url(key, ED25519_KEY_BYTES) === undefined) {
      badLines.push(index + 1);
      continue;
    }
    keys.add(key);
  }
  return { keys, badLines };
}

function readAdmission(path: string): AdmissionLines | undefined {
  try {
    return parseAdmission(readFileSync(path, 'utf8'));
  } catch {
    return undefined;
  }
}

export function createAdmission(setting: AdmissionSetting): Admission {
  if (setting.kind === 'token') {
    const held = setting.token;
    return {
      admits: (_publicKey, admissionToken) => admissionToken !== undefined && sameSecret(admissionToken, held),
      // A new token comes with a redeploy, and a restarted relay holds no login of the old one.
      stillAdmits: () => true,
    };
  }
  const registered = (publicKey: Uint8Array): boolean =>
    readAdmission(setting.path)?.keys.has(toBase64url(publicKey)) ?? false;
  return { admits: registered, stillAdmits: registered };
}

/** What the operator should know at start: a line is named by its number, never its text, since it may name a home. */
export function admissionWarnings(setting: AdmissionSetting): readonly string[] {
  if (setting.kind === 'token') {
    return [];
  }
  const lines = readAdmission(setting.path);
  if (lines === undefined) {
    return ['the admission file is missing or cannot be read, so no home can log in until it is there'];
  }
  return lines.badLines.map((line) => `line ${line} of the admission file is not "admit <publicKey>" and admits nobody`);
}
