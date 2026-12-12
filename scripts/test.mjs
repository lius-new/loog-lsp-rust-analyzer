// Runs the Rust unit tests: LOOG_SOURCE=/path/to/loog node scripts/test.mjs
// It links the Loog checkout at .work/loog-sdk first, where the workspace crate expects it.
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {prepareSdk} from './sdk.mjs';

const root = path.resolve(import.meta.dirname, '..');
const loog = prepareSdk(root, process.env.LOOG_SOURCE);
execFileSync('cargo', ['test', '--locked', '--lib', ...process.argv.slice(2)], {
  cwd: root, env: {...process.env, LOOG_SOURCE: loog}, stdio: 'inherit', windowsHide: true,
});
