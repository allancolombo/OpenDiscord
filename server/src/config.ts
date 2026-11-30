import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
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
export const DATA_DIR = path.resolve(SERVER_ROOT, process.env.DATA_DIR ?? 'data');
export const WEB_DIST = path.resolve(SERVER_ROOT, process.env.WEB_DIST ?? '../web/dist');
export const MAX_VOICE_PARTICIPANTS = Number(process.env.MAX_VOICE_PARTICIPANTS ?? 8);

mkdirSync(DATA_DIR, { recursive: true });

function loadJwtSecret(): string {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  const file = path.join(DATA_DIR, 'jwt.secret');
  if (existsSync(file)) return readFileSync(file, 'utf8').trim();
  const secret = randomBytes(48).toString('hex');
  writeFileSync(file, secret, { mode: 0o600 });
  return secret;
}

export const JWT_SECRET = loadJwtSecret();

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
