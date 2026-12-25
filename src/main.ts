// `npm start`: reads the settings from the environment, starts the listeners and stops them on SIGINT or SIGTERM.
// A bad setting stops the start with exit code 2 and the variable's name. The log names addresses, never a home.

import { admissionWarnings, createAdmission } from './server/admission.ts';
import { systemClock } from './server/clock.ts';
import { readConfig } from './server/config.ts';
import { systemRandom } from './server/random.ts';
import { type MailboxSource, startRelay } from './server/relay.ts';

// No mailbox store exists before slice 4 (T6980 plan), so the relay holds nothing and refuses nothing yet.
const nothingHeld: MailboxSource = {
  counters: () => ({ mailboxes: 0, envelopes: 0, bytes: 0, oldestAgeSeconds: 0, quotaRefusals: 0 }),
};

const EXIT_BAD_SETTINGS = 2;

function log(line: string): void {
  process.stderr.write(`teamrig relay: ${line}\n`);
}

async function main(): Promise<void> {
  const result = readConfig(process.env);
  if (!result.ok) {
    result.problems.forEach(log);
    process.exitCode = EXIT_BAD_SETTINGS;
    return;
  }
  const { config } = result;
  admissionWarnings(config.admission).forEach(log);
  const relay = await startRelay(config, {
    clock: systemClock,
    random: systemRandom,
    admission: createAdmission(config.admission),
    mailboxes: nothingHeld,
    operatorToken: config.operatorToken,
    log,
  });
  process.stdout.write(`teamrig relay: listening on ${relay.publicAddress.host}:${relay.publicAddress.port}\n`);
  if (relay.operatorAddress !== undefined) {
    const { host, port } = relay.operatorAddress;
    process.stdout.write(`teamrig relay: operator listener on ${host}:${port}\n`);
  }
  const shutDown = (): void => {
    relay.close().then(
      () => process.stdout.write('teamrig relay: stopped\n'),
      (error: unknown) => {
        log(`stop failed: ${error instanceof Error ? error.message : String(error)}`);
        process.exitCode = 1;
      },
    );
  };
  process.once('SIGINT', shutDown);
  process.once('SIGTERM', shutDown);
}

await main();
