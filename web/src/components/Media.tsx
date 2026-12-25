import { useEffect, useRef } from 'react';
import { findParticipant } from '../state';
import { applySink } from '../voice/devices';
import { useStreamAudio, useUserAudio, userAudioOf } from '../voice/userAudio';
import { officeGainOf, useOfficeHearing } from '../office/hearing';
import { tableGainOf, useTableHearing } from '../table/hearing';
import { useVoice } from '../voice/store';
import { cls } from '../util';

export function VideoView({
  stream,
  mirror,
  fit = 'cover',
}: {
  stream: MediaStream;
  mirror?: boolean;
  fit?: 'cover' | 'contain';
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.srcObject !== stream) el.srcObject = stream;
    void el.play().catch(() => {});
  }, [stream]);
  // O vídeo é sempre mudo: o áudio sai pelo VoiceAudioLayer (assim continua tocando fora da tela de voz).
  return <video ref={ref} className={cls('video', mirror && 'mirror', fit === 'contain' && 'contain')} autoPlay playsInline muted />;
}

// Um único AudioContext toca todas as vozes: permite volume acima de 100% (ganho)
// e, onde o navegador deixa, escolher a saída de áudio.
let playbackCtx: AudioContext | null = null;
function getPlaybackCtx(): AudioContext {
  playbackCtx ??= new AudioContext({ latencyHint: 'interactive' });
  if (playbackCtx.state === 'suspended') void playbackCtx.resume();
  return playbackCtx;
}

// Depois de voltar para a chamada ao atualizar a página, o navegador só libera o som
// depois de um clique: retoma o contexto e os elementos de áudio que ficaram parados.
window.addEventListener('od:audio-unlock', () => {
  if (playbackCtx?.state === 'suspended') void playbackCtx.resume();
  document.querySelectorAll('audio').forEach((el) => {
    if (el.paused && el.srcObject) void el.play().catch(() => {});
  });
});

const ctxCanPickSink = () => typeof AudioContext !== 'undefined' && 'setSinkId' in AudioContext.prototype;

function useCtxSink(sinkId: string) {
  useEffect(() => {
    if (!ctxCanPickSink()) return;
    const ctx = getPlaybackCtx() as AudioContext & { setSinkId(id: string): Promise<void>; sinkId?: string };
    if (ctx.sinkId === sinkId) return;
    void ctx.setSinkId(sinkId).catch((err) => console.warn('[voz] saída de áudio', err));
  }, [sinkId]);
}

function AudioSink({
  stream,
  muted,
  volume,
  sinkId,
}: {
  stream: MediaStream;
  muted: boolean;
  volume: number;
  sinkId: string;
}) {
  const ref = useRef<HTMLAudioElement>(null);
  const gain = useRef<GainNode | null>(null);
  // Sem setSinkId no AudioContext, toca pelo <audio> (volume limitado a 100%) para respeitar a saída escolhida.
  const viaElement = !!sinkId && !ctxCanPickSink();

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // O <audio> sempre recebe o stream: o Chrome só entrega áudio WebRTC ao Web Audio se ele estiver tocando.
    el.srcObject = stream;
    void el.play().catch(() => {});
    if (viaElement || !stream.getAudioTracks().length) {
      return () => {
        el.srcObject = null;
      };
    }
    const ctx = getPlaybackCtx();
    const source = ctx.createMediaStreamSource(stream);
    const node = ctx.createGain();
    source.connect(node).connect(ctx.destination);
    gain.current = node;
    return () => {
      source.disconnect();
      node.disconnect();
      gain.current = null;
      el.srcObject = null;
    };
    // stream.getAudioTracks().length muda quando a faixa chega depois
  }, [stream, viaElement, stream.getAudioTracks().length]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (viaElement) {
      el.muted = muted;
      el.volume = Math.min(1, volume);
      applySink(el, sinkId);
    } else {
      el.muted = true;
      if (gain.current) gain.current.gain.value = muted ? 0 : volume;
    }
  });

  return <audio ref={ref} autoPlay />;
}

/**
 * Toca o áudio de todos os participantes remotos, em qualquer tela do app.
 * A voz segue o volume da pessoa; o áudio da transmissão de tela, o volume da live,
 * e só toca enquanto eu estiver assistindo a ela.
 */
export function VoiceAudioLayer() {
  const remotes = useVoice((s) => s.remotes);
  const deafened = useVoice((s) => s.deafened || s.serverDeafened);
  const watching = useVoice((s) => s.watching);
  const sinkId = useVoice((s) => s.outputDevice);
  const userAudio = useUserAudio();
  const streamAudio = useStreamAudio();
  // Voz no escritório: cada voz no volume da distância (quem está longe nem chega).
  const hearing = useOfficeHearing();
  // Na mesa de RPG, a distância entre as fichinhas (quando o mestre liga).
  const tableGains = useTableHearing((s) => s.gains);
  useVoice((s) => s.version);
  useCtxSink(sinkId);
  return (
    <div hidden>
      {Object.entries(remotes).flatMap(([socketId, remote]) => {
        const p = findParticipant(socketId);
        const streams = [remote.user && { stream: remote.user, isScreen: false }, remote.screen && { stream: remote.screen, isScreen: true }].filter(
          (x): x is { stream: MediaStream; isScreen: boolean } => !!x,
        );
        return streams.map(({ stream, isScreen }) => {
          const ua = userAudioOf(isScreen ? streamAudio : userAudio, p?.userId);
          // A rede já deixa de receber a live não assistida; isto garante o silêncio
          // também no instante antes da renegociação.
          const closedLive = isScreen && !watching[socketId];
          return (
            <AudioSink
              key={`${socketId}:${stream.id}`}
              stream={stream}
              muted={deafened || ua.muted || closedLive}
              volume={isScreen ? ua.volume : ua.volume * officeGainOf(hearing, p?.userId) * tableGainOf(tableGains, p?.userId)}
              sinkId={sinkId}
            />
          );
        });
      })}
    </div>
  );
}
