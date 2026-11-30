import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
/** Raiz do pacote do servidor (server/), rodando tanto de src/ quanto de dist/. */
export const SERVER_ROOT = path.resolve(here, '..');

const envFile = path.join(SERVER_ROOT, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

// --port=N na linha de comando tem prioridade sobre a variável PORT
// (o script de dev fixa 3001, que é para onde o proxy do Vite aponta).
const portArg = process.argv.find((a) => a.startsWith('--port='))?.slice('--port='.length);
export const PORT = Number(portArg ?? process.env.PORT ?? 3001);
export const WEB_DIST = path.resolve(SERVER_ROOT, process.env.WEB_DIST ?? '../web/dist');
export const MAX_VOICE_PARTICIPANTS = Number(process.env.MAX_VOICE_PARTICIPANTS ?? 8);

/** Padrão bate com o serviço "postgres" do docker-compose.yml. */
export const DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgres://opendiscord:opendiscord@localhost:5432/opendiscord';
export const DATABASE_POOL_MAX = Number(process.env.DATABASE_POOL_MAX ?? 10);

/** Se vazio, um segredo é gerado na primeira execução e guardado no próprio banco. */
export const JWT_SECRET_ENV = process.env.JWT_SECRET || null;

/** Tamanho máximo de imagem enviada (foto de perfil, ícone de servidor). */
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

export interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

function loadIceServers(): IceServer[] {
  const raw = process.env.ICE_SERVERS;
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed as IceServer[];
    } catch {
      console.warn('[config] ICE_SERVERS não é um JSON válido, usando o STUN padrão.');
    }
  }
  return [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
}

export const ICE_SERVERS = loadIceServers();
