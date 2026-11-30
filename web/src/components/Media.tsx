import { useEffect, useRef } from 'react';
import { applySink } from '../voice/devices';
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

function AudioSink({ stream, muted, sinkId }: { stream: MediaStream; muted: boolean; sinkId: string }) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.srcObject = stream;
    void el.play().catch(() => {});
    return () => {
      el.srcObject = null;
    };
  }, [stream]);
  useEffect(() => {
    if (ref.current) ref.current.muted = muted;
  }, [muted]);
  useEffect(() => {
    if (ref.current) applySink(ref.current, sinkId);
  }, [sinkId]);
  return <audio ref={ref} autoPlay />;
}

/** Toca o áudio de todos os participantes remotos, em qualquer tela do app. */
export function VoiceAudioLayer() {
  const remotes = useVoice((s) => s.remotes);
  const deafened = useVoice((s) => s.deafened);
  const sinkId = useVoice((s) => s.outputDevice);
  useVoice((s) => s.version);
  return (
    <div hidden>
      {Object.entries(remotes).flatMap(([socketId, remote]) =>
        remote.streams.map((stream) => <AudioSink key={`${socketId}:${stream.id}`} stream={stream} muted={deafened} sinkId={sinkId} />),
      )}
    </div>
  );
}
