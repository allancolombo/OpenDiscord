/**
 * Overlay da mesa para a live (fonte de navegador do OBS): uma página sem login que recebe, por SSE, só o que
 * os jogadores também veem. O link tem um segredo que o mestre troca quando quiser; trocar derruba quem usava
 * o antigo. Quem decide se o link vale é table.ts.
 */
import type { Response } from 'express';
import type { Roll } from './dice.js';
import { viewFor, type Room } from './tableRules.js';

const MAX_STREAMS = 8;
const BEAT_MS = 25_000;

interface Stream {
  res: Response;
  /** último estado mandado, para não repetir */
  last: string;
}
const streams = new Map<string, Set<Stream>>();

/** Alguém está com o overlay desta mesa aberto? */
export const overlayOpen = (serverId: string) => streams.has(serverId);

const send = (res: Response, event: string, json: string) => res.write(`event: ${event}\ndata: ${json}\n\n`);

/** O que aparece na live: o grupo, a vez e os Olhos, conforme o que o mestre ligou. */
export function overlayView(room: Room, media: (id: string | null) => string | null) {
  const { settings } = room;
  const { party, dice, turns } = settings.overlay;
  const scene = room.scenes.find((x) => x.id === room.active)!;
  // Os olhos de um jogador qualquer: nada de escondido, coberto pela névoa ou com a vida do inimigo.
  const seen = viewFor(scene, { userId: '', gm: false }, media);
  const shown = seen.tokens.map(({ id, name, art, color, imageUrl, ownerId, hp, maxHp, health, layers, burdens }) => ({
    id, name, art, color, imageUrl, player: ownerId !== null, hp, maxHp, health, layers, burdens,
  }));
  return {
    system: settings.system,
    eyes: settings.system === 'sombras' ? settings.eyes : null,
    dice,
    party: party ? shown.filter((t) => t.player) : [],
    turn: turns && seen.turn ? { round: seen.turn.round, token: shown.find((t) => t.id === seen.turn!.tokenId) ?? null } : null,
    sides: turns && seen.sides ? { round: seen.sides.round, side: seen.sides.side } : null,
  };
}

export function addOverlay(serverId: string, res: Response, view: unknown): boolean {
  let set = streams.get(serverId);
  if (set && set.size >= MAX_STREAMS) return false;
  if (!set) streams.set(serverId, (set = new Set()));
  const mine: Stream = { res, last: JSON.stringify(view) };
  set.add(mine);
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  send(res, 'state', mine.last);
  // Sem nada passando, o proxy no meio do caminho fecha a conexão.
  const beat = setInterval(() => res.write(': oi\n\n'), BEAT_MS);
  res.on('close', () => {
    clearInterval(beat);
    set.delete(mine);
    if (!set.size && streams.get(serverId) === set) streams.delete(serverId);
  });
  return true;
}

export function pushOverlay(serverId: string, view: unknown) {
  const json = JSON.stringify(view);
  for (const s of streams.get(serverId) ?? []) {
    if (s.last === json) continue;
    s.last = json;
    send(s.res, 'state', json);
  }
}

export function pushOverlayRoll(serverId: string, roll: { id: string; name: string; roll: Roll }) {
  for (const s of streams.get(serverId) ?? []) send(s.res, 'roll', JSON.stringify(roll));
}

/** O link mudou ou a mesa acabou: quem estava com ele aberto para de receber. */
export function closeOverlays(serverId: string) {
  for (const s of streams.get(serverId) ?? []) {
    send(s.res, 'gone', '{}');
    s.res.end();
  }
  streams.delete(serverId);
}

