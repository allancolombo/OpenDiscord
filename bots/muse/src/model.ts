/**
 * Cérebro do bot: uma chamada chat completions compatível com OpenAI para o provedor que
 * quem roda o bot escolher (URL, chave e modelo vêm do ambiente; ver o README).
 * Erros nunca carregam a chave nem o corpo da resposta do provedor.
 */
import type { ChatMessage } from './prompt.js';

export interface ModelOptions {
  apiUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
  temperature?: number;
  maxTokens?: number;
  /** só para teste */
  fetchFn?: typeof fetch;
}

export class ModelError extends Error {}

interface ChatCompletionsResponse {
  choices?: Array<{
    message?: {
      content?: string | Array<{ type?: string; text?: string }> | null;
    };
  }>;
}

function extractText(data: ChatCompletionsResponse): string {
  const content = data.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part?.text === 'string' ? part.text : ''))
      .join('')
      .trim();
  }
  return '';
}

export async function askModel(messages: ChatMessage[], opts: ModelOptions): Promise<string> {
  const fetchFn = opts.fetchFn ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs);
  let res: Response;
  try {
    res = await fetchFn(opts.apiUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${opts.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: opts.model,
        messages,
        ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
        ...(opts.maxTokens !== undefined ? { max_tokens: opts.maxTokens } : {}),
      }),
      signal: controller.signal,
    });
  } catch (err) {
    if ((err as Error).name === 'AbortError') {
      throw new ModelError(`o modelo não respondeu em ${Math.round(opts.timeoutMs / 1000)}s`);
    }
    throw new ModelError('não consegui falar com o provedor do modelo');
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    // Só o status no log: o corpo do erro é do provedor e não precisa ir para o canal nem log.
    throw new ModelError(`o provedor do modelo respondeu HTTP ${res.status}`);
  }
  const data = (await res.json().catch(() => null)) as ChatCompletionsResponse | null;
  const text = data ? extractText(data) : '';
  if (!text) throw new ModelError('o modelo devolveu uma resposta vazia');
  return text;
}
