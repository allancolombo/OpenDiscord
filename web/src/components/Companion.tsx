/**
 * Celular como câmera: o convite no canal de voz (quando a conta já está nessa chamada em outro
 * aparelho) e a tela da câmera enquanto este aparelho manda a imagem.
 */
import { LoaderCircle, PhoneOff, Smartphone, SwitchCamera } from 'lucide-react';
import { useApp } from '../state';
import type { VoiceParticipant } from '../types';
import { flipCompanion, startCompanion, stopCompanion, useCompanion } from '../voice/companion';
import { useVoice } from '../voice/store';
import { VideoView } from './Media';

/** No canal de voz em que a minha conta está por outro aparelho: oferecer este como câmera. */
export function CompanionOffer({ participants }: { participants: VoiceParticipant[] }) {
  const meId = useApp((s) => s.me?.id);
  const inCallHere = useVoice((s) => s.status !== 'idle');
  const starting = useCompanion((s) => s.starting);
  const active = useCompanion((s) => s.active);
  const mine = participants.find((p) => p.userId === meId);
  if (!mine || inCallHere || active) return null;
  return (
    <div className="companion-offer">
      <Smartphone size={20} />
      <span>Você está nesta chamada em outro aparelho.</span>
      <button type="button" className="btn primary sm" onClick={() => void startCompanion()} disabled={starting}>
        {starting ? <LoaderCircle size={15} className="spin" /> : <Smartphone size={15} />} Usar este aparelho como câmera
      </button>
    </div>
  );
}

/** Enquanto este aparelho é a câmera: a imagem que está indo, trocar de câmera e encerrar. */
export function CompanionScreen() {
  const active = useCompanion((s) => s.active);
  const preview = useCompanion((s) => s.preview);
  const facing = useCompanion((s) => s.facing);
  if (!active || !preview) return null;
  return (
    <div className="companion-screen" role="dialog" aria-label="Este aparelho é a sua câmera">
      <div className="companion-video">
        <VideoView stream={preview} mirror={facing === 'user'} fit="cover" />
        <span className="companion-live">📷 Sua câmera na chamada</span>
      </div>
      <div className="companion-actions">
        <button type="button" className="call-btn" onClick={() => void flipCompanion()} title="Trocar de câmera" aria-label="Trocar de câmera">
          <SwitchCamera size={22} />
        </button>
        <button type="button" className="call-btn danger hangup" onClick={() => void stopCompanion()} title="Encerrar a câmera" aria-label="Encerrar a câmera">
          <PhoneOff size={22} />
        </button>
      </div>
      <p className="dim small">Deixe o Concord aberto na frente: com a tela apagada, o celular para a câmera.</p>
    </div>
  );
}
