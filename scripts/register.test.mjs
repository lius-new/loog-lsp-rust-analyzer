import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {artifactsOf, register} from './register.mjs';

const manifest = {id: 'loog.lsp.rust-analyzer', publisher: 'Loog', version: '0.2.0'};

function dist(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'register-'));
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  return dir;
}

test('packages are listed with their hash, size and release address', () => {
  const dir = dist({
    'loog.lsp.rust-analyzer-0.2.0-linux-x86_64.loogext': 'abc',
    'loog.lsp.rust-analyzer-0.2.0-windows-x86_64.loogext': 'abcd',
    'loog.lsp.rust-analyzer-0.1.0-linux-x86_64.loogext': 'old',
  });
  const artifacts = artifactsOf({dist: dir, id: manifest.id, version: '0.2.0', baseUrl: 'https://h/r/v0.2.0'});
  assert.deepEqual(artifacts.map(a => [a.platform, a.size]), [['linux-x86_64', 3], ['windows-x86_64', 4]]);
  assert.equal(artifacts[0].sha256, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(artifacts[0].url, 'https://h/r/v0.2.0/loog.lsp.rust-analyzer-0.2.0-linux-x86_64.loogext');
  assert.throws(() => artifactsOf({dist: dir, id: manifest.id, version: '9.9.9', baseUrl: 'x'}), /no packages/);
});

const artifacts = [{platform: 'any', url: 'https://h/a', sha256: 'a'.repeat(64), size: 1}];
const options = {manifest, repository: 'me/ra', owner: 'me', artifacts};

test('the first release creates the entry and later ones go on top', () => {
  const first = register(null, options);
  assert.deepEqual(
    {...first, versions: undefined},
    {schema: 1, id: manifest.id, publisher: 'Loog', owners: ['github:me'], repository: 'https://github.com/me/ra', versions: undefined});
  const old = {...first, versions: [{version: '0.1.9', artifacts}, {version: '0.1.10', artifacts}]};
  const next = register(old, options);
  assert.deepEqual(next.versions.map(v => v.version), ['0.2.0', '0.1.10', '0.1.9']);
});

test('a listed version is left alone, and never changed', () => {
  const listed = register(null, options);
  assert.deepEqual(register(listed, options), listed);
  const other = [{...artifacts[0], sha256: 'b'.repeat(64)}];
  assert.throws(() => register(listed, {...options, artifacts: other}), /cannot change/);
  assert.throws(() => register({...listed, id: 'acme.other'}, options), /not loog.lsp.rust-analyzer/);
});
