// npm run release:updates — announces the published version to the installed applications.
// Run it on the computer that holds the signing key, once the GitHub release is online:
//   1. downloads the files of the release and checks them against SHA512SUMS.txt;
//   2. signs them with the private key (it never enters this repository);
//   3. checks the signatures like the application does (minisign: Ed25519 over BLAKE2b-512);
//   4. writes updates/latest.json, the file read by the applications once it is pushed to main.
// --verify only repeats the check of the announcement that is online.
import { spawnSync } from 'node:child_process';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const { version, plugins: { updater } } = JSON.parse(await readFile(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8'));
const online = `https://github.com/LuminosWeb/LumiLooks/releases/download/v${version}`;
/** Release file → systems it updates. */
const files = {
  [`LumiLooks-${version}-Setup.exe`]: ['windows-x86_64'],
  [`LumiLooks-${version}-macos-arm64.app.tar.gz`]: ['darwin-aarch64'],
  [`LumiLooks-${version}-macos-x64.app.tar.gz`]: ['darwin-x86_64'],
  [`LumiLooks-${version}-linux-x86_64.AppImage`]: ['linux-x86_64'],
  [`lumilooks_${version}_amd64.deb`]: ['linux-x86_64-deb'],
};
const fail = (message) => { throw new Error(message); };
process.on('uncaughtException', (error) => { console.error(error.message); process.exitCode = 1; });
async function download(url) {
  const answer = await fetch(url, { cache: 'no-store' });
  if (!answer.ok) fail(`${url} : réponse ${answer.status}`);
  return Buffer.from(await answer.arrayBuffer());
}

const decoded = (text) => Buffer.from(text, 'base64').toString('utf8').split('\n');
const key = Buffer.from(decoded(updater.pubkey)[1], 'base64');
const publicKey = createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), key.subarray(10)]), format: 'der', type: 'spki' });
function check(name, file, signature, announced) {
  const [, main, comment, global] = decoded(signature), bytes = Buffer.from(main, 'base64'), trusted = comment.replace('trusted comment: ', '');
  if (!bytes.subarray(2, 10).equals(key.subarray(2, 10))) fail(`${name} : signé avec une autre clé.`);
  if (!verify(null, createHash('blake2b512').update(file).digest(), publicKey, bytes.subarray(10))) fail(`${name} : signature invalide.`);
  if (!verify(null, Buffer.concat([bytes.subarray(10), Buffer.from(trusted)]), publicKey, Buffer.from(global, 'base64'))) fail(`${name} : informations de signature invalides.`);
  if (!trusted.split('\t').includes(`version:${announced}`)) fail(`${name} : signé pour une autre version.`);
  console.log(`${name} : ${(file.length / 1048576).toFixed(1)} Mo, signature valide`);
}

async function verifyOnline() {
  const manifest = JSON.parse(await download(updater.endpoints[0])), entries = Object.entries(manifest.platforms);
  await Promise.all(entries.map(async ([system, { url, signature }]) => check(system, await download(url), signature, manifest.version)));
  console.log(`En ligne : ${manifest.version}. Dans le projet : ${version}.`);
}

async function announce() {
  const privateKey = process.env.LUMILOOKS_UPDATE_KEY || path.join(homedir(), '.tauri', 'lumilooks.key');
  if (!existsSync(privateKey)) fail(`Clé de signature absente : ${privateKey}\nSans elle, les applications installées refusent la mise à jour.`);
  const sums = new Map((await download(`${online}/SHA512SUMS.txt`)).toString('utf8').trim().split('\n').map((line) => { const [sum, name] = line.trim().split(/\s+\*?/); return [name, sum]; }));
  const work = await mkdtemp(path.join(tmpdir(), 'lumilooks-maj-'));
  try {
    const signed = await Promise.all(Object.entries(files).map(async ([name, systems]) => {
      const file = await download(`${online}/${name}`), local = path.join(work, name);
      if (createHash('sha512').update(file).digest('hex') !== sums.get(name)) fail(`${name} : empreinte SHA-512 différente de SHA512SUMS.txt.`);
      await writeFile(local, file);
      const result = spawnSync(process.execPath, [path.join(root, 'node_modules/@tauri-apps/cli/tauri.js'), 'signer', 'sign', '--private-key-path', privateKey, '--password', process.env.LUMILOOKS_UPDATE_PASSWORD || '', '--app-version', version, local], { stdio: ['ignore', 'ignore', 'inherit'] });
      if (result.status !== 0) fail(`${name} : signature impossible.`);
      const signature = (await readFile(`${local}.sig`, 'utf8')).trim();
      check(name, file, signature, version);
      return systems.map((system) => [system, { signature, url: `${online}/${name}` }]);
    }));
    await mkdir(path.join(root, 'updates'), { recursive: true });
    await writeFile(path.join(root, 'updates/latest.json'), JSON.stringify({ version, notes: `https://github.com/LuminosWeb/LumiLooks/releases/tag/v${version}`, pub_date: new Date().toISOString(), platforms: Object.fromEntries(signed.flat()) }, null, 2) + '\n');
    console.log(`updates/latest.json est prêt : envoyez-le sur la branche main pour proposer la version ${version}.`);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

await (process.argv.includes('--verify') ? verifyOnline() : announce());
