import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

/** The repository's own hook scripts, run as git runs them in a clone. */
const HOOKS_DIR = fileURLToPath(new URL('../.githooks/', import.meta.url));
const PACKAGE_JSON = new URL('../package.json', import.meta.url);
const MESSAGE_FILE = '.git/COMMIT_EDITMSG';

/** Variables a git hook or a CI runner sets, which must never steer git in the clone under test. */
const INHERITED_GIT = /^GIT(?:HUB)?_/i;

/** How many tests run at the same time: each spends its time waiting on git, in a clone of its own. */
const CLONES_AT_ONCE = 4;

interface Run {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** What a run finds: teamrig on PATH or not, and the call that fails, written as the log writes its first words. */
interface Setting {
  readonly teamrig: boolean;
  readonly refuse?: string;
}

/**
 * A stand-in for a command a hook runs: it logs one line (its name, its arguments and, for the one that reads the
 * pushed refs, its stdin) and fails when that line starts with REFUSE.
 */
function recorder(name: string): string {
  return [
    "import { appendFileSync, readFileSync } from 'node:fs'",
    `const call = [${JSON.stringify(name)}, ...process.argv.slice(2)].join(' ')`,
    "const stdin = call.startsWith('teamrig secrets pushed') ? ` < ${JSON.stringify(readFileSync(0, 'utf8'))}` : ''",
    'appendFileSync(process.env.HOOK_LOG, `${call}${stdin}\\n`)',
    "process.exitCode = process.env.REFUSE !== '' && call.startsWith(process.env.REFUSE) ? 1 : 0",
    '',
  ].join('\n');
}

/** The folders on this run's PATH but any that holds a `teamrig` command, as a machine without teamrig has it. */
function pathWithoutTeamrig(): string {
  const holdsTeamrig = (dir: string): boolean => ['', '.cmd', '.exe'].some((ext) => existsSync(join(dir, `teamrig${ext}`)));
  return (process.env['PATH'] ?? '')
    .split(delimiter)
    .filter((dir) => dir !== '' && !holdsTeamrig(dir))
    .join(delimiter);
}

/** A clone running the repository's hooks, with a bare remote and, beside it, a teamrig checkout of recorders. */
class HookedClone {
  readonly dir: string;
  private readonly root = mkdtempSync(join(realpathSync(tmpdir()), 'teamrig-relay-githooks-'));
  private readonly log = join(this.root, 'calls.log');
  private readonly bin = join(this.root, 'bin');
  private readonly path = pathWithoutTeamrig();
  private edits = 0;

  constructor() {
    this.dir = join(this.root, 'relay');
    writeFileSync(join(this.root, 'gitconfig'), '[user]\n\tname = Dana Example\n\temail = dana@example.com\n');
    writeFileSync(this.log, '');
    for (const tool of ['scrub', 'dco']) {
      this.write(`teamrig/tools/${tool}/cli.ts`, recorder(tool));
    }
    this.write('teamrig/package.json', '{ "type": "module" }\n');
    this.write('bin/package.json', '{ "type": "module" }\n');
    this.write('bin/teamrig.ts', recorder('teamrig'));
    chmodSync(this.write('bin/teamrig', `#!/bin/sh\nexec '${process.execPath}' '${join(this.bin, 'teamrig.ts')}' "$@"\n`), 0o755);
    mkdirSync(this.dir);
    cpSync(HOOKS_DIR, join(this.dir, '.githooks'), { recursive: true });
  }

  /** Makes the clone and its remote, and points git at the hooks as `npm run setup` does. */
  async init(): Promise<void> {
    await Promise.all([this.git('init', '-q'), this.git('init', '-q', '--bare', join(this.root, 'remote.git'))]);
    await this.git('remote', 'add', 'origin', join(this.root, 'remote.git'));
    await this.git('config', 'core.hooksPath', '.githooks');
  }

  /** Runs git in `dir`, fails the test when it fails, and returns its stdout. */
  async git(...args: readonly string[]): Promise<string> {
    const run = await this.run({ teamrig: false }, this.dir, args);
    assert.equal(run.status, 0, `git ${args.join(' ')}: ${run.stderr}`);
    return run.stdout;
  }

  async commit(setting: Setting, dir = this.dir): Promise<Run> {
    this.edits += 1;
    writeFileSync(join(dir, 'a.txt'), `edit ${this.edits}\n`);
    await this.run(setting, dir, ['add', 'a.txt']);
    return this.run(setting, dir, ['commit', '-q', '-s', '-m', 'Change a file']);
  }

  push(setting: Setting): Promise<Run> {
    return this.run(setting, this.dir, ['push', '-q', 'origin', 'HEAD:refs/heads/topic']);
  }

  /** Whether the clone has a commit, so a refused one left none. */
  async hasCommit(): Promise<boolean> {
    return (await this.run({ teamrig: false }, this.dir, ['rev-parse', '-q', '--verify', 'HEAD'])).status === 0;
  }

  /** A second worktree of the clone, in a folder with no teamrig checkout beside it. */
  async addWorktree(): Promise<string> {
    const dir = join(this.root, 'elsewhere', 'deep', 'worktree');
    await this.git('worktree', 'add', '-q', '-b', 'other', dir);
    cpSync(HOOKS_DIR, join(dir, '.githooks'), { recursive: true });
    return dir;
  }

  removeTeamrigCheckout(): void {
    rmSync(join(this.root, 'teamrig'), { recursive: true });
  }

  /** The commands the hooks ran since the last call, one line each. */
  calls(): string[] {
    const lines = readFileSync(this.log, 'utf8').split('\n').filter((line) => line !== '');
    writeFileSync(this.log, '');
    return lines;
  }

  remove(): void {
    rmSync(this.root, { recursive: true, force: true });
  }

  /** Writes a file at a `/`-separated path under the root, creating its folders; returns its absolute path. */
  private write(path: string, content: string): string {
    const absolute = join(this.root, ...path.split('/'));
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, content);
    return absolute;
  }

  private run(setting: Setting, cwd: string, args: readonly string[]): Promise<Run> {
    const inherited = Object.entries(process.env).filter(([name]) => !INHERITED_GIT.test(name) && name.toUpperCase() !== 'PATH');
    const env = {
      ...Object.fromEntries(inherited),
      PATH: setting.teamrig ? `${this.bin}${delimiter}${this.path}` : this.path,
      GIT_CONFIG_GLOBAL: join(this.root, 'gitconfig'),
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CEILING_DIRECTORIES: this.root,
      HOOK_LOG: this.log,
      REFUSE: setting.refuse ?? '',
    };
    return new Promise((resolve) => {
      const child = execFile('git', args, { cwd, env, encoding: 'utf8' }, (_error, stdout, stderr) => {
        resolve({ status: child.exitCode, stdout, stderr });
      });
      child.stdin?.end();
    });
  }
}

async function withClone(test: (clone: HookedClone) => Promise<void>): Promise<void> {
  const clone = new HookedClone();
  try {
    await clone.init();
    await test(clone);
  } finally {
    clone.remove();
  }
}

describe('the git hooks', { concurrency: CLONES_AT_ONCE }, () => {
  it('scan, sign off, stamp and scrub a commit, in that order, and scan the pushed refs', async () => {
    await withClone(async (clone) => {
      const committed = await clone.commit({ teamrig: true });
      assert.equal(committed.status, 0, committed.stderr);
      assert.deepEqual(clone.calls(), [
        'teamrig secrets staged',
        'scrub --staged',
        `dco --message ${MESSAGE_FILE}`,
        `teamrig secrets message ${MESSAGE_FILE}`,
        `teamrig stamp commit ${MESSAGE_FILE}`,
        `scrub --message ${MESSAGE_FILE}`,
      ]);
      const pushed = await clone.push({ teamrig: true });
      assert.equal(pushed.status, 0, pushed.stderr);
      const refs = `HEAD ${(await clone.git('rev-parse', 'HEAD')).trim()} refs/heads/topic ${'0'.repeat(40)}\n`;
      assert.deepEqual(clone.calls(), [`teamrig secrets pushed origin < ${JSON.stringify(refs)}`]);
    });
  });

  for (const refuse of ['teamrig secrets staged', 'scrub --staged', 'dco --message', 'teamrig secrets message', 'scrub --message']) {
    it(`refuse the commit, running nothing after it, when "${refuse}" fails`, async () => {
      await withClone(async (clone) => {
        assert.notEqual((await clone.commit({ teamrig: true, refuse })).status, 0);
        assert.ok(clone.calls().at(-1)?.startsWith(refuse));
        assert.equal(await clone.hasCommit(), false);
      });
    });
  }

  it('still commit, and scrub the message, when the stamp fails', async () => {
    await withClone(async (clone) => {
      const committed = await clone.commit({ teamrig: true, refuse: 'teamrig stamp commit' });
      assert.equal(committed.status, 0, committed.stderr);
      assert.deepEqual(clone.calls().slice(-2), [`teamrig stamp commit ${MESSAGE_FILE}`, `scrub --message ${MESSAGE_FILE}`]);
    });
  });

  it('refuse a push the scan refuses', async () => {
    await withClone(async (clone) => {
      assert.equal((await clone.commit({ teamrig: true })).status, 0);
      assert.notEqual((await clone.push({ teamrig: true, refuse: 'teamrig secrets pushed' })).status, 0);
      assert.equal(await clone.git('ls-remote', 'origin', 'refs/heads/topic'), '');
    });
  });

  it('without teamrig on PATH, say the scan is skipped and still check the sign-off and scrub', async () => {
    await withClone(async (clone) => {
      const committed = await clone.commit({ teamrig: false });
      assert.equal(committed.status, 0, committed.stderr);
      const pushed = await clone.push({ teamrig: false });
      assert.equal(pushed.status, 0, pushed.stderr);
      assert.deepEqual(clone.calls(), ['scrub --staged', `dco --message ${MESSAGE_FILE}`, `scrub --message ${MESSAGE_FILE}`]);
      assert.match(committed.stderr, /^pre-commit: teamrig is not on PATH/m);
      assert.match(committed.stderr, /^commit-msg: teamrig is not on PATH/m);
      assert.match(pushed.stderr, /^pre-push: teamrig is not on PATH/m);
    });
  });

  it('without a teamrig checkout beside the clone, say each of its checks is skipped and still scan', async () => {
    await withClone(async (clone) => {
      clone.removeTeamrigCheckout();
      const committed = await clone.commit({ teamrig: true });
      assert.equal(committed.status, 0, committed.stderr);
      assert.deepEqual(clone.calls(), ['teamrig secrets staged', `teamrig secrets message ${MESSAGE_FILE}`, `teamrig stamp commit ${MESSAGE_FILE}`]);
      const skipped = committed.stderr.split(/\r?\n/).filter((line) => line.includes('no teamrig checkout beside this clone'));
      assert.deepEqual(skipped.map((line) => /^(\S+): .* the (\S+) check is skipped/.exec(line)?.slice(1)), [['pre-commit', 'scrub'], ['commit-msg', 'dco'], ['commit-msg', 'scrub']]);
    });
  });

  it("find the checkout beside the main folder from a worktree that lies elsewhere", async () => {
    await withClone(async (clone) => {
      assert.equal((await clone.commit({ teamrig: true })).status, 0);
      const worktree = await clone.addWorktree();
      clone.calls();
      const committed = await clone.commit({ teamrig: true }, worktree);
      assert.equal(committed.status, 0, committed.stderr);
      const tools = clone.calls().map((call) => call.split(' ').slice(0, 2).join(' '));
      assert.deepEqual(tools.filter((call) => !call.startsWith('teamrig')), ['scrub --staged', 'dco --message', 'scrub --message']);
    });
  });
});

describe('npm run setup', () => {
  it('points git at the tracked hooks', () => {
    const manifest: unknown = JSON.parse(readFileSync(PACKAGE_JSON, 'utf8'));
    assert.ok(typeof manifest === 'object' && manifest !== null && 'scripts' in manifest);
    const { scripts } = manifest;
    assert.ok(typeof scripts === 'object' && scripts !== null && 'setup' in scripts);
    assert.equal(scripts.setup, 'git config --local core.hooksPath .githooks');
  });
});
