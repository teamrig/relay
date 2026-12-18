// npm run vectors: rewrites contract/vectors/v1.json from tools/vectors.ts. With --check it writes nothing and exits 1
// when the committed file differs, so a check run can catch a wire change made without its vectors.

import { readFileSync, writeFileSync } from 'node:fs';
import { renderVectors } from './vectors.ts';

const file = new URL('../contract/vectors/v1.json', import.meta.url);
const rendered = renderVectors();

if (process.argv.includes('--check')) {
  if (readFileSync(file, 'utf8') !== rendered) {
    console.error('contract/vectors/v1.json differs from tools/vectors.ts: run npm run vectors');
    process.exitCode = 1;
  }
} else {
  writeFileSync(file, rendered);
  console.log('wrote contract/vectors/v1.json');
}
