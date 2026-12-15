/**
 * Publica uma versão nova do app Android, num comando só:
 *
 *   npm run release:android
 *
 * 1. Gera o APK de release (versão = scripts/version.mjs, sobe a cada commit) assinado com a chave
 *    de release (desktop/src-tauri/gen/android/keystore.properties ou as variáveis ANDROID_KEYSTORE_*).
 * 2. Copia para releases/android/ (só o mais novo fica) e escreve o latest.json com o versionCode e
 *    o SHA-256 do APK.
 * 3. Depois é só commitar e subir o Docker: os apps Android instalados baixam a versão nova e
 *    oferecem instalar por cima (ver AppUpdater.kt).
 *
 * O APK tem que sair sempre com a MESMA chave: o Android recusa instalar por cima um APK assinado
 * com outra.
 */
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { appVersion } from './version.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DESKTOP = path.join(ROOT, 'desktop');
const ANDROID = path.join(DESKTOP, 'src-tauri', 'gen', 'android');
const OUT = path.join(ROOT, 'releases', 'android');
const APK = path.join(ANDROID, 'app', 'build', 'outputs', 'apk', 'universal', 'release', 'app-universal-release.apk');

if (!existsSync(path.join(ANDROID, 'keystore.properties')) && !process.env.ANDROID_KEYSTORE_PATH) {
  console.error('[android] Falta a chave de release: desktop/src-tauri/gen/android/keystore.properties ou ANDROID_KEYSTORE_PATH.');
  console.error('[android] Sem ela o APK sai sem assinatura e os apps instalados não aceitam a atualização.');
  process.exit(1);
}

// Mesmo critério do release desktop: com alterações não commitadas, já leva o número do próximo commit.
const current = appVersion();
const version = current.dirty ? current.version.replace(/\.(\d+)$/, (_, n) => `.${Number(n) + 1}`) : current.version;
const { commit } = current;
console.log(`[android] Concord ${version} (commit ${commit})`);

const override = path.join(os.tmpdir(), `concord-android-${process.pid}.json`);
writeFileSync(override, JSON.stringify({ version }));
try {
  execSync(`npx tauri android build --apk --target aarch64 --target armv7 --target x86_64 --config "${override}"`, {
    cwd: DESKTOP,
    stdio: 'inherit',
    env: { ...process.env, CONCORD_VERSION: version },
  });
} finally {
  rmSync(override, { force: true });
}

if (!existsSync(APK)) {
  console.error(`[android] não achei o APK em ${APK}`);
  process.exit(1);
}
// O Tauri grava o versionCode que usou (major*1000000 + minor*1000 + patch) aqui.
const props = readFileSync(path.join(ANDROID, 'app', 'tauri.properties'), 'utf8');
const versionCode = Number(/tauri\.android\.versionCode=(\d+)/.exec(props)?.[1]);
if (!Number.isInteger(versionCode) || versionCode <= 0) {
  console.error('[android] não consegui ler o versionCode em tauri.properties');
  process.exit(1);
}

const name = `Concord_${version}.apk`;
mkdirSync(OUT, { recursive: true });
for (const old of readdirSync(OUT)) if (/\.apk$/i.test(old) && old !== name) rmSync(path.join(OUT, old));
copyFileSync(APK, path.join(OUT, name));
const bytes = readFileSync(path.join(OUT, name));
writeFileSync(
  path.join(OUT, 'latest.json'),
  JSON.stringify(
    {
      version,
      versionCode,
      file: name,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      size: statSync(path.join(OUT, name)).size,
      notes: `Commit ${commit}`,
      pubDate: new Date().toISOString(),
    },
    null,
    2,
  ) + '\n',
);
console.log(`[android] pronto: releases/android/${name} (versionCode ${versionCode})`);
console.log('[android] agora é só commitar e subir o Docker.');
