/**
 * Dados do Lorito: sementes (economia, valem em todos os servidores), XP por servidor e as
 * configurações de cada servidor. Ficam num arquivo JSON (padrão) ou no próprio servidor do
 * OpenDiscord (armazenamento do bot, `LORITO_STORAGE=servidor`: é assim que roda o Lorito que vem
 * em todo servidor). Grava com atraso curto: várias mudanças seguidas viram uma gravação só.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Client } from './sdk/client.js';

export interface Wallet {
  seeds: number;
  /** último "diário" resgatado (ms) */
  lastDaily: number;
  /** dias seguidos resgatando */
  streak: number;
}

export interface XpEntry {
  xp: number;
  /** última mensagem que deu XP (ms) */
  last: number;
}

export interface ServerConfig {
  prefix?: string;
  welcomeChannelId?: string | null;
  welcomeMessage?: string;
  /** avisar quando alguém sobe de nível (padrão: sim) */
  levelUps?: boolean;
}

interface Data {
  version: 1;
  wallets: Record<string, Wallet>;
  xp: Record<string, Record<string, XpEntry>>;
  servers: Record<string, ServerConfig>;
}

const empty = (): Data => ({ version: 1, wallets: {}, xp: {}, servers: {} });

/** Onde os dados ficam. */
export interface Storage {
  /** para as mensagens do log */
  readonly where: string;
  /** espera entre a mudança e a gravação (ms) */
  readonly delay: number;
  read(): Promise<Data | null>;
  write(data: Data): Promise<void>;
}

/**
 * Arquivo local, gravado de forma atômica (arquivo temporário + rename) para não corromper se o
 * processo cair no meio. Arquivo estragado: guarda uma cópia em vez de sobrescrever por cima.
 */
export function fileStorage(file: string): Storage {
  return {
    where: file,
    delay: 1000,
    async read() {
      let raw: string;
      try {
        raw = readFileSync(file, 'utf8');
      } catch {
        return null; // primeira vez: ainda não há arquivo
      }
      try {
        return JSON.parse(raw) as Data;
      } catch {
        const backup = `${file}.estragado-${Date.now()}`;
        console.error(`[lorito] ${file} não é um JSON válido; guardei uma cópia em ${backup} e comecei do zero.`);
        try {
          renameSync(file, backup);
        } catch {}
        return null;
      }
    },
    async write(data) {
      mkdirSync(dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      writeFileSync(tmp, JSON.stringify(data));
      renameSync(tmp, file);
    },
  };
}

/** No servidor do OpenDiscord (GET/PUT /api/bots/@me/storage): não precisa de disco nem volume. */
export function serverStorage(client: Client): Storage {
  return {
    where: 'o armazenamento do bot no servidor',
    delay: 3000,
    async read() {
      const res = await client.api<{ data: Data | null }>('GET', '/bots/@me/storage');
      return res.data;
    },
    async write(data) {
      await client.api<void>('PUT', '/bots/@me/storage', { data });
    },
  };
}

export class Store {
  private timer: NodeJS.Timeout | null = null;
  /** gravações em ordem: a próxima só sai depois da anterior */
  private writing: Promise<void> = Promise.resolve();

  private constructor(
    private readonly storage: Storage,
    private data: Data,
  ) {}

  /** Lê os dados guardados (ou começa vazio). */
  static async open(storage: Storage): Promise<Store> {
    const saved = await storage.read();
    return new Store(storage, { ...empty(), ...(saved ?? {}) });
  }

  wallet(userId: string): Wallet {
    return (this.data.wallets[userId] ??= { seeds: 0, lastDaily: 0, streak: 0 });
  }

  wallets(): [string, Wallet][] {
    return Object.entries(this.data.wallets);
  }

  xp(serverId: string, userId: string): XpEntry {
    const server = (this.data.xp[serverId] ??= {});
    return (server[userId] ??= { xp: 0, last: 0 });
  }

  xpOf(serverId: string): [string, XpEntry][] {
    return Object.entries(this.data.xp[serverId] ?? {});
  }

  config(serverId: string): ServerConfig {
    return (this.data.servers[serverId] ??= {});
  }

  /** Marca para gravar daqui a pouco (várias mudanças seguidas viram uma gravação). */
  save() {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, this.storage.delay);
  }

  /** Grava agora. Se falhar (disco cheio, servidor fora do ar), avisa e tenta de novo no próximo save. */
  flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    // Copia agora: o que mudar enquanto grava vai na próxima.
    const snapshot = JSON.parse(JSON.stringify(this.data)) as Data;
    this.writing = this.writing.then(() =>
      this.storage.write(snapshot).catch((err: Error) => {
        console.error(`[lorito] não consegui gravar em ${this.storage.where}: ${err.message}`);
        this.save();
      }),
    );
    return this.writing;
  }
}
