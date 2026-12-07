/**
 * Modo de voz do Concord (o superadmin escolhe em Comunidades › Admin):
 * - "livekit": mídia pelo LiveKit (SFU), o padrão quando ele está configurado;
 * - "p2p": cada um conecta direto com os outros, como nos apps antigos (até 0.1.184).
 *
 * Os dois não se falam: numa chamada em LiveKit quem está no app antigo não ouve ninguém. Por isso
 * a troca vale para todo mundo e tira das chamadas quem já estava nelas (entram de novo no modo novo).
 */
import { q } from './db.js';
import { livekitEnabled } from './livekit.js';

export type VoiceMode = 'livekit' | 'p2p';
const KEY = 'voice_mode';

let mode: VoiceMode = 'livekit';

export async function loadVoiceMode() {
  const row = await q.one<{ value: string }>('SELECT value FROM app_settings WHERE key = $1', KEY);
  mode = row?.value === 'p2p' ? 'p2p' : 'livekit';
}

/** Modo em uso: sem LiveKit configurado, só dá P2P. */
export const voiceMode = (): VoiceMode => (mode === 'livekit' && livekitEnabled() ? 'livekit' : 'p2p');
export const voiceModeChoice = () => mode;

export async function saveVoiceMode(next: VoiceMode) {
  mode = next;
  await q.run('INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2', KEY, next);
}
