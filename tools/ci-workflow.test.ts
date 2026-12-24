import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

/** The text of each job of the ci workflow, by its id: a job's id is the only key two spaces deep under `jobs:`. */
function jobsOf(workflow: string): Map<string, string> {
  const [, jobs] = workflow.split(/^jobs:$/m);
  assert.ok(jobs !== undefined, 'the workflow has a jobs block');
  const [, ...parts] = jobs.split(/^ {2}([a-z][a-z-]*):$/m);
  const byId = new Map<string, string>();
  for (let at = 0; at + 1 < parts.length; at += 2) byId.set(parts[at] ?? '', parts[at + 1] ?? '');
  return byId;
}

function listAt(job: string, key: string): string[] {
  const list = new RegExp(`^ +${key}: \\[(.+)\\]$`, 'm').exec(job)?.[1];
  assert.ok(list !== undefined, `the job lists its ${key}`);
  return list.split(', ');
}

function job(id: string): string {
  const text = jobs.get(id);
  assert.ok(text !== undefined, `the workflow has the job ${id}`);
  return text;
}

const jobs = jobsOf(readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8'));

describe('the ci workflow', () => {
  it('runs the whole code check on Linux, Windows and macOS', () => {
    assert.deepEqual(listAt(job('check'), 'os'), ['ubuntu-latest', 'windows-latest', 'macos-latest']);
    assert.match(job('check'), /^ {4}runs-on: \$\{\{ matrix\.os \}\}$/m);
    assert.match(job('check'), /^ {6}- run: npm run check$/m);
  });

  it('installs the packages with their scripts off', () => {
    assert.match(job('check'), /^ {6}- run: npm ci --ignore-scripts$/m);
  });

  it('has the one required check wait on every other job', () => {
    const others = [...jobs.keys()].filter((id) => id !== 'summary');
    assert.deepEqual(listAt(job('summary'), 'needs').toSorted(), others.toSorted());
  });
});
