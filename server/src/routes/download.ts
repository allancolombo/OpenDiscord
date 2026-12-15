import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import { ANDROID_DOWNLOADS_DIR, DESKTOP_DOWNLOAD_URL, DOWNLOADS_DIR } from '../config.js';

/** Download do app desktop (público: o convite aparece também na tela de login). */
export const downloadRouter = Router();

type Installer = { kind: 'url'; url: string } | { kind: 'file'; file: string; name: string };

/** O endereço configurado ou o *setup.exe mais novo da pasta de downloads. */
async function windowsInstaller(): Promise<Installer | null> {
  if (DESKTOP_DOWNLOAD_URL) return { kind: 'url', url: DESKTOP_DOWNLOAD_URL };
  let names: string[];
  try {
    names = await readdir(DOWNLOADS_DIR);
  } catch {
    return null;
  }
  let best: { name: string; time: number } | null = null;
  for (const name of names) {
    if (!/setup\.exe$/i.test(name)) continue;
    const info = await stat(path.join(DOWNLOADS_DIR, name)).catch(() => null);
    if (info?.isFile() && (!best || info.mtimeMs > best.time)) best = { name, time: info.mtimeMs };
  }
  return best ? { kind: 'file', file: path.join(DOWNLOADS_DIR, best.name), name: best.name } : null;
}

downloadRouter.get('/download', async (_req, res) => {
  res.set('Cache-Control', 'no-cache');
  res.json({ windows: !!(await windowsInstaller()) });
});

downloadRouter.get('/download/windows', async (_req, res) => {
  const installer = await windowsInstaller();
  if (!installer) {
    res.status(404).json({ error: 'O instalador para Windows ainda não foi publicado neste servidor.' });
    return;
  }
  if (installer.kind === 'url') {
    res.redirect(302, installer.url);
    return;
  }
  res.set({ 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
  res.download(installer.name, installer.name, { root: DOWNLOADS_DIR, dotfiles: 'deny' }, (err) => {
    if (err && !res.headersSent) res.status(404).end();
  });
});

/**
 * Atualização automática do app desktop (atualizador do Tauri). releases/windows/latest.json
 * (gerado por `npm run release:desktop`) diz a versão, o instalador e a assinatura dele.
 * Sem versão nova: 204, e o app segue como está.
 */
interface Latest { version: string; file: string; signature: string; notes?: string; pubDate?: string }

const newer = (a: string, b: string) => {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
  return false;
};

downloadRouter.get('/desktop/update/:target/:arch/:current', async (req, res) => {
  res.set('Cache-Control', 'no-cache');
  let latest: Latest;
  try {
    latest = JSON.parse(await readFile(path.join(DOWNLOADS_DIR, 'latest.json'), 'utf8')) as Latest;
  } catch {
    res.status(204).end();
    return;
  }
  const current = String(req.params.current).replace(/^v/, '');
  if (req.params.target !== 'windows' || !/^[\w.-]+$/.test(latest.file) || !newer(latest.version, current)) {
    res.status(204).end();
    return;
  }
  // Endereço público (atrás do Cloudflare/Easypanel o protocolo vem no X-Forwarded-Proto).
  const proto = String(req.headers['x-forwarded-proto'] ?? req.protocol).split(',')[0]!.trim();
  const host = req.headers['x-forwarded-host'] ?? req.headers.host;
  res.json({
    version: latest.version,
    notes: latest.notes ?? '',
    pub_date: latest.pubDate,
    url: `${proto}://${host}/api/desktop/file/${encodeURIComponent(latest.file)}`,
    signature: latest.signature,
  });
});

/** O instalador citado no latest.json (só arquivos *setup.exe da pasta). */
downloadRouter.get('/desktop/file/:name', async (req, res) => {
  const name = path.basename(String(req.params.name));
  if (!/setup\.exe$/i.test(name)) {
    res.status(404).end();
    return;
  }
  res.set({ 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
  res.download(name, name, { root: DOWNLOADS_DIR, dotfiles: 'deny' }, (err) => {
    if (err && !res.headersSent) res.status(404).end();
  });
});

/**
 * Atualização automática do app Android. releases/android/latest.json (gerado por
 * `npm run release:android` ou pela action Android APK) diz a versão, o APK e o SHA-256 dele.
 * O app compara o versionCode com o instalado, baixa, confere o hash e a assinatura e só então
 * pede ao Android para instalar por cima. Sem APK publicado: 204.
 */
interface AndroidLatest { version: string; versionCode: number; file: string; sha256: string; size?: number; notes?: string; pubDate?: string }

const APK_NAME = /^[\w.-]+\.apk$/i;

downloadRouter.get('/android/latest', async (req, res) => {
  res.set('Cache-Control', 'no-cache');
  let latest: AndroidLatest;
  try {
    latest = JSON.parse(await readFile(path.join(ANDROID_DOWNLOADS_DIR, 'latest.json'), 'utf8')) as AndroidLatest;
  } catch {
    res.status(204).end();
    return;
  }
  if (!APK_NAME.test(latest.file) || !Number.isInteger(latest.versionCode) || !/^[a-f0-9]{64}$/i.test(latest.sha256)) {
    res.status(204).end();
    return;
  }
  const proto = String(req.headers['x-forwarded-proto'] ?? req.protocol).split(',')[0]!.trim();
  const host = req.headers['x-forwarded-host'] ?? req.headers.host;
  res.json({
    version: latest.version,
    versionCode: latest.versionCode,
    sha256: latest.sha256.toLowerCase(),
    size: latest.size,
    notes: latest.notes ?? '',
    pub_date: latest.pubDate,
    url: `${proto}://${host}/api/android/file/${encodeURIComponent(latest.file)}`,
  });
});

/** O APK citado no latest.json (só arquivos *.apk da pasta). */
downloadRouter.get('/android/file/:name', (req, res) => {
  const name = path.basename(String(req.params.name));
  if (!APK_NAME.test(name)) {
    res.status(404).end();
    return;
  }
  res.set({ 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
  res.type('application/vnd.android.package-archive');
  res.download(name, name, { root: ANDROID_DOWNLOADS_DIR, dotfiles: 'deny' }, (err) => {
    if (err && !res.headersSent) res.status(404).end();
  });
});
