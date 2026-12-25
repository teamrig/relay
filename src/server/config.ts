// The relay's settings, read once at start from TEAMRIG_RELAY_* environment variables. Every limit the contract's
// Limits section names has a default here and in the README, so a relay started with no settings runs safely on
// 127.0.0.1. A bad value stops the start: the problem names the variable, never its value, since some are secrets.

import { join } from 'node:path';

export interface RelayLimits {
  /** The largest envelope, in bytes. */
  readonly blobBytes: number;
  /** Posts one home may make in an hour. */
  readonly postsPerHomePerHour: number;
  /** Envelopes one mailbox holds. */
  readonly mailboxEnvelopes: number;
  /** Bytes one mailbox holds. */
  readonly mailboxBytes: number;
  /** The share of a recipient's mailbox one sender may fill, in percent. */
  readonly senderSharePercent: number;
  /** Bytes the whole relay stores. */
  readonly storageBytes: number;
  /** Challenges one address may ask for in a minute. */
  readonly challengesPerAddressPerMinute: number;
  /** Logins one address may try in a minute. */
  readonly loginsPerAddressPerMinute: number;
  /** Posts one address may make in a minute. */
  readonly postsPerAddressPerMinute: number;
  /** Challenges held open at once, across every address. */
  readonly openChallenges: number;
  /** The most envelopes one fetch answers. */
  readonly fetchEnvelopes: number;
  /** The largest JSON body, in bytes. */
  readonly jsonBodyBytes: number;
}

/** Who may log in: the homes a file registers, or whoever sends the operator's token. */
export type AdmissionSetting =
  | { readonly kind: 'file'; readonly path: string }
  | { readonly kind: 'token'; readonly token: string };

export interface RelayConfig {
  /** The address the public listener binds. */
  readonly host: string;
  readonly port: number;
  /** The origin homes dial and sign their logins for; absent only on 127.0.0.1, where the bound port makes it. */
  readonly origin: string | undefined;
  readonly admission: AdmissionSetting;
  /** A second listener, always on 127.0.0.1, whose health answer carries the counters; absent when unset. */
  readonly operatorPort: number | undefined;
  /** The folder the mailboxes live in. */
  readonly dataDir: string;
  /** The token that shows the counters on the public listener; absent when unset. */
  readonly operatorToken: string | undefined;
  readonly limits: RelayLimits;
}

export type ConfigResult =
  | { readonly ok: true; readonly config: RelayConfig }
  | { readonly ok: false; readonly problems: readonly string[] };

export type Environment = Readonly<Record<string, string | undefined>>;

const PREFIX = 'TEAMRIG_RELAY_';
const KIB = 1024;
const MIB = 1024 * KIB;
const GIB = 1024 * MIB;

export interface LimitSetting {
  /** The variable's name after TEAMRIG_RELAY_. */
  readonly name: string;
  readonly fallback: number;
}

/** Each limit's variable and default; the README's settings table lists the same rows. */
export const LIMIT_SETTINGS: { readonly [K in keyof RelayLimits]: LimitSetting } = {
  blobBytes: { name: 'BLOB_BYTES', fallback: 256 * KIB },
  postsPerHomePerHour: { name: 'POSTS_PER_HOME_PER_HOUR', fallback: 600 },
  mailboxEnvelopes: { name: 'MAILBOX_ENVELOPES', fallback: 2000 },
  mailboxBytes: { name: 'MAILBOX_BYTES', fallback: 5 * MIB },
  senderSharePercent: { name: 'SENDER_SHARE_PERCENT', fallback: 50 },
  storageBytes: { name: 'STORAGE_BYTES', fallback: GIB },
  challengesPerAddressPerMinute: { name: 'CHALLENGES_PER_ADDRESS_PER_MINUTE', fallback: 30 },
  loginsPerAddressPerMinute: { name: 'LOGINS_PER_ADDRESS_PER_MINUTE', fallback: 30 },
  postsPerAddressPerMinute: { name: 'POSTS_PER_ADDRESS_PER_MINUTE', fallback: 300 },
  openChallenges: { name: 'OPEN_CHALLENGES', fallback: 1000 },
  fetchEnvelopes: { name: 'FETCH_ENVELOPES', fallback: 100 },
  jsonBodyBytes: { name: 'JSON_BODY_BYTES', fallback: 64 * KIB },
};

export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_PORT = 8080;
export const DEFAULT_DATA_DIR = 'data';
/** The admission file's name in the data folder, when no other path is set. */
export const DEFAULT_ADMISSION_FILE = 'admission.txt';
const LOOPBACK = '127.0.0.1';
const MAX_PORT = 65535;
// A token shorter than this is guessable by a stranger who can call as often as the rate limits allow.
const MIN_TOKEN_LENGTH = 32;
const DIGITS = /^(?:0|[1-9][0-9]*)$/;

class Reader {
  readonly problems: string[] = [];
  private readonly env: Environment;

  constructor(env: Environment) {
    this.env = env;
  }

  text(name: string): string | undefined {
    const value = this.env[PREFIX + name];
    return value === undefined || value === '' ? undefined : value;
  }

  token(name: string): string | undefined {
    const value = this.text(name);
    if (value !== undefined && value.length < MIN_TOKEN_LENGTH) {
      this.problems.push(`${PREFIX}${name} must be at least ${MIN_TOKEN_LENGTH} characters`);
    }
    return value;
  }

  /** A whole number from `min` to `max`, written in plain decimal digits, or `fallback` when unset. */
  whole(name: string, fallback: number, min: number, max: number = Number.MAX_SAFE_INTEGER): number {
    const value = this.text(name);
    if (value === undefined) {
      return fallback;
    }
    const parsed = DIGITS.test(value) ? Number(value) : Number.NaN;
    if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
      this.problems.push(`${PREFIX}${name} must be a whole number from ${min} to ${max}`);
      return fallback;
    }
    return parsed;
  }
}

function readLimits(reader: Reader): RelayLimits {
  const read = (key: keyof RelayLimits, max?: number): number => {
    const setting = LIMIT_SETTINGS[key];
    return reader.whole(setting.name, setting.fallback, 1, max);
  };
  return {
    blobBytes: read('blobBytes'),
    postsPerHomePerHour: read('postsPerHomePerHour'),
    mailboxEnvelopes: read('mailboxEnvelopes'),
    mailboxBytes: read('mailboxBytes'),
    senderSharePercent: read('senderSharePercent', 100),
    storageBytes: read('storageBytes'),
    challengesPerAddressPerMinute: read('challengesPerAddressPerMinute'),
    loginsPerAddressPerMinute: read('loginsPerAddressPerMinute'),
    postsPerAddressPerMinute: read('postsPerAddressPerMinute'),
    openChallenges: read('openChallenges'),
    fetchEnvelopes: read('fetchEnvelopes'),
    jsonBodyBytes: read('jsonBodyBytes'),
  };
}

/** Whether `text` is an origin exactly as a client writes it, over https, or over plain http to 127.0.0.1 only. */
function isRelayOrigin(text: string): boolean {
  const url = URL.parse(text);
  if (url === null || url.origin !== text) {
    return false;
  }
  return url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === LOOPBACK);
}

function readOrigin(reader: Reader, host: string): string | undefined {
  const origin = reader.text('ORIGIN');
  if (origin === undefined) {
    if (host !== LOOPBACK) {
      reader.problems.push(`${PREFIX}ORIGIN must be set when ${PREFIX}HOST is not ${LOOPBACK}`);
    }
    return undefined;
  }
  if (!isRelayOrigin(origin)) {
    reader.problems.push(
      `${PREFIX}ORIGIN must be an https origin in lowercase, with no path or trailing slash; http only for ${LOOPBACK}`,
    );
  }
  return origin;
}

function readAdmissionSetting(reader: Reader, dataDir: string): AdmissionSetting {
  const path = reader.text('ADMISSION_FILE');
  const token = reader.token('ADMISSION_TOKEN');
  if (path !== undefined && token !== undefined) {
    // Taking either one would leave the operator believing in a rule the relay does not apply.
    reader.problems.push(`${PREFIX}ADMISSION_FILE and ${PREFIX}ADMISSION_TOKEN must not both be set`);
  }
  return token === undefined ? { kind: 'file', path: path ?? join(dataDir, DEFAULT_ADMISSION_FILE) } : { kind: 'token', token };
}

export function readConfig(env: Environment): ConfigResult {
  const reader = new Reader(env);
  const host = reader.text('HOST') ?? DEFAULT_HOST;
  const dataDir = reader.text('DATA_DIR') ?? DEFAULT_DATA_DIR;
  const origin = readOrigin(reader, host);
  const admission = readAdmissionSetting(reader, dataDir);
  const port = reader.whole('PORT', DEFAULT_PORT, 0, MAX_PORT);
  const operatorPortText = reader.text('OPERATOR_PORT');
  const operatorPort = operatorPortText === undefined ? undefined : reader.whole('OPERATOR_PORT', 0, 1, MAX_PORT);
  const operatorToken = reader.token('OPERATOR_TOKEN');
  const limits = readLimits(reader);
  // An envelope that fits no mailbox, or a mailbox that fits no relay, could never be stored.
  const notOver = (small: keyof RelayLimits, large: keyof RelayLimits): void => {
    if (limits[small] > limits[large]) {
      const smallName = PREFIX + LIMIT_SETTINGS[small].name;
      reader.problems.push(`${smallName} must not exceed ${PREFIX}${LIMIT_SETTINGS[large].name}`);
    }
  };
  notOver('blobBytes', 'mailboxBytes');
  notOver('mailboxBytes', 'storageBytes');
  if (reader.problems.length > 0) {
    return { ok: false, problems: reader.problems };
  }
  return {
    ok: true,
    config: {
      host,
      port,
      origin,
      admission,
      operatorPort,
      dataDir,
      operatorToken,
      limits,
    },
  };
}
