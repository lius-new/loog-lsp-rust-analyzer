// Builds loog.lsp.rust-analyzer into dist/loog.lsp.rust-analyzer-<version>-<platform>.loogext for every platform in
// pins.json, or for the ones named: node scripts/build.mjs [platform…]
//   npm ci && node scripts/build.mjs
// The server keeps its pinned upstream hash. The Rust WASM client is built against
// the Loog checkout named by LOOG_SOURCE.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import AdmZip from 'adm-zip';
import * as tar from 'tar';
import xz from 'xz-decompress';
import {prepareSdk} from './sdk.mjs';

const {XzReadableStream} = xz;
const FILES = ['manifest.json', 'README.md', 'CHANGELOG.md', 'icon.svg'];

const root = path.resolve(import.meta.dirname, '..');
const pins = JSON.parse(fs.readFileSync(path.join(root, 'pins.json'), 'utf8'));
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const work = path.join(root, '.work'), dist = path.join(root, 'dist');
const platforms = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(pins.platforms);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const run = (command, args, env) => execFileSync(command, args, {cwd: root, env, stdio: 'inherit', windowsHide: true});

// Compile the client to a core module, then encode it as a component.
function buildClient() {
  const loog = prepareSdk(root, process.env.LOOG_SOURCE);
  const world = fs.readFileSync(path.join(loog, 'wit/loog-extension/world.wit'), 'utf8');
  if (!fs.existsSync(path.join(loog, 'wit/loog-extension/deps/service/world.wit')) ||
      !world.includes('import loog:service/status@0.1.0;') || !world.includes('import loog:service/findings@0.1.0;'))
    throw new Error('This client requires loog:service/status@0.1.0 and loog:service/findings@0.1.0; set LOOG_SOURCE to a Loog checkout that has them');
  const env = {...process.env, LOOG_SOURCE: loog};
  const name = /^name\s*=\s*"([^"]+)"/m.exec(fs.readFileSync(path.join(root, 'Cargo.toml'), 'utf8'))?.[1];
  if (!name) throw new Error('Missing Rust package name');
  run('cargo', ['build', '--locked', '--release', '--target', 'wasm32-unknown-unknown'], env);
  const target = process.env.CARGO_TARGET_DIR ? path.resolve(root, process.env.CARGO_TARGET_DIR) : path.join(root, 'target');
  const output = path.join(work, 'client/extension.wasm');
  fs.mkdirSync(path.dirname(output), {recursive: true});
  run('cargo', ['run', '--manifest-path', path.join(root, 'componentize/Cargo.toml'), '--locked', '--release', '--',
    path.join(target, 'wasm32-unknown-unknown/release', name.replaceAll('-', '_') + '.wasm'), output], env);
  return output;
}

// Licenses of the client and of every Rust crate compiled into it.
function clientNotices(folder) {
  const licenses = path.join(folder, 'licenses');
  fs.mkdirSync(licenses, {recursive: true});
  for (const name of ['LICENSE-MIT', 'LICENSE-APACHE']) fs.copyFileSync(path.join(root, name), path.join(licenses, `loog-client-${name}`));
  const own = path.join(root, 'Cargo.toml');
  const metadata = JSON.parse(execFileSync('cargo', ['metadata', '--manifest-path', own, '--locked', '--format-version', '1',
    '--filter-platform', 'wasm32-unknown-unknown'], {cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 28}));
  const notices = [];
  for (const pkg of metadata.packages) {
    if (path.resolve(pkg.manifest_path) === path.resolve(own)) continue;
    const source = path.dirname(pkg.manifest_path);
    const files = fs.readdirSync(source, {withFileTypes: true}).filter(entry => entry.isFile() && /^(LICENSE|COPYING|NOTICE)([.-]|$)/i.test(entry.name));
    if (!files.length) throw new Error(`Missing redistribution notices for ${pkg.name}`);
    const destination = path.join(licenses, 'rust', `${pkg.name}-${pkg.version}`);
    fs.mkdirSync(destination, {recursive: true});
    for (const file of files) fs.copyFileSync(path.join(source, file.name), path.join(destination, file.name));
    notices.push(`${pkg.name} ${pkg.version}: ${pkg.license ?? 'see included license'}; ${pkg.repository ?? 'https://crates.io/crates/' + pkg.name}`);
  }
  fs.writeFileSync(path.join(licenses, 'CLIENT-NOTICES.txt'),
    'Private Rust component: MIT OR Apache-2.0.\n' +
    (manifest.repository ? `Source: ${manifest.repository}\n` : '') +
    'The component contains no JavaScript engine. Rust dependency licenses are included below licenses/rust.\n' +
    'Status icons: Material Design Icons by Pictogrammers (https://github.com/Templarian/MaterialDesign), Apache-2.0; see loog-client-LICENSE-APACHE.\n\n' +
    notices.sort().join('\n') + '\n');
}

async function download({url, sha256: expected}, file) {
  if (fs.existsSync(file) && sha256(fs.readFileSync(file)) === expected) return file;
  if (new URL(url).protocol !== 'https:') throw new Error(`only https downloads are allowed: ${url}`);
  const response = await fetch(url, {signal: AbortSignal.timeout(1800000)});
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (sha256(bytes) !== expected) throw new Error(`${url}: the download does not match its pinned SHA-256`);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file + '.partial', bytes);
  fs.renameSync(file + '.partial', file);
  return file;
}

// Unpack everything: only files and folders are taken from an archive.
async function unpack(archive, format, destination) {
  fs.mkdirSync(destination, {recursive: true});
  if (format === 'zip') { new AdmZip(archive).extractAllTo(destination, true); return; }
  const filter = (name, entry) => entry.type === 'File' || entry.type === 'Directory';
  const source = fs.createReadStream(archive);
  const input = format === 'tar.xz' ? Readable.fromWeb(new XzReadableStream(Readable.toWeb(source))) : source;
  await pipeline(input, tar.x({cwd: destination, strict: true, filter}));
}

const component = buildClient();
for (const platform of platforms) {
  const pin = pins.platforms[platform];
  if (!pin) throw new Error(`no pinned release for ${platform}`);
  const archive = await download(pin, path.join(work, 'downloads', pin.sha256));

  // The package folder, named after the extension.
  const folder = path.join(dist, 'package', platform, manifest.id);
  fs.rmSync(path.join(dist, 'package', platform), {recursive: true, force: true});
  fs.mkdirSync(folder, {recursive: true});
  for (const file of FILES) fs.copyFileSync(path.join(root, file), path.join(folder, file));
  fs.cpSync(path.join(root, 'languages'), path.join(folder, 'languages'), {recursive: true});
  fs.copyFileSync(component, path.join(folder, 'extension.wasm'));
  clientNotices(folder);

  if (pin.format === 'gz') fs.writeFileSync(path.join(folder, pin.executables[0]), zlib.gunzipSync(fs.readFileSync(archive)));
  else if (pin.format === 'raw') fs.copyFileSync(archive, path.join(folder, pin.executables[0]));
  else {
    const unpacked = path.join(work, 'unpacked', pin.sha256);
    if (!fs.existsSync(path.join(unpacked, '.complete'))) {
      fs.rmSync(unpacked, {recursive: true, force: true});
      await unpack(archive, pin.format, unpacked);
      fs.writeFileSync(path.join(unpacked, '.complete'), pin.sha256);
    }
    const entries = fs.readdirSync(unpacked).filter(name => name !== '.complete');
    const base = entries.length === 1 && fs.statSync(path.join(unpacked, entries[0])).isDirectory() ? path.join(unpacked, entries[0]) : unpacked;
    if (pin.include) {
      for (const item of pin.include) {
        const from = typeof item === 'string' ? item : item.from, to = typeof item === 'string' ? item : item.to;
        fs.mkdirSync(path.dirname(path.join(folder, ...to.split('/'))), {recursive: true});
        fs.copyFileSync(path.join(base, ...from.split('/')), path.join(folder, ...to.split('/')));
      }
    } else {
      fs.cpSync(base, folder, {recursive: true, filter: name => name !== path.join(base, '.complete')});
    }
  }
  for (const name of pin.executables) {
    const file = path.join(folder, ...name.split('/'));
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`${platform}: the archive has no ${name}`);
    fs.chmodSync(file, 0o755);
  }
  for (const [name, license] of Object.entries(pins.licenses ?? {})) {
    fs.mkdirSync(path.join(folder, 'licenses'), {recursive: true});
    fs.copyFileSync(await download(license, path.join(work, 'downloads', license.sha256)), path.join(folder, 'licenses', name));
  }
  fs.writeFileSync(path.join(folder, 'manifest.json'), JSON.stringify({...manifest, executables: pin.executables}, null, 2) + '\n');
  fs.writeFileSync(path.join(folder, 'PROVENANCE.md'), `# ${manifest.name} ${pins.version}\n\nRepackaged from the upstream release.\n\nPlatform: ${platform}\nLicense: ${manifest.license}\nUpstream: ${pin.url}\nSHA-256: ${pin.sha256}\n`);

  // A .loogext is a gzip tar whose one root folder is the extension id.
  const output = path.join(dist, `${manifest.id}-${manifest.version}-${platform}.loogext`);
  const names = fs.readdirSync(folder, {recursive: true, withFileTypes: true}).filter(entry => entry.isFile())
    .map(entry => path.relative(folder, path.join(entry.parentPath, entry.name)).split(path.sep).join('/')).sort();
  await tar.c({file: output, cwd: path.dirname(folder), gzip: {level: 9}, portable: true, mtime: new Date(0), noDirRecurse: true},
    [manifest.id, ...names.map(name => `${manifest.id}/${name}`)]);
  console.log(`Wrote ${path.relative(root, output)}`);
}
