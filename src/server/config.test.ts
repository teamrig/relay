import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  type ConfigResult,
  DEFAULT_ADMISSION_FILE,
  DEFAULT_DATA_DIR,
  DEFAULT_HOST,
  DEFAULT_PORT,
  LIMIT_SETTINGS,
  type RelayConfig,
  readConfig,
} from './config.ts';

function configOf(result: ConfigResult): RelayConfig {
  assert.ok(result.ok, result.ok ? '' : result.problems.join('; '));
  return result.config;
}

function problemsOf(result: ConfigResult): readonly string[] {
  assert.ok(!result.ok, 'the settings were taken');
  return result.problems;
}

const TOKEN = 'a'.repeat(32);

describe('readConfig', () => {
  it('runs on 127.0.0.1 with every default when nothing is set', () => {
    const config = configOf(readConfig({}));
    assert.equal(config.host, '127.0.0.1');
    assert.equal(config.port, 8080);
    assert.equal(config.origin, undefined);
    assert.deepEqual(config.admission, { kind: 'file', path: join('data', 'admission.txt') });
    assert.equal(config.operatorPort, undefined);
    assert.equal(config.operatorToken, undefined);
    assert.equal(config.dataDir, 'data');
    assert.equal(config.limits.mailboxEnvelopes, 2000);
    assert.equal(config.limits.mailboxBytes, 5 * 1024 * 1024);
    const fallbacks = Object.fromEntries(Object.entries(LIMIT_SETTINGS).map(([key, setting]) => [key, setting.fallback]));
    assert.deepEqual({ ...config.limits }, fallbacks);
  });

  it('takes each setting the operator gives', () => {
    const config = configOf(
      readConfig({
        TEAMRIG_RELAY_HOST: '0.0.0.0',
        TEAMRIG_RELAY_ORIGIN: 'https://relay.example',
        TEAMRIG_RELAY_PORT: '9000',
        TEAMRIG_RELAY_OPERATOR_PORT: '9001',
        TEAMRIG_RELAY_OPERATOR_TOKEN: TOKEN,
        TEAMRIG_RELAY_DATA_DIR: '/var/relay',
        TEAMRIG_RELAY_FETCH_ENVELOPES: '25',
        TEAMRIG_RELAY_SENDER_SHARE_PERCENT: '100',
      }),
    );
    assert.equal(config.host, '0.0.0.0');
    assert.equal(config.origin, 'https://relay.example');
    assert.equal(config.port, 9000);
    assert.equal(config.operatorPort, 9001);
    assert.equal(config.operatorToken, TOKEN);
    assert.equal(config.dataDir, '/var/relay');
    assert.deepEqual(config.admission, { kind: 'file', path: join('/var/relay', 'admission.txt') });
    assert.equal(config.limits.fetchEnvelopes, 25);
    assert.equal(config.limits.senderSharePercent, 100);
  });

  it('reads an empty variable as unset', () => {
    const config = configOf(readConfig({ TEAMRIG_RELAY_PORT: '', TEAMRIG_RELAY_OPERATOR_TOKEN: '' }));
    assert.equal(config.port, 8080);
    assert.equal(config.operatorToken, undefined);
  });

  it('takes port 0, the system picking a free port', () => {
    assert.equal(configOf(readConfig({ TEAMRIG_RELAY_PORT: '0' })).port, 0);
  });

  for (const value of ['-1', '1.5', '1e3', ' 8', '08', '0x10', '65536', 'eight']) {
    it(`refuses the port ${JSON.stringify(value)}, naming the variable`, () => {
      assert.deepEqual(problemsOf(readConfig({ TEAMRIG_RELAY_PORT: value })), [
        'TEAMRIG_RELAY_PORT must be a whole number from 0 to 65535',
      ]);
    });
  }

  it('refuses operator port 0, since the operator must know where to call', () => {
    assert.deepEqual(problemsOf(readConfig({ TEAMRIG_RELAY_OPERATOR_PORT: '0' })), [
      'TEAMRIG_RELAY_OPERATOR_PORT must be a whole number from 1 to 65535',
    ]);
  });

  it('refuses a limit of 0 and a share past 100 percent', () => {
    assert.deepEqual(
      problemsOf(readConfig({ TEAMRIG_RELAY_FETCH_ENVELOPES: '0', TEAMRIG_RELAY_SENDER_SHARE_PERCENT: '101' })),
      [
        'TEAMRIG_RELAY_SENDER_SHARE_PERCENT must be a whole number from 1 to 100',
        'TEAMRIG_RELAY_FETCH_ENVELOPES must be a whole number from 1 to 9007199254740991',
      ],
    );
  });

  it('refuses a short operator token without echoing it', () => {
    const problems = problemsOf(readConfig({ TEAMRIG_RELAY_OPERATOR_TOKEN: 'secret-but-short' }));
    assert.deepEqual(problems, ['TEAMRIG_RELAY_OPERATOR_TOKEN must be at least 32 characters']);
    assert.ok(!problems.join('').includes('secret-but-short'));
  });

  for (const origin of ['https://relay.example', 'https://relay.example:8443', 'http://127.0.0.1', 'http://127.0.0.1:8080']) {
    it(`takes the origin ${origin}`, () => {
      assert.equal(configOf(readConfig({ TEAMRIG_RELAY_ORIGIN: origin })).origin, origin);
    });
  }

  for (const [why, origin] of [
    ['a trailing slash', 'https://relay.example/'],
    ['a path', 'https://relay.example/v1'],
    ['uppercase', 'https://Relay.example'],
    ['the default port', 'https://relay.example:443'],
    // A host with no dot: with one, the scrub gate reads the case as an e-mail address.
    ['a user name', 'https://user@relay'],
    ['http to another host', 'http://relay.example'],
    ['http to a name for this machine', 'http://localhost:8080'],
    ['another scheme', 'ftp://relay.example'],
    ['no scheme', 'relay.example'],
  ] as const) {
    it(`refuses an origin with ${why}, naming the variable`, () => {
      assert.deepEqual(problemsOf(readConfig({ TEAMRIG_RELAY_ORIGIN: origin })), [
        'TEAMRIG_RELAY_ORIGIN must be an https origin in lowercase, with no path or trailing slash; http only for 127.0.0.1',
      ]);
    });
  }

  it('refuses a host other than 127.0.0.1 with no origin, as no home could log in', () => {
    assert.deepEqual(problemsOf(readConfig({ TEAMRIG_RELAY_HOST: '0.0.0.0' })), [
      'TEAMRIG_RELAY_ORIGIN must be set when TEAMRIG_RELAY_HOST is not 127.0.0.1',
    ]);
  });

  it('takes the admission file or the admission token, and refuses both', () => {
    const file = { TEAMRIG_RELAY_ADMISSION_FILE: '/etc/relay/homes.txt' };
    const token = { TEAMRIG_RELAY_ADMISSION_TOKEN: TOKEN };
    assert.deepEqual(configOf(readConfig(file)).admission, { kind: 'file', path: '/etc/relay/homes.txt' });
    assert.deepEqual(configOf(readConfig(token)).admission, { kind: 'token', token: TOKEN });
    assert.deepEqual(problemsOf(readConfig({ ...file, ...token })), [
      'TEAMRIG_RELAY_ADMISSION_FILE and TEAMRIG_RELAY_ADMISSION_TOKEN must not both be set',
    ]);
  });

  it('refuses a short admission token without echoing it', () => {
    const problems = problemsOf(readConfig({ TEAMRIG_RELAY_ADMISSION_TOKEN: 'short-as-well' }));
    assert.deepEqual(problems, ['TEAMRIG_RELAY_ADMISSION_TOKEN must be at least 32 characters']);
    assert.ok(!problems.join('').includes('short-as-well'));
  });

  it('refuses an envelope cap no mailbox fits, and a mailbox cap no relay fits', () => {
    assert.deepEqual(
      problemsOf(
        readConfig({
          TEAMRIG_RELAY_BLOB_BYTES: '2000',
          TEAMRIG_RELAY_MAILBOX_BYTES: '1000',
          TEAMRIG_RELAY_STORAGE_BYTES: '500',
        }),
      ),
      [
        'TEAMRIG_RELAY_BLOB_BYTES must not exceed TEAMRIG_RELAY_MAILBOX_BYTES',
        'TEAMRIG_RELAY_MAILBOX_BYTES must not exceed TEAMRIG_RELAY_STORAGE_BYTES',
      ],
    );
  });

  it('is the table the README states, every limit with its default', () => {
    const readme = readFileSync(new URL('../../README.md', import.meta.url), 'utf8');
    for (const setting of Object.values(LIMIT_SETTINGS)) {
      assert.ok(
        readme.includes(`| \`TEAMRIG_RELAY_${setting.name}\` | \`${setting.fallback}\` |`),
        `README row for TEAMRIG_RELAY_${setting.name}`,
      );
    }
    assert.ok(readme.includes(`| \`TEAMRIG_RELAY_HOST\` | \`${DEFAULT_HOST}\` |`));
    assert.ok(readme.includes(`| \`TEAMRIG_RELAY_PORT\` | \`${DEFAULT_PORT}\` |`));
    assert.ok(readme.includes(`| \`TEAMRIG_RELAY_DATA_DIR\` | \`${DEFAULT_DATA_DIR}\` |`));
    assert.ok(readme.includes('| `TEAMRIG_RELAY_ORIGIN` | unset |'));
    assert.ok(readme.includes(`| \`TEAMRIG_RELAY_ADMISSION_FILE\` | \`${DEFAULT_ADMISSION_FILE}\` in the data folder |`));
    assert.ok(readme.includes('| `TEAMRIG_RELAY_ADMISSION_TOKEN` | unset |'));
  });

  it('lists every problem at once', () => {
    assert.equal(problemsOf(readConfig({ TEAMRIG_RELAY_PORT: 'x', TEAMRIG_RELAY_OPEN_CHALLENGES: 'y' })).length, 2);
  });
});
