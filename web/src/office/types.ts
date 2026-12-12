/** Mapa do escritório virtual. Mesmo formato de server/src/office.ts (lá está a validação). */
import type { LookWire } from './avatar';

/** open: qualquer pessoa entra; room: sala com chamada própria; private: só entra quem o dono deixar. */
export type ZoneType = 'open' | 'room' | 'private';

export interface OfficeZone {
  id: string;
  name: string;
  type: ZoneType;
  color: string;
  tiles: [number, number][];
  /** private: dono da sala */
  ownerId?: string | null;
  /** private: quem sempre entra: id de uma pessoa ou 'role:<id do cargo>' */
  allowed?: string[];
  /** private: quem não está na lista bate na porta ('knock') ou não entra ('deny') */
  outsiders?: 'knock' | 'deny';
  /** private: com o dono fora, a sala tranca ('lock') ou quem está na lista abre ('list') */
  away?: 'lock' | 'list';
  /** lotação (0 = sem limite) */
  capacity?: number;
}

export interface OfficeItem {
  id: string;
  type: string;
  i: number;
  j: number;
  rot: 0 | 1 | 2 | 3;
  color: string;
}

export interface OfficeMap {
  width: number;
  depth: number;
  floor: 'creme' | 'madeira' | 'cinza' | 'noite';
  wall: string;
  spawn: { i: number; j: number };
  zones: OfficeZone[];
  items: OfficeItem[];
}

/** Onde cada pessoa está e como é o boneco dela, como o servidor manda. */
export interface OfficePerson extends Partial<LookWire> {
  userId: string;
  i: number;
  j: number;
}
