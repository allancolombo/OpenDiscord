/**
 * Publica uma versão nova do app desktop, num comando só:
 *
 *   npm run release:desktop
 *
 * 1. Gera o instalador assinado (versão = scripts/version.mjs, sobe a cada commit).
 * 2. Copia para releases/windows/ (só o mais novo fica) e escreve o latest.json.
 * 3. Depois é só commitar e subir o Docker: o site passa a oferecer esse instalador e os apps
 *    já instalados se atualizam sozinhos.
 *
 * A chave que assina fica FORA do repositório: %USERPROFILE%\.concord\updater.key
 * (ou na variável TAURI_SIGNING_PRIVATE_KEY). Sem ela os apps recusam a atualização.
 */
import { execSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { appVersion } from './version.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'releases', 'windows');
const BUNDLE = path.join(ROOT, 'desktop', 'src-tauri', 'target', 'release', 'bundle', 'nsis');

const keyFile = path.join(os.homedir(), '.concord', 'updater.key');
const env = { ...process.env };
if (!env.TAURI_SIGNING_PRIVATE_KEY) {
  if (!existsSync(keyFile)) {
    console.error(`Chave de assinatura não encontrada em ${keyFile}.`);
    console.error('Sem ela os apps instalados não aceitam a atualização. Gere com: npx tauri signer generate -w "%USERPROFILE%/.concord/updater.key"');
    process.exit(1);
  }
  env.TAURI_SIGNING_PRIVATE_KEY = readFileSync(keyFile, 'utf8').trim();
}
env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ??= '';

// Com alterações ainda não commitadas, o instalador vai no próximo commit: já leva o número dele
// (assim a versão do instalador bate com o commit/tag que o contém).
const current = appVersion();
const version = current.dirty ? current.version.replace(/\.(\d+)$/, (_, n) => `.${Number(n) + 1}`) : current.version;
const { commit } = current;
env.CONCORD_VERSION = version;
console.log(`[release] Concord ${version} (commit ${commit})`);
execSync('npm run build', { cwd: path.join(ROOT, 'desktop'), stdio: 'inherit', env });

const name = `Concord_${version}_x64-setup.exe`;
const installer = path.join(BUNDLE, name);
if (!existsSync(installer) || !existsSync(`${installer}.sig`)) {
  console.error(`[release] não achei ${name} (e o .sig) em ${BUNDLE}`);
  process.exit(1);
}

mkdirSync(OUT, { recursive: true });
for (const old of readdirSync(OUT)) if (/setup\.exe$/i.test(old) && old !== name) rmSync(path.join(OUT, old));
copyFileSync(installer, path.join(OUT, name));
writeFileSync(
  path.join(OUT, 'latest.json'),
  JSON.stringify(
    { version, file: name, signature: readFileSync(`${installer}.sig`, 'utf8').trim(), notes: `Commit ${commit}`, pubDate: new Date().toISOString() },
    null,
    2,
  ) + '\n',
);
console.log(`[release] pronto: releases/windows/${name}`);
console.log('[release] agora é só commitar e subir o Docker.');
