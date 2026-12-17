/**
 * Configuração do bot Muse, só por variáveis de ambiente (ver .env.example e o README).
 * Nenhum segredo tem valor padrão: token e chave do modelo vêm do ambiente de quem roda.
 */

export interface MuseConfig {
  /** token do bot, criado em "Meus bots" no OpenDiscord */
  token: string;
  /** endereço da API do OpenDiscord */
  baseUrl: string;
  /** endpoint chat completions (compatível com OpenAI) do provedor escolhido */
  modelApiUrl: string;
  /** chave do provedor do modelo; fica só no ambiente, nunca no repositório */
  modelApiKey: string;
  /** nome do modelo no provedor */
  model: string;
  /** quantas mensagens recentes do canal entram como contexto (0 = nenhuma) */
  contextMessages: number;
  /** espera mínima entre duas respostas para a mesma pessoa no mesmo canal */
  cooldownMs: number;
  /** tamanho máximo de cada mensagem da resposta (o app aceita até 2000 caracteres) */
  maxReplyChars: number;
  /** instruções extras somadas ao prompt padrão (não substituem as regras de segurança) */
  extraSystemPrompt?: string;
  /** se preenchido, o bot só responde nestes canais */
  allowedChannels: Set<string> | null;
  /** tempo limite da chamada ao modelo */
  modelTimeoutMs: number;
  temperature?: number;
  maxTokens?: number;
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

function numberEnv(env: NodeJS.ProcessEnv, name: string, fallback: number, min: number, max: number): number {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) throw new Error(`${name} precisa ser um número (veio "${raw}").`);
  return clamp(value, min, max);
}

/** Lê e valida o ambiente; o erro lista só os nomes das variáveis, nunca os valores. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): MuseConfig {
  const get = (name: string) => env[name]?.trim() || undefined;

  const required = ['MUSE_TOKEN', 'MUSE_MODEL_API_URL', 'MUSE_MODEL_API_KEY', 'MUSE_MODEL'] as const;
  const missing = required.filter((name) => !get(name));
  if (missing.length > 0) {
    throw new Error(
      `faltam variáveis obrigatórias: ${missing.join(', ')}. ` +
        'Preencha em bots/muse/.env (local) ou nas variáveis do serviço (Easypanel); veja bots/muse/README.md.',
    );
  }

  const modelApiUrl = get('MUSE_MODEL_API_URL')!;
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(modelApiUrl);
  } catch {
    throw new Error('MUSE_MODEL_API_URL precisa ser uma URL completa, ex.: https://provedor.exemplo/v1/chat/completions');
  }
  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    throw new Error('MUSE_MODEL_API_URL precisa começar com https:// (ou http:// só para teste local).');
  }

  const allowed = get('MUSE_ALLOWED_CHANNELS')
    ?.split(',')
    .map((id) => id.trim())
    .filter(Boolean);

  const temperatureRaw = get('MUSE_MODEL_TEMPERATURE');
  const temperature = temperatureRaw === undefined ? undefined : Number(temperatureRaw);
  if (temperature !== undefined && !Number.isFinite(temperature)) {
    throw new Error('MUSE_MODEL_TEMPERATURE precisa ser um número, ex.: 0.7');
  }

  return {
    token: get('MUSE_TOKEN')!,
    baseUrl: get('OPENDISCORD_URL') ?? 'http://localhost:3001',
    modelApiUrl,
    modelApiKey: get('MUSE_MODEL_API_KEY')!,
    model: get('MUSE_MODEL')!,
    contextMessages: Math.floor(numberEnv(env, 'MUSE_CONTEXT_MESSAGES', 20, 0, 50)),
    cooldownMs: numberEnv(env, 'MUSE_COOLDOWN_SECONDS', 10, 0, 600) * 1000,
    maxReplyChars: Math.floor(numberEnv(env, 'MUSE_MAX_REPLY_CHARS', 1800, 200, 2000)),
    extraSystemPrompt: get('MUSE_SYSTEM_PROMPT'),
    allowedChannels: allowed && allowed.length > 0 ? new Set(allowed) : null,
    modelTimeoutMs: numberEnv(env, 'MUSE_MODEL_TIMEOUT_SECONDS', 60, 5, 180) * 1000,
    temperature,
    maxTokens: Math.floor(numberEnv(env, 'MUSE_MODEL_MAX_TOKENS', 1000, 1, 8000)),
  };
}
