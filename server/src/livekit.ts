/**
 * LiveKit (SFU): voz, câmera e transmissão de tela da chamada passam por ele.
 *
 * O servidor do Concord continua cuidando de quem está em qual canal (presença, mute, quem assiste
 * qual live); o LiveKit só transporta a mídia. Cada aba conectada entra na sala do LiveKit com:
 * - sala = id do canal de voz;
 * - identity = socket.id (é a chave de cada participante em todo o app);
 * - permissões do cargo: sem "falar", não publica microfone; sem "vídeo", nem câmera nem tela.
 *
 * O moderador que silencia alguém tira a permissão no LiveKit também: o servidor impõe o mute,
 * em vez de só confiar no app de quem foi silenciado.
 */
import { AccessToken, RoomServiceClient, TrackSource } from 'livekit-server-sdk';
import { LIVEKIT } from './config.js';

const rooms = LIVEKIT ? new RoomServiceClient(LIVEKIT.apiUrl, LIVEKIT.apiKey, LIVEKIT.apiSecret) : null;

export interface VoiceGrants {
  canSpeak: boolean;
  canVideo: boolean;
  serverMuted: boolean;
}

function sources(g: VoiceGrants): TrackSource[] {
  const out: TrackSource[] = [];
  if (g.canSpeak && !g.serverMuted) out.push(TrackSource.MICROPHONE);
  if (g.canVideo) out.push(TrackSource.CAMERA, TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO);
  return out;
}

export const livekitEnabled = () => !!LIVEKIT;

/** Entrada na sala do canal; vale 6 h (o app pede outra ao entrar de novo). */
export async function voiceToken(socketId: string, userId: string, channelId: string, g: VoiceGrants) {
  if (!LIVEKIT) return null;
  const at = new AccessToken(LIVEKIT.apiKey, LIVEKIT.apiSecret, {
    identity: socketId,
    metadata: JSON.stringify({ userId }),
    ttl: 6 * 60 * 60,
  });
  const allowed = sources(g);
  at.addGrant({
    roomJoin: true,
    room: channelId,
    canSubscribe: true,
    canPublish: allowed.length > 0,
    canPublishSources: allowed,
    canPublishData: false,
    canUpdateOwnMetadata: false,
  });
  return { url: LIVEKIT.url, token: await at.toJwt() };
}

/**
 * Celular como câmera: um segundo aparelho da mesma conta entra na sala só para publicar a câmera.
 * identity = `<socket do PC>~cam`, para os apps juntarem essa câmera à pessoa que está na chamada.
 * Não assina nada (não ouve a chamada nem gasta a internet do celular com os outros).
 */
export async function companionToken(ownerSocketId: string, userId: string, channelId: string) {
  if (!LIVEKIT) return null;
  const at = new AccessToken(LIVEKIT.apiKey, LIVEKIT.apiSecret, {
    identity: companionIdentity(ownerSocketId),
    metadata: JSON.stringify({ userId, companionOf: ownerSocketId }),
    ttl: 6 * 60 * 60,
  });
  at.addGrant({
    roomJoin: true,
    room: channelId,
    canSubscribe: false,
    canPublish: true,
    canPublishSources: [TrackSource.CAMERA],
    canPublishData: false,
    canUpdateOwnMetadata: false,
  });
  return { url: LIVEKIT.url, token: await at.toJwt() };
}

export const companionIdentity = (ownerSocketId: string) => `${ownerSocketId}~cam`;

/** Atualiza o que a pessoa pode publicar (ex.: um moderador silenciou ou liberou). */
export async function updateVoiceGrants(channelId: string, socketId: string, g: VoiceGrants) {
  if (!rooms) return;
  const allowed = sources(g);
  try {
    await rooms.updateParticipant(channelId, socketId, {
      permission: {
        canSubscribe: true,
        canPublish: allowed.length > 0,
        canPublishSources: allowed,
        canPublishData: false,
        canUpdateMetadata: false,
      },
    });
  } catch (err) {
    // Ainda não conectou à sala (ou já saiu): o próximo token já sai com a permissão certa.
    if (!isNotFound(err)) console.warn('[livekit] updateParticipant', err);
  }
}

/** Tira a pessoa da sala (saiu do canal, foi expulsa, trocou de canal, desconectou). */
export async function removeFromVoice(channelId: string, socketId: string) {
  if (!rooms) return;
  try {
    await rooms.removeParticipant(channelId, socketId);
  } catch (err) {
    if (!isNotFound(err)) console.warn('[livekit] removeParticipant', err);
  }
}

/** A pessoa (ou a sala) já não está no LiveKit: o status e o código vêm à parte da mensagem. */
const isNotFound = (err: unknown) => {
  const e = err as { status?: number; code?: string; message?: string } | null;
  return e?.status === 404 || e?.code === 'not_found' || /not.?found|404|does not exist/i.test(String(e?.message ?? err));
};
