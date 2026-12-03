import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import { DESKTOP_DOWNLOAD_URL, DOWNLOADS_DIR } from '../config.js';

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
  res.download(installer.file, installer.name, { dotfiles: 'deny' }, (err) => {
    if (err && !res.headersSent) res.status(404).end();
  });
});
