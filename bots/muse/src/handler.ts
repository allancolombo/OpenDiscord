/**
 * O comportamento do Muse no canal: só responde quando mencionado, uma conversa por vez
 * em cada canal (fila), com cooldown por pessoa e "digitando" enquanto o modelo pensa.
 */
import type { MuseConfig } from './config.js';
import { askModel, ModelError } from './model.js';
import { buildPrompt, Cooldown, readableMentions, shouldRespond, splitReply, stripBotMention } from './prompt.js';
import type { Message, User } from './sdk/types.js';

/** O pedaço do SDK que o handler usa (facilita testar sem servidor). */
export interface BotClient {
  me: User;
  fetchMessages(channelId: string, limit?: number): Promise<Message[]>;
  reply(message: Message, content: string, mention?: boolean): Promise<Message>;
  send(channelId: string, content: string): Promise<Message>;
  typing(channelId: string): void;
  member(serverId: string, userId: string): { displayName: string } | undefined;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Pausa entre as partes de uma resposta longa (o app limita bots a 8 mensagens/5 s/canal). */
const PART_DELAY_MS = 700;

export class MuseHandler {
  private readonly cooldown: Cooldown;
  /** canal -> fim da fila, para não atropelar respostas no mesmo canal */
  private readonly queues = new Map<string, Promise<void>>();
  /** mensagens já tratadas, para uma reentrega do socket não gerar resposta dupla */
  private readonly seen = new Set<number>();

  constructor(
    private readonly client: BotClient,
    private readonly config: MuseConfig,
    private readonly ask: typeof askModel = askModel,
    private readonly log: Pick<Console, 'log' | 'error'> = console,
  ) {
    this.cooldown = new Cooldown(config.cooldownMs);
  }

  /** Ponto de entrada do evento `message` do SDK. Nunca lança. */
  handle(message: Message): void {
    if (!shouldRespond(message, this.client.me.id, this.config.allowedChannels)) return;
    if (this.seen.has(message.id)) return;
    this.seen.add(message.id);
    if (this.seen.size > 500) {
      // Mantém só as mais recentes; ids antigos não voltam pelo socket.
      for (const id of this.seen) {
        this.seen.delete(id);
        if (this.seen.size <= 250) break;
      }
    }
    if (!this.cooldown.tryAcquire(`${message.channelId}:${message.author.id}`)) return;

    const previous = this.queues.get(message.channelId) ?? Promise.resolve();
    const next = previous
      .then(() => this.respond(message))
      .catch((err: Error) => this.log.error(`[muse] erro ao responder: ${err.message}`));
    this.queues.set(message.channelId, next);
    void next.finally(() => {
      if (this.queues.get(message.channelId) === next) this.queues.delete(message.channelId);
    });
  }

  private async respond(message: Message): Promise<void> {
    const botId = this.client.me.id;
    const question = readableMentions(stripBotMention(message.content, botId), (userId) =>
      this.nameOf(message.serverId, userId),
    ).trim();

    if (!question) {
      await this.client.reply(message, `Oi, <@${message.author.id}>! Me chamou? Manda a pergunta que eu respondo. 🙂`);
      return;
    }

    const stopTyping = this.startTyping(message.channelId);
    let answer: string;
    try {
      const context =
        this.config.contextMessages > 0
          ? await this.client.fetchMessages(message.channelId, this.config.contextMessages + 1).catch(() => [] as Message[])
          : [];
      const prompt = buildPrompt({
        trigger: message,
        question,
        context,
        botId,
        extraSystemPrompt: this.config.extraSystemPrompt,
        nameOf: (userId) => this.nameOf(message.serverId, userId),
      });
      answer = await this.ask(prompt, {
        apiUrl: this.config.modelApiUrl,
        apiKey: this.config.modelApiKey,
        model: this.config.model,
        timeoutMs: this.config.modelTimeoutMs,
        temperature: this.config.temperature,
        maxTokens: this.config.maxTokens,
      });
    } catch (err) {
      // Log sem conteúdo das mensagens e sem segredos: só o motivo resumido.
      const reason = err instanceof ModelError ? err.message : 'erro inesperado';
      this.log.error(`[muse] não consegui gerar a resposta: ${reason}`);
      stopTyping();
      await this.client
        .reply(message, 'Ops, não consegui pensar numa resposta agora. Tenta de novo daqui a pouco. 🙏')
        .catch(() => {});
      return;
    }
    stopTyping();

    const parts = splitReply(answer, this.config.maxReplyChars);
    for (const [index, part] of parts.entries()) {
      if (index > 0) await sleep(PART_DELAY_MS);
      // A primeira parte cita quem chamou; as seguintes seguem no canal.
      if (index === 0) await this.client.reply(message, part);
      else await this.client.send(message.channelId, part);
    }
  }

  private nameOf(serverId: string | null, userId: string): string | undefined {
    if (userId === this.client.me.id) return this.client.me.displayName || this.client.me.username;
    return serverId ? this.client.member(serverId, userId)?.displayName : undefined;
  }

  /** Emite "digitando" já e repete a cada 3 s (o app mostra por uns 4 s) até parar. */
  private startTyping(channelId: string): () => void {
    this.client.typing(channelId);
    const timer = setInterval(() => this.client.typing(channelId), 3000);
    timer.unref?.();
    return () => clearInterval(timer);
  }
}
