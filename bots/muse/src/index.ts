/**
 * Muse: bot de conversa do OpenDiscord. Fica quieto no canal e só responde quando alguém
 * o menciona, usando um modelo de IA configurado por variáveis de ambiente.
 * Como ligar: veja o README.md desta pasta.
 */
import { resolve } from 'node:path';
import { loadConfig, type MuseConfig } from './config.js';
import { MuseHandler } from './handler.js';
import { Client } from './sdk/client.js';

try {
  process.loadEnvFile(resolve(import.meta.dirname, '../.env'));
} catch {
  // sem .env: usa só as variáveis do ambiente (é o caso no Easypanel/Docker)
}

let config: MuseConfig;
try {
  config = loadConfig();
} catch (err) {
  console.error(`[muse] ${(err as Error).message}`);
  process.exit(1);
}

const client = new Client({ baseUrl: config.baseUrl, token: config.token });
const handler = new MuseHandler(client, config);

client.on('ready', () => {
  console.log(
    `[muse] conectado como @${client.me.username} em ${client.servers.size} servidor(es); ` +
      'respondo quando me mencionarem.',
  );
});
client.on('message', (message) => handler.handle(message));
client.on('serverJoin', (details) => console.log(`[muse] entrei no servidor "${details.server.name}".`));
client.on('serverLeave', () => console.log('[muse] saí de um servidor.'));
client.on('revoked', () => {
  console.error('[muse] o token foi trocado ou o bot foi apagado: desligando.');
  client.close();
  process.exit(1);
});
client.on('error', (err) => console.error(`[muse] ${err.message}`));

process.on('SIGINT', () => {
  client.close();
  process.exit(0);
});
process.on('SIGTERM', () => {
  client.close();
  process.exit(0);
});

try {
  await client.login();
} catch (err) {
  console.error(`[muse] não consegui começar: ${(err as Error).message}`);
  process.exit(1);
}
