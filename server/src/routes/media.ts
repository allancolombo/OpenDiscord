import { Router } from 'express';
import { q } from '../db.js';
import { param } from '../http.js';

/**
 * Imagens públicas por id aleatório (o <img> não manda cabeçalho de login).
 * O id muda a cada envio, então o cache pode ser eterno.
 */
export const mediaPublicRouter = Router();

mediaPublicRouter.get('/:id', async (req, res) => {
  const id = param(req, 'id');
  const row = /^[a-f0-9]{32}$/.test(id)
    ? await q.one<{ mime: string; data: Buffer }>('SELECT mime, data FROM media WHERE id = $1', id)
    : undefined;
  if (!row) {
    res.status(404).end();
    return;
  }
  res.set({
    'Content-Type': row.mime,
    'Cache-Control': 'public, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff',
    // SVG (decoração/efeito desenhados) precisa do próprio CSS para animar; script nunca.
    'Content-Security-Policy':
      row.mime === 'image/svg+xml' ? "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox" : "default-src 'none'; sandbox",
    'Cross-Origin-Resource-Policy': 'same-origin',
  });
  res.send(row.data);
});
