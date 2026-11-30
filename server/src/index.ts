import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import express from 'express';
import { requireAuth } from './auth.js';
import { PORT, WEB_DIST } from './config.js';
import { db } from './db.js';
import { errorHandler } from './http.js';
import { initRealtime } from './realtime.js';
import { authRouter } from './routes/auth.js';
import { messagesRouter } from './routes/messages.js';
import { serversRouter } from './routes/servers.js';

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '100kb' }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});
app.use('/api/auth', authRouter);
app.use('/api', requireAuth, serversRouter, messagesRouter);
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Rota não encontrada' });
});

// Em produção o próprio servidor entrega o front compilado (web/dist).
if (existsSync(WEB_DIST)) {
  app.use(express.static(WEB_DIST));
  app.use((req, res, next) => {
    if (req.method === 'GET' && !req.path.startsWith('/socket.io')) {
      res.sendFile(path.join(WEB_DIST, 'index.html'));
      return;
    }
    next();
  });
}

app.use(errorHandler);

const httpServer = createServer(app);
initRealtime(httpServer);

httpServer.listen(PORT, () => {
  console.log(`[opendiscord] servidor ouvindo em http://localhost:${PORT}`);
});

// Encerramento limpo (docker stop, Ctrl+C): fecha o banco para gravar o WAL.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    console.log(`[opendiscord] ${signal} recebido, encerrando…`);
    httpServer.close();
    db.close();
    process.exit(0);
  });
}
