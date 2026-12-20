// Runs .github/workflows/ci.yml locally: node scripts/ci.mjs
// Steps: npm ci, release script tests, Python tests (skipped without Python 3),
// Rust tests, then a linux-x86_64 package build.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');

function run(cmd, args, quiet = false) {
  const exe = process.platform === 'win32' && cmd === 'npm' ? 'npm.cmd' : cmd;
  return spawnSync(exe, args, {cwd: root, stdio: quiet ? 'pipe' : 'inherit', encoding: 'utf8'});
}

function findPython() {
  for (const c of process.platform === 'win32' ? ['python', 'py', 'python3'] : ['python3', 'python']) {
    const r = run(c, ['--version'], true);
    if (r.status === 0 && /Python 3/.test(`${r.stdout}${r.stderr}`)) return c;
  }
  return null;
}

const python = findPython();
const steps = [];
if (!fs.existsSync(path.join(root, 'node_modules'))) steps.push(['npm ci', 'npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund']]);
steps.push(['release script tests', 'node', ['--test', 'scripts/register.test.mjs']]);
if (python) steps.push(['python tests', python, ['environment_tools_test.py']]);
else console.log('Skipping python tests: no Python 3 installed');
steps.push(['rust tests', 'node', ['scripts/test.mjs']]);
steps.push(['build a package', 'node', ['scripts/build.mjs', 'linux-x86_64']]);

for (const [name, cmd, args] of steps) {
  console.log(`\n=== ${name}`);
  if (run(cmd, args).status !== 0) {
    console.log(`\nFAILED: ${name}`);
    process.exit(1);
  }
}
console.log('\nAll steps passed.');
