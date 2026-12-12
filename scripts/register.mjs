// Writes this release into its registry entry:
//   node scripts/register.mjs --entry <entries/id.json> --tag v0.2.0 --repository owner/name [--dist dist] [--owner login]
// The entry is created on the first release and extended on later ones. A version
// already listed is never changed: the registry refuses that too. The release's
// packages must already be downloadable from the GitHub release named by the tag, since
// the registry downloads them to check the hashes written here.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';

const REPOSITORY = /^[\w.-]+\/[\w.-]+$/;

function compare(left, right) {
  const parts = text => text.split(/[-+]/)[0].split('.').map(Number);
  const [a, b] = [parts(left), parts(right)];
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

// The packages of one version in `dist`, as the registry lists them.
export function artifactsOf({dist, id, version, baseUrl}) {
  const prefix = `${id}-${version}-`;
  const files = fs.readdirSync(dist).filter(name => name.startsWith(prefix) && name.endsWith('.loogext')).sort();
  if (!files.length) throw new Error(`${dist} has no packages for ${id} ${version}`);
  return files.map(name => {
    const bytes = fs.readFileSync(path.join(dist, name));
    return {
      platform: name.slice(prefix.length, -'.loogext'.length),
      url: `${baseUrl}/${name}`,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      size: bytes.length,
    };
  });
}

// `entry` with `version` added (newest first). Returns the entry unchanged when the
// same version with the same packages is already there.
export function register(entry, {manifest, repository, owner, artifacts}) {
  const next = entry ?? {
    schema: 1,
    id: manifest.id,
    publisher: manifest.publisher,
    owners: [`github:${owner}`],
    repository: `https://github.com/${repository}`,
    versions: [],
  };
  if (next.id !== manifest.id) throw new Error(`the entry is for ${next.id}, not ${manifest.id}`);
  const listed = next.versions.find(item => item.version === manifest.version);
  if (listed) {
    if (JSON.stringify(listed.artifacts) !== JSON.stringify(artifacts))
      throw new Error(`${manifest.version} is already listed with other packages; a listed version cannot change, publish a new version`);
    return next;
  }
  const versions = [...next.versions, {version: manifest.version, artifacts}].sort((a, b) => compare(b.version, a.version));
  return {...next, versions};
}

function main(argv) {
  const options = {dist: 'dist'};
  for (let i = 0; i < argv.length; i += 2) options[argv[i].replace(/^--/, '')] = argv[i + 1];
  for (const name of ['entry', 'tag', 'repository'])
    if (!options[name]) throw new Error(`--${name} is required`);
  const root = path.resolve(import.meta.dirname, '..');
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  if (options.tag !== `v${manifest.version}`)
    throw new Error(`the tag ${options.tag} is not v${manifest.version}, the version in manifest.json`);
  if (!REPOSITORY.test(options.repository))
    throw new Error(`invalid repository ${options.repository}`);
  const owner = options.owner ?? options.repository.split('/')[0];
  const artifacts = artifactsOf({
    dist: path.resolve(options.dist), id: manifest.id, version: manifest.version,
    baseUrl: `https://github.com/${options.repository}/releases/download/${options.tag}`,
  });
  const file = path.resolve(options.entry);
  const entry = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
  const updated = register(entry, {manifest, repository: options.repository, owner, artifacts});
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, JSON.stringify(updated, null, 2) + '\n');
  console.log(`${manifest.id} ${manifest.version}: ${artifacts.length} package(s) written to ${options.entry}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  try { main(process.argv.slice(2)); } catch (error) { console.error(error.message); process.exit(1); }
}
