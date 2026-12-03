/**
 * Integração com o LiveKit (SFU da voz): tokens de acesso às salas e a chamada
 * da API para tirar alguém da sala. Os tokens são JWT assinados com a chave da
 * API do LiveKit, no formato que ele espera (claim "video").
 *
 * Cada canal de voz é uma sala (nome = id do canal) e cada sessão é um
 * participante (identidade = socket.id), como na malha P2P.
 */
import jwt from 'jsonwebtoken';
import { LIVEKIT_API_KEY, LIVEKIT_API_SECRET, LIVEKIT_API_URL, LIVEKIT_URL, VOICE_BACKEND } from './config.js';

export const livekitEnabled = () => VOICE_BACKEND === 'livekit';

/** Endereço e token para uma sessão entrar na sala do canal. */
export function livekitJoin(channelId: string, socketId: string, userId: string): { url: string; token: string } | null {
  if (!livekitEnabled() || !LIVEKIT_URL) return null;
  const token = jwt.sign(
    {
      video: { room: channelId, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: false },
      metadata: JSON.stringify({ userId }),
    },
    LIVEKIT_API_SECRET!,
    { issuer: LIVEKIT_API_KEY!, subject: socketId, expiresIn: '12h', notBefore: 0, jwtid: socketId },
  );
  return { url: LIVEKIT_URL, token };
}

/**
 * Tira a sessão da sala de mídia (saiu, foi expulsa, caiu do socket). O app também
 * sai sozinho; isto garante que ninguém continue recebendo áudio depois de expulso.
 */
export async function livekitRemove(channelId: string, socketId: string) {
  if (!livekitEnabled() || !LIVEKIT_API_URL) return;
  const token = jwt.sign({ video: { room: channelId, roomAdmin: true } }, LIVEKIT_API_SECRET!, {
    issuer: LIVEKIT_API_KEY!,
    expiresIn: '1m',
  });
  try {
    const res = await fetch(`${LIVEKIT_API_URL.replace(/\/$/, '')}/twirp/livekit.RoomService/RemoveParticipant`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ room: channelId, identity: socketId }),
      signal: AbortSignal.timeout(5000),
    });
    // 404: a pessoa já tinha saído da sala, que é o caso comum.
    if (!res.ok && res.status !== 404) console.warn('[livekit] RemoveParticipant', res.status, await res.text().catch(() => ''));
  } catch (err) {
    console.warn('[livekit] RemoveParticipant', (err as Error).message);
  }
}
