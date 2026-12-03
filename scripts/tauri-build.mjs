/**
 * `npm run build` do app desktop: grava a versão (scripts/version.mjs), carrega a chave que
 * assina as atualizações (%USERPROFILE%/.concord/updater.key, fora do repositório) e roda o
 * `tauri build` com os argumentos recebidos (ex.: --no-bundle).
 */
import { execSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = { ...process.env };
const keyFile = path.join(os.homedir(), '.concord', 'updater.key');
if (!env.TAURI_SIGNING_PRIVATE_KEY && existsSync(keyFile)) env.TAURI_SIGNING_PRIVATE_KEY = readFileSync(keyFile, 'utf8').trim();
env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ??= '';
if (!env.TAURI_SIGNING_PRIVATE_KEY) {
  console.error(`[build] sem a chave de assinatura (${keyFile}): o instalador não sai assinado e o build falha.`);
}
execSync('node ../scripts/version.mjs --sync', { cwd: path.join(ROOT, 'desktop'), stdio: 'inherit' });
execSync(`npx tauri build ${process.argv.slice(2).join(' ')}`, { cwd: path.join(ROOT, 'desktop'), stdio: 'inherit', env });
