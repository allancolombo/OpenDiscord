import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import express from 'express';
import { initJwtSecret, requireAuth } from './auth.js';
import { PORT, WEB_DIST } from './config.js';
import { migrate, pool, waitForDatabase } from './db.js';
import { loadVoiceMode } from './voiceMode.js';
import { loadMailConfig } from './mail.js';
import { loadInviteSetting, signupInvitesPublicRouter, signupInvitesRouter } from './signupInvites.js';
import { errorHandler } from './http.js';
import { initRealtime } from './realtime.js';
import * as rt from './realtime.js';
import { ensureUploadsDir, importDiskAttachments, sweepAttachments } from './attachments.js';
import { attachmentsPublicRouter, attachmentsRouter } from './routes/attachments.js';
import { authRouter } from './routes/auth.js';
import { oauthRouter } from './routes/oauth.js';
import { mediaPublicRouter } from './routes/media.js';
import { messagesRouter } from './routes/messages.js';
import { emojisRouter } from './routes/emojis.js';
import { soundsRouter } from './routes/sounds.js';
import { automodRouter } from './routes/automod.js';
import { invitesRouter } from './routes/invites.js';
import { serverInvitesRouter } from './routes/serverInvites.js';
import { inboxRouter } from './routes/inbox.js';
import { profileRouter } from './routes/profile.js';
import { steamPublicRouter, steamRouter } from './routes/steam.js';
import { loadProfileItems } from './profileItems.js';
import { loadCustomBadges } from './customBadges.js';
import { startClaudeLink } from './claudeLink.js';
import { claudeAdminRouter, claudeLinkRouter, mcpRouter } from './routes/claude.js';
import { turboRouter } from './routes/turbo.js';
import { loadTurbo, startTurbo } from './turbo.js';
import { clearLockedStyle } from './profileStyle.js';
import { rolesRouter } from './routes/roles.js';
import { readsRouter } from './routes/reads.js';
import { auditRouter } from './routes/audit.js';
import { friendsRouter } from './routes/friends.js';
import { dmsRouter } from './routes/dms.js';
import { myGamesRouter } from './routes/myGames.js';
import { teamCallRouter } from './routes/teamCall.js';
import { searchRouter } from './routes/search.js';
import { serversRouter } from './routes/servers.js';
import { officeLookRouter } from './routes/officeLook.js';
import { tableOverlayRouter, tableRouter } from './routes/table.js';
import { webhooksRouter, webhookPublicRouter } from './routes/webhooks.js';
import { downloadRouter } from './routes/download.js';
import { adminRouter } from './routes/admin.js';
import { concordRouter } from './routes/concord.js';
import { adminStatsRouter } from './routes/adminStats.js';
import { voiceErrorsRouter } from './routes/voiceErrors.js';
import { startVoiceErrors } from './voiceErrors.js';
import { badgesRouter } from './routes/badges.js';
import { applicationsRouter } from './routes/applications.js';
import { activitiesPublicRouter, activitiesRouter } from './routes/activities.js';
import { loadBuiltinGames } from './activities.js';
import { botGate, loadBots } from './bots.js';
import { flushTimes, startBadges } from './badges.js';
import { closeStaleSessions, loadGames } from './games.js';
import { lookupPending, onGameLookupChange } from './gameLookup.js';
import { refreshSuperadmins, startSuperadmins } from './superadmin.js';
import { ensureConcord } from './concordAccount.js';
import { startLetters } from './concordLetters.js';
import { groove } from './groove.js';
import { ensureLorito, startLorito, stopLorito } from './lorito.js';
import { botAccessRouter } from './routes/botAccess.js';
import { botStorageBody, botStorageRouter, STORAGE_PATH } from './routes/botStorage.js';
import { initPush } from './push.js';
import { startPushNotifications } from './pushNotify.js';
import { pushRouter } from './routes/push.js';
import { tvLinkRouter, tvPublicRouter } from './routes/tv.js';
import { ideasRouter } from './routes/ideas.js';
import { gameDealsRouter } from './routes/gameDeals.js';
import { startGameDeals } from './gameDeals.js';
import { initializeIntegrationSecrets } from './integrationSecrets.js';
import { integrationSecretsRouter } from './routes/integrationSecrets.js';

await waitForDatabase();
await migrate();
await initializeIntegrationSecrets();
await loadVoiceMode();
await loadMailConfig();
await loadInviteSetting();
await rt.loadNudgeSetting();
await initJwtSecret();
await loadBots();
// Os bots que vêm em todo servidor: Lorito e Groove (os programas ligam depois que o servidor estiver ouvindo).
await ensureLorito();
await groove.ensure();
// O perfil oficial do Concord, que manda as cartas (depois de o servidor estar ouvindo).
await ensureConcord();
await loadGames();
await loadProfileItems();
await loadCustomBadges();
await loadTurbo();
startTurbo(clearLockedStyle);
loadBuiltinGames();
onGameLookupChange((exe) => void rt.gameChanged(exe).catch(() => undefined));
void lookupPending();
await closeStaleSessions();
await refreshSuperadmins();
startSuperadmins();
startBadges();
startVoiceErrors();
startClaudeLink();
await initPush();
startPushNotifications();
await ensureUploadsDir();
void importDiskAttachments().catch((err) => console.error("[anexos] falha ao levar arquivos para o banco", err));

// Limpa anexos órfãos ao subir e de hora em hora.
const runSweep = () => sweepAttachments().catch((err) => console.error('[anexos] falha na limpeza', err));
void runSweep();
setInterval(runSweep, 60 * 60 * 1000).unref();

const app = express();
app.disable('x-powered-by');
// O conector do Claude manda SVGs desenhados (até 512 KB) dentro do JSON da ferramenta.
app.use('/api/mcp', express.json({ limit: '1mb' }));
// Armazenamento dos bots: corpo maior, lido só depois de conferir o token do bot.
app.use(`/api${STORAGE_PATH}`, requireAuth, ...botStorageBody);
app.use(express.json({ limit: '100kb' }));

app.get('/api/health', async (_req, res) => {
  await pool.query('SELECT 1');
  res.json({ ok: true });
});
// B2: token de bot só passa nas rotas liberadas para bots.
app.use('/api', botGate);
app.use('/api/media', mediaPublicRouter);
app.use('/api/steam', steamPublicRouter);
app.use('/api/attachments', attachmentsPublicRouter);
// Atividades: arquivos dos jogos e o SDK (o <iframe> do jogo não manda login).
app.use('/api/activities', activitiesPublicRouter);
app.use('/api', signupInvitesPublicRouter);
app.use('/api/auth/oauth', oauthRouter);
app.use('/api/auth', authRouter);
app.use('/api', webhookPublicRouter);
app.use('/api', downloadRouter);
// Conector do Claude local do superadmin: o script e o MCP usam o token do conector, não o login.
app.use('/api/claude-link', claudeLinkRouter);
// Modo TV: pedir código e buscar o token (sem login) e as rotas da própria TV.
app.use('/api', tvPublicRouter);
// Overlay da mesa de RPG para o OBS: o segredo está no link.
app.use('/api', tableOverlayRouter);
app.use('/api/mcp', mcpRouter);
app.use('/api', requireAuth, profileRouter, concordRouter, steamRouter, serversRouter, tableRouter, rolesRouter, messagesRouter, attachmentsRouter, readsRouter, auditRouter, friendsRouter, dmsRouter, myGamesRouter, teamCallRouter, searchRouter, emojisRouter, soundsRouter, inboxRouter, automodRouter, invitesRouter, serverInvitesRouter, webhooksRouter, adminRouter, adminStatsRouter, voiceErrorsRouter, badgesRouter, applicationsRouter, botAccessRouter, botStorageRouter, activitiesRouter, claudeAdminRouter, turboRouter, pushRouter, tvLinkRouter, ideasRouter, officeLookRouter, signupInvitesRouter);
app.use('/api', requireAuth, gameDealsRouter);
app.use('/api', requireAuth, integrationSecretsRouter);
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Rota não encontrada' });
});

// Em produção o próprio servidor entrega o front compilado (web/dist).
if (existsSync(WEB_DIST)) {
  // Arquivos com hash no nome nunca mudam: o navegador pode guardar para sempre.
  app.use('/assets', express.static(path.join(WEB_DIST, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }));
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
  startLorito();
  groove.start();
  startGameDeals();
  startLetters();
});

// Encerramento limpo (docker stop, Ctrl+C).
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    console.log(`[opendiscord] ${signal} recebido, encerrando…`);
    // Primeiro os bots, que ainda gravam os dados deles por este servidor.
    void Promise.all([stopLorito(), groove.stop()]).finally(() => {
      httpServer.close();
      // U8: grava o tempo online/em chamada que ainda está em memória.
      void flushTimes()
        .catch((err) => console.error('[insígnias] gravar tempos', err))
        .finally(() => void pool.end().finally(() => process.exit(0)));
    });
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
