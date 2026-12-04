/**
 * Dados do Lorito num arquivo JSON: sementes (economia, valem em todos os servidores),
 * XP por servidor e as configurações de cada servidor. Grava com atraso curto e de forma
 * atômica (arquivo temporário + rename), para não corromper se o processo cair no meio.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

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

export class Store {
  private data: Data;
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly file: string) {
    let raw: string;
    try {
      raw = readFileSync(file, 'utf8');
    } catch {
      this.data = empty(); // primeira vez: ainda não há arquivo
      return;
    }
    try {
      this.data = { ...empty(), ...(JSON.parse(raw) as Partial<Data>) };
    } catch {
      // Arquivo estragado: guarda uma cópia em vez de sobrescrever por cima.
      const backup = `${file}.estragado-${Date.now()}`;
      console.error(`[lorito] ${file} não é um JSON válido; guardei uma cópia em ${backup} e comecei do zero.`);
      try {
        renameSync(file, backup);
      } catch {}
      this.data = empty();
    }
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
      this.flush();
    }, 1000);
  }

  /** Grava agora. Se falhar (disco cheio, pasta sem permissão), avisa e tenta de novo no próximo save. */
  flush() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.data));
      renameSync(tmp, this.file);
    } catch (err) {
      console.error(`[lorito] não consegui gravar ${this.file}: ${(err as Error).message}`);
    }
  }
}
