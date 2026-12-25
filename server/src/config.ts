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
export const MAX_VOICE_PARTICIPANTS = Number(process.env.MAX_VOICE_PARTICIPANTS ?? 25);
/** Chave privada da IsThereAnyDeal, usada somente pelo servidor. */
export const ITAD_API_KEY = process.env.ITAD_API_KEY?.trim() ?? '';
/** Pasta dos anexos das mensagens (relativa a server/ se não for absoluta). */
export const UPLOADS_DIR = path.resolve(SERVER_ROOT, process.env.UPLOADS_DIR ?? 'data/uploads');
/** Tamanho máximo de cada anexo, em MB (guardado no banco, então no máximo 30 por enquanto). */
export const MAX_UPLOAD_MB = Math.min(30, Math.max(1, Number(process.env.MAX_UPLOAD_MB ?? 30) || 30));

/**
 * App desktop para Windows (convite "baixe o app" no navegador). Ou um endereço https onde o
 * instalador está publicado (ex.: release do GitHub), ou o instalador mais novo (*setup.exe)
 * dentro de DOWNLOADS_DIR. Sem nenhum dos dois, o convite não aparece.
 */
export const DESKTOP_DOWNLOAD_URL = (() => {
  const raw = process.env.DESKTOP_DOWNLOAD_URL?.trim();
  if (!raw) return null;
  try {
    return new URL(raw).protocol === 'https:' ? raw : null;
  } catch {
    return null;
  }
})();
/** Instalador e versão do app desktop: releases/windows do repositório (vai junto na imagem Docker). */
export const DOWNLOADS_DIR = path.resolve(SERVER_ROOT, process.env.DOWNLOADS_DIR ?? '../releases/windows');
/**
 * APK do app Android e o latest.json dele: releases/android do repositório (vai junto na imagem
 * Docker). O app Android consulta /api/android/latest para se atualizar sozinho.
 */
export const ANDROID_DOWNLOADS_DIR = path.resolve(SERVER_ROOT, process.env.ANDROID_DOWNLOADS_DIR ?? '../releases/android');

/**
 * Conexão com o Postgres, nesta ordem:
 * 1. DATABASE_URL (postgres://usuario:senha@host:5432/banco)
 * 2. variáveis padrão do Postgres (PGHOST, PGPORT, PGUSER, PGPASSWORD, PGDATABASE)
 * 3. padrão de desenvolvimento: o serviço "postgres" do docker-compose exposto em localhost
 */
const DEV_DATABASE_URL = 'postgres://opendiscord:opendiscord@localhost:5432/opendiscord';
const usesPgEnv = !process.env.DATABASE_URL && !!process.env.PGHOST;
export const DATABASE_URL: string | null = process.env.DATABASE_URL || (usesPgEnv ? null : DEV_DATABASE_URL);
/** true = nada foi configurado e estamos no padrão de desenvolvimento (localhost). */
export const DATABASE_IS_DEV_DEFAULT = !process.env.DATABASE_URL && !usesPgEnv;
export const DATABASE_POOL_MAX = Number(process.env.DATABASE_POOL_MAX ?? 10);

/** Onde estamos tentando conectar, sem expor a senha (para logs). */
export function describeDatabase(): string {
  if (!DATABASE_URL) {
    const env = process.env;
    return `${env.PGUSER ?? '?'}@${env.PGHOST}:${env.PGPORT ?? 5432}/${env.PGDATABASE ?? env.PGUSER ?? '?'} (variáveis PG*)`;
  }
  try {
    const url = new URL(DATABASE_URL);
    return `${decodeURIComponent(url.username) || '?'}@${url.hostname}:${url.port || 5432}${url.pathname}`;
  } catch {
    return 'DATABASE_URL inválida (não é uma URL postgres://...)';
  }
}

/** Se vazio, um segredo é gerado na primeira execução e guardado no próprio banco. */
export const JWT_SECRET_ENV = process.env.JWT_SECRET || null;

/** Tamanho máximo de imagem enviada (foto de perfil, ícone de servidor). */
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
/** U7: foto de perfil em GIF vai como veio (sem recorte), então pode ser maior. */
export const MAX_GIF_AVATAR_BYTES = 8 * 1024 * 1024;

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

/**
 * LiveKit (SFU): voz, câmera e tela passam por ele. LIVEKIT_URL é o endereço que o NAVEGADOR usa
 * (wss://rtc.seudominio.com em produção). Em desenvolvimento, sem nada configurado, usa o
 * `livekit-server --dev` local (docker compose up livekit) com as chaves de teste dele.
 */
export const LIVEKIT = (() => {
  const dev = process.env.NODE_ENV !== 'production';
  const url = process.env.LIVEKIT_URL?.trim() || (dev ? 'ws://localhost:7880' : '');
  const apiKey = process.env.LIVEKIT_API_KEY?.trim() || (dev ? 'devkey' : '');
  const apiSecret = process.env.LIVEKIT_API_SECRET?.trim() || (dev ? 'secret' : '');
  /** endereço que o servidor usa para falar com o LiveKit (dentro do Docker: http://livekit:7880) */
  const apiUrl = (process.env.LIVEKIT_API_URL?.trim() || url).replace(/^ws/, 'http');
  if (!url || !apiKey || !apiSecret) {
    console.warn('[config] LIVEKIT_URL, LIVEKIT_API_KEY e LIVEKIT_API_SECRET não configurados: chamadas de voz desligadas.');
    return null;
  }
  return { url, apiUrl, apiKey, apiSecret };
})();

/**
 * E-mail (A1). SMTP_URL no formato smtp://usuario:senha@host:587 (ou smtps:// na porta 465).
 * Sem SMTP_URL, os e-mails não saem: o conteúdo vai para o log do servidor (bom para desenvolvimento).
 */
export const SMTP_URL = process.env.SMTP_URL || null;
export const MAIL_FROM = process.env.MAIL_FROM || 'Concord <no-reply@localhost>';
/** Endereço público do app, usado nos links dos e-mails (ex.: https://chat.exemplo.com). */
export const PUBLIC_URL = (process.env.PUBLIC_URL || `http://localhost:${process.env.PORT ?? 3001}`).replace(/\/+$/, '');

/**
 * Entrar com Google e GitHub (A6). Cada um só aparece na tela de entrada se tiver o id e o segredo.
 * O endereço de retorno a cadastrar no Google/GitHub é `${PUBLIC_URL}/api/auth/oauth/<google|github>/callback`.
 */
export type OAuthProviderId = 'google' | 'github';
export const OAUTH_CREDENTIALS: Partial<Record<OAuthProviderId, { clientId: string; clientSecret: string }>> = (() => {
  const out: Partial<Record<OAuthProviderId, { clientId: string; clientSecret: string }>> = {};
  for (const [id, prefix] of [
    ['google', 'GOOGLE'],
    ['github', 'GITHUB'],
  ] as const) {
    const clientId = process.env[`${prefix}_CLIENT_ID`]?.trim();
    const clientSecret = process.env[`${prefix}_CLIENT_SECRET`]?.trim();
    if (clientId && clientSecret) out[id] = { clientId, clientSecret };
    else if (clientId || clientSecret) console.warn(`[config] ${prefix}_CLIENT_ID e ${prefix}_CLIENT_SECRET precisam vir juntos: entrar com ${id} desligado.`);
  }
  return out;
})();

/**
 * Lorito, o bot que vem em todo servidor: o servidor cria o bot e roda o programa dele
 * (bots/lorito). "off" desliga (ex.: numa segunda cópia do servidor apontando para o mesmo banco).
 */
export const LORITO_ENABLED = process.env.LORITO !== 'off';

/**
 * Groove, o bot de música que vem em todo servidor (bots/groove, B3): o servidor cria o bot e roda o
 * programa dele, que precisa do ffmpeg e do yt-dlp. "off" desliga.
 */
export const GROOVE_ENABLED = process.env.GROOVE !== 'off';

/**
 * Conquistas da Steam no perfil. Chave em https://steamcommunity.com/dev/apikey. Sem ela, o botão
 * "Entrar com a Steam" não aparece (o login da Steam só devolve o SteamID; os jogos e as conquistas
 * vêm da Steam Web API).
 */
export const STEAM_API_KEY = process.env.STEAM_API_KEY?.trim() || null;

/** Prévia de links (M7): "off" desliga a busca das páginas. */
export const LINK_PREVIEWS = process.env.LINK_PREVIEWS !== 'off';
/**
 * Só para testes locais: deixa a prévia buscar endereços da rede interna. NUNCA ligue em produção:
 * qualquer pessoa poderia fazer o servidor acessar serviços internos.
 */
export const LINK_PREVIEW_ALLOW_PRIVATE = process.env.LINK_PREVIEW_ALLOW_PRIVATE === '1';

/**
 * Nomes de usuário exclusivos do dono do Concord (superadmins). Ninguém consegue se cadastrar nem
 * trocar o nome para eles; as contas são criadas com `npm run admin -w server -- <usuario>`.
 */
export const RESERVED_USERNAMES = new Set(
  (process.env.ADMIN_USERNAMES ?? 'admin,allan')
    .split(',')
    .map((u) => u.trim().toLowerCase())
    .filter(Boolean),
);

/**
 * Quem usa o painel de administração sem ser superadmin: vê e muda o que está no painel, mas não
 * ganha poder dentro dos servidores dos outros. Os nomes também ficam reservados.
 */
export const PANEL_USERNAMES = new Set(
  (process.env.PANEL_USERNAMES ?? 'foxobr,allan,gatomaconha')
    .split(',')
    .map((u) => u.trim().toLowerCase())
    .filter(Boolean),
);

/**
 * Quem faz o Concord: estas contas ganham sozinhas a insígnia Desenvolvedor do Concord (badges.ts).
 * Os nomes também ficam reservados: quem já usa continua com o seu, e ninguém mais pega um deles.
 */
export const DEVELOPER_USERNAMES = new Set(
  (process.env.DEVELOPER_USERNAMES ?? 'foxobr,allan,gatomaconha')
    .split(',')
    .map((u) => u.trim().toLowerCase())
    .filter(Boolean),
);

/**
 * U8 (insígnias): fim do beta. Contas criadas até esta data (ISO, ex. 2027-03-01) ganham a insígnia
 * do beta; sem a variável, o beta continua aberto e toda conta ganha.
 */
export const BETA_ENDS_AT: number | null = (() => {
  const raw = process.env.BETA_ENDS_AT?.trim();
  if (!raw) return null;
  const at = Date.parse(raw);
  if (Number.isNaN(at)) {
    console.warn(`[insígnias] BETA_ENDS_AT inválido (${raw}); o beta segue aberto.`);
    return null;
  }
  return at;
})();

/**
 * U8: chance da insígnia Estrela Cadente, sorteada a cada minuto para cada pessoa conectada:
 * 1 em BADGE_STAR_ONE_IN. O padrão (1 bilhão) dá 0,0000001%. Só mude para testar.
 */
export const BADGE_STAR_ONE_IN = Math.max(1, Math.floor(Number(process.env.BADGE_STAR_ONE_IN ?? 1_000_000_000) || 1_000_000_000));

/**
 * U10, só para testes: o relógio das datas comemorativas começa neste momento (ISO, ex.:
 * 2026-12-24T22:00:00-03:00) quando o servidor sobe e daí anda junto com o relógio de verdade.
 * Vazio = hora certa. Nunca defina em produção.
 */
export const BADGE_EVENT_CLOCK_OFFSET: number = (() => {
  const raw = process.env.BADGE_EVENT_CLOCK?.trim();
  if (!raw) return 0;
  const at = Date.parse(raw);
  if (Number.isNaN(at)) {
    console.warn(`[insígnias] BADGE_EVENT_CLOCK inválido (${raw}); as datas usam a hora certa.`);
    return 0;
  }
  console.warn(`[insígnias] BADGE_EVENT_CLOCK=${raw}: as datas comemorativas usam um relógio de teste.`);
  return at - Date.now();
})();
