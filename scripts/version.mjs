/**
 * Versão do Concord: <major>.<minor> do package.json da raiz + número de commits como patch.
 * Cada commit sobe a versão sozinho (0.1.0 → 0.1.137), sem arquivo para lembrar de mudar.
 * Para um salto maior, troque "version" no package.json da raiz (ex.: 0.2.0).
 *
 *   node scripts/version.mjs          → imprime a versão
 *   node scripts/version.mjs --sync   → grava no app desktop (tauri.conf.json), antes do build
 */
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const git = (cmd) => {
  try {
    return execSync(`git ${cmd}`, { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return '';
  }
};

export function appVersion() {
  // Release: a versão já vem decidida (scripts/release-desktop.mjs).
  if (process.env.CONCORD_VERSION) {
    return { version: process.env.CONCORD_VERSION, commit: git('rev-parse --short HEAD') || 'dev', dirty: false, builtAt: new Date().toISOString() };
  }
  const base = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version ?? '0.1.0';
  const [major = '0', minor = '1'] = base.split('.');
  const count = Number(git('rev-list --count HEAD')) || 0;
  // Sem git (build do Docker, que não leva a pasta .git): usa a versão do último release do app.
  if (!count) {
    try {
      const latest = JSON.parse(readFileSync(path.join(ROOT, 'releases/windows/latest.json'), 'utf8'));
      return { version: latest.version, commit: String(latest.notes ?? '').replace(/^Commit /, '') || 'release', dirty: false, builtAt: new Date().toISOString() };
    } catch {
      // segue com o que tem
    }
  }
  return {
    version: `${major}.${minor}.${count}`,
    commit: git('rev-parse --short HEAD') || 'dev',
    dirty: git('status --porcelain') !== '',
    builtAt: new Date().toISOString(),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const v = appVersion();
  if (process.argv.includes('--sync')) {
    const file = path.join(ROOT, 'desktop/src-tauri/tauri.conf.json');
    const conf = readFileSync(file, 'utf8');
    writeFileSync(file, conf.replace(/("version"\s*:\s*")[^"]*(")/, `$1${v.version}$2`));
    console.log(`[versão] app desktop: ${v.version}`);
  } else {
    console.log(v.version);
  }
}
