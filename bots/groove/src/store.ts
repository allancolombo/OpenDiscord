/**
 * Configurações do Groove por servidor (prefixo, volume, autoplay, avisos de "tocando agora").
 * Ficam no próprio servidor do Concord (armazenamento do bot, padrão: não precisa de disco) ou num
 * arquivo JSON (`GROOVE_STORAGE=arquivo`). Grava com atraso curto: várias mudanças viram uma só.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Client } from './sdk/client.js';

export interface ServerSettings {
  prefix?: string;
  /** 0–200 (%) */
  volume?: number;
  autoplay?: boolean;
  /** manda "Tocando agora" a cada música */
  announce?: boolean;
  /** modo app: segundos de transição (fade) entre uma música e a próxima; 0 = troca direta */
  crossfade?: number;
}

interface Data {
  version: 1;
  servers: Record<string, ServerSettings>;
}

export interface Storage {
  readonly where: string;
  read(): Promise<Data | null>;
  write(data: Data): Promise<void>;
}

export function fileStorage(file: string): Storage {
  return {
    where: file,
    async read() {
      try {
        return JSON.parse(readFileSync(file, 'utf8')) as Data;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
        // Arquivo estragado: guarda uma cópia em vez de sobrescrever por cima.
        try {
          renameSync(file, `${file}.estragado-${Date.now()}`);
        } catch {
          /* sem cópia */
        }
        console.error(`[groove] ${file} estava estragado; comecei do zero (cópia guardada ao lado).`);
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

/** No servidor do Concord (GET/PUT /api/bots/@me/storage). */
export function serverStorage(client: Client): Storage {
  return {
    where: 'armazenamento do bot no servidor',
    async read() {
      const res = await client.api<{ data: Data | null }>('GET', '/bots/@me/storage');
      return res.data;
    },
    async write(data) {
      await client.api<void>('PUT', '/bots/@me/storage', { data });
    },
  };
}

export class Settings {
  private readonly storage: Storage;
  private data: Data;
  private timer?: ReturnType<typeof setTimeout>;

  private constructor(storage: Storage, data: Data) {
    this.storage = storage;
    this.data = data;
  }

  static async open(storage: Storage): Promise<Settings> {
    const saved = await storage.read();
    return new Settings(storage, { version: 1, servers: saved?.servers ?? {} });
  }

  get(serverId: string): ServerSettings {
    return this.data.servers[serverId] ?? {};
  }

  set(serverId: string, patch: Partial<ServerSettings>): void {
    this.data.servers[serverId] = { ...this.get(serverId), ...patch };
    this.save();
  }

  forget(serverId: string): void {
    if (!(serverId in this.data.servers)) return;
    delete this.data.servers[serverId];
    this.save();
  }

  /** Grava o que falta (ao desligar). */
  async flush(): Promise<void> {
    if (!this.timer) return;
    clearTimeout(this.timer);
    this.timer = undefined;
    await this.storage.write(this.data).catch((err: Error) => console.error(`[groove] não consegui gravar: ${err.message}`));
  }

  private save() {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.storage.write(this.data).catch((err: Error) => {
        console.error(`[groove] não consegui gravar em ${this.storage.where}: ${err.message}`);
      });
    }, 1500);
  }
}
