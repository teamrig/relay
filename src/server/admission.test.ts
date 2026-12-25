import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fakeHome } from '../testing/fakes.ts';
import { toBase64url } from '../wire/base64url.ts';
import { admissionWarnings, createAdmission, parseAdmission } from './admission.ts';

const a = fakeHome(1).publicKey;
const b = fakeHome(2).publicKey;
const keyA = toBase64url(a);
const keyB = toBase64url(b);

describe('parseAdmission', () => {
  it('reads each admit line, past comments, blank lines and indents', () => {
    const lines = parseAdmission(`# homes\n\nadmit ${keyA}\n  admit\t${keyB}  \n`);
    assert.deepEqual([...lines.keys], [keyA, keyB]);
    assert.deepEqual(lines.badLines, []);
  });

  it('reads a file written on Windows, with a byte order mark and CRLF', () => {
    const lines = parseAdmission(`\ufeffadmit ${keyA}\r\nadmit ${keyB}\r\n`);
    assert.deepEqual([...lines.keys], [keyA, keyB]);
    assert.deepEqual(lines.badLines, []);
  });

  it('admits nobody by a line that is not exactly one admitted key, and numbers it', () => {
    const text = [
      `admit ${keyA}`,
      keyB,
      'admit',
      `admit ${keyB}=`,
      `admit ${keyB.slice(1)}`,
      `admit ${keyB} laptop`,
      `ADMIT ${keyB}`,
      `deny ${keyB}`,
    ].join('\n');
    const lines = parseAdmission(text);
    assert.deepEqual([...lines.keys], [keyA]);
    assert.deepEqual(lines.badLines, [2, 3, 4, 5, 6, 7, 8]);
  });

  it('admits nobody from an empty file', () => {
    assert.deepEqual(parseAdmission(''), { keys: new Set(), badLines: [] });
  });
});

describe('createAdmission with a file', () => {
  let folder: string;
  let path: string;

  before(() => {
    folder = mkdtempSync(join(tmpdir(), 'relay-admission-'));
    path = join(folder, 'admission.txt');
  });

  after(() => {
    rmSync(folder, { recursive: true, force: true });
  });

  it('admits nobody while the file is missing, and warns at start', () => {
    const setting = { kind: 'file', path: join(folder, 'none.txt') } as const;
    const admission = createAdmission(setting);
    assert.equal(admission.admits(a, undefined), false);
    assert.equal(admission.stillAdmits(a), false);
    assert.deepEqual(admissionWarnings(setting), [
      'the admission file is missing or cannot be read, so no home can log in until it is there',
    ]);
  });

  it('admits nobody when the path cannot be read as a file', () => {
    assert.equal(createAdmission({ kind: 'file', path: folder }).admits(a, undefined), false);
  });

  it('follows the file with no restart: a home added is admitted, a home taken out is refused', () => {
    const admission = createAdmission({ kind: 'file', path });
    writeFileSync(path, `admit ${keyA}\n`);
    assert.equal(admission.admits(a, undefined), true);
    assert.equal(admission.admits(b, undefined), false);
    writeFileSync(path, `admit ${keyB}\n`);
    assert.equal(admission.stillAdmits(a), false);
    assert.equal(admission.admits(b, undefined), true);
  });

  it('gives an admission token no weight', () => {
    writeFileSync(path, `admit ${keyA}\n`);
    const admission = createAdmission({ kind: 'file', path });
    assert.equal(admission.admits(a, 'any token'), true);
    assert.equal(admission.admits(b, 'any token'), false);
  });

  it('warns of a bad line by its number, never its text', () => {
    writeFileSync(path, `admit ${keyA}\nadmit ${keyB}x\n`);
    assert.deepEqual(admissionWarnings({ kind: 'file', path }), [
      'line 2 of the admission file is not "admit <publicKey>" and admits nobody',
    ]);
  });
});

describe('createAdmission with a token', () => {
  const setting = { kind: 'token', token: 'admission-'.repeat(4) } as const;

  it('admits any home that sends the token, and nobody else', () => {
    const admission = createAdmission(setting);
    assert.equal(admission.admits(a, setting.token), true);
    assert.equal(admission.admits(b, setting.token), true);
    assert.equal(admission.admits(a, `${setting.token}x`), false);
    assert.equal(admission.admits(a, ''), false);
    assert.equal(admission.admits(a, undefined), false);
  });

  it('keeps a home that logged in, and has nothing to warn of', () => {
    assert.equal(createAdmission(setting).stillAdmits(a), true);
    assert.deepEqual(admissionWarnings(setting), []);
  });
});
