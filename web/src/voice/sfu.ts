/**
 * Transporte da chamada via SFU (LiveKit).
 *
 * Na malha P2P cada pessoa envia uma cópia de cada faixa para cada outra pessoa.
 * Aqui cada pessoa envia uma vez para o servidor LiveKit, que repassa para os
 * outros. O resto do motor (microfone, portão de voz, apertar para falar,
 * medidores, interface) não muda: este módulo só troca "como as faixas viajam".
 *
 * A identidade de cada pessoa na sala do LiveKit é o socket.id dela, então tudo
 * que a interface já indexa por socketId continua valendo.
 */
import {
  ConnectionState,
  DisconnectReason,
  type LocalTrackPublication,
  type RemoteParticipant,
  type RemoteTrack,
  type RemoteTrackPublication,
  Room,
  RoomEvent,
  Track,
  type TrackPublishOptions,
} from 'livekit-client';

export type Slot = 'mic' | 'cam' | 'screenVideo' | 'screenAudio';

const SOURCE: Record<Slot, Track.Source> = {
  mic: Track.Source.Microphone,
  cam: Track.Source.Camera,
  screenVideo: Track.Source.ScreenShare,
  screenAudio: Track.Source.ScreenShareAudio,
};

const isScreenSource = (s: Track.Source) => s === Track.Source.ScreenShare || s === Track.Source.ScreenShareAudio;

export interface SfuRemote {
  /** microfone + câmera */
  user: MediaStream;
  /** transmissão de tela (vídeo + áudio do sistema) */
  screen: MediaStream;
}

export interface SfuHooks {
  /** Faixas de alguém mudaram (os objetos MediaStream continuam os mesmos). */
  onRemote(socketId: string, remote: SfuRemote): void;
  /** Chegou o microfone de alguém (para o indicador de quem está falando). */
  onRemoteMic(socketId: string, track: MediaStreamTrack): void;
  /** Alguém saiu da sala. */
  onRemoteGone(socketId: string): void;
  /** Estado da conexão com o servidor de mídia, aplicado a cada pessoa da sala. */
  onConnState(states: Record<string, RTCPeerConnectionState>): void;
  /**
   * Queda definitiva da sala (não é uma reconexão em andamento). `removed`: o servidor
   * tirou a sessão da sala (saída, expulsão): o aviso de verdade vem pelo socket.
   */
  onLost(removed: boolean): void;
  /** Estou assistindo a transmissão dessa pessoa? */
  watching(socketId: string): boolean;
  /** Telemetria: etapas e erros da conexão com o servidor de mídia. */
  log(stage: string, detail?: Record<string, unknown>): void;
}

export class SfuTransport {
  readonly room: Room;
  private pubs = new Map<Slot, LocalTrackPublication>();
  /** Fila: publicar/despublicar a mesma faixa em paralelo confunde o SDK. */
  private queue: Promise<void> = Promise.resolve();
  private remotes = new Map<string, SfuRemote>();
  private closed = false;

  constructor(private hooks: SfuHooks) {
    this.room = new Room({
      // A interface usa as faixas cruas (MediaStream), não os elementos do SDK: com
      // adaptiveStream o SDK acharia que ninguém vê o vídeo e pausaria tudo.
      adaptiveStream: false,
      // Quem transmite para de codificar camadas que ninguém está recebendo.
      dynacast: true,
      // O áudio é tocado pela própria interface (volume por pessoa, saída escolhida).
      webAudioMix: false,
      // Assinatura manual: a live só chega para quem escolheu assistir.
      // (opção de connect, ver connect())
    });
    const r = this.room;
    r.on(RoomEvent.ParticipantConnected, (p) => {
      this.subscribeAll(p);
      this.emitConn();
    });
    r.on(RoomEvent.ParticipantDisconnected, (p) => {
      this.remotes.delete(p.identity);
      this.hooks.onRemoteGone(p.identity);
      this.emitConn();
    });
    r.on(RoomEvent.TrackPublished, (pub, p) => this.syncSubscription(pub, p));
    r.on(RoomEvent.TrackSubscribed, (track, pub, p) => this.attach(track, pub, p));
    r.on(RoomEvent.TrackUnsubscribed, (track, _pub, p) => this.detach(track, p));
    r.on(RoomEvent.ConnectionStateChanged, (st) => {
      this.hooks.log('estado', { state: st });
      this.emitConn();
    });
    r.on(RoomEvent.SignalConnected, () => this.hooks.log('sinal-conectado'));
    r.on(RoomEvent.Reconnecting, () => this.hooks.log('reconectando'));
    r.on(RoomEvent.SignalReconnecting, () => this.hooks.log('sinal-reconectando'));
    r.on(RoomEvent.Reconnected, () => this.hooks.log('reconectado'));
    r.on(RoomEvent.MediaDevicesError, (e) => this.hooks.log('dispositivo-erro', { error: e.message, name: e.name }));
    r.on(RoomEvent.LocalTrackPublished, (pub) => this.hooks.log('publicado', { source: pub.source }));
    r.on(RoomEvent.TrackSubscriptionFailed, (sid, p, reason) =>
      this.hooks.log('assinatura-falhou', { sid, from: p?.identity, reason }),
    );
    r.on(RoomEvent.Disconnected, (reason) => {
      this.hooks.log('desconectado', { reason, reasonName: reason !== undefined ? DisconnectReason[reason] : undefined });
      if (!this.closed) this.hooks.onLost(reason === DisconnectReason.PARTICIPANT_REMOVED);
    });
  }

  async connect(url: string, token: string) {
    await this.room.connect(url, token, { autoSubscribe: false });
    for (const p of this.room.remoteParticipants.values()) this.subscribeAll(p);
    this.emitConn();
  }

  disconnect() {
    this.closed = true;
    this.pubs.clear();
    this.remotes.clear();
    void this.room.disconnect();
  }

  // --- Envio --------------------------------------------------------------------

  /** Publica, troca ou retira a faixa de um slot. */
  setSlot(slot: Slot, track: MediaStreamTrack | null, options: TrackPublishOptions) {
    this.queue = this.queue.then(async () => {
      if (this.closed) return;
      const pub = this.pubs.get(slot);
      if (pub?.track && track && pub.track.mediaStreamTrack === track) return;
      try {
        if (pub?.track) {
          this.pubs.delete(slot);
          await this.room.localParticipant.unpublishTrack(pub.track, false);
        }
        if (track && !this.closed) {
          const next = await this.room.localParticipant.publishTrack(track, { ...options, source: SOURCE[slot] });
          if (this.closed) return;
          this.pubs.set(slot, next);
        }
      } catch (err) {
        console.warn('[voz/sfu] publicar', slot, err);
          this.hooks.log('publicar-falhou', { slot, error: (err as Error)?.message ?? String(err) });
      }
    });
    return this.queue;
  }

  /** Envio já publicado de um slot (para ajustar bitrate/FPS sem republicar). */
  sender(slot: Slot): RTCRtpSender | undefined {
    return this.pubs.get(slot)?.track?.sender;
  }

  // --- Recebimento --------------------------------------------------------------

  private remoteOf(socketId: string): SfuRemote {
    let r = this.remotes.get(socketId);
    if (!r) {
      r = { user: new MediaStream(), screen: new MediaStream() };
      this.remotes.set(socketId, r);
    }
    return r;
  }

  private subscribeAll(p: RemoteParticipant) {
    for (const pub of p.trackPublications.values()) this.syncSubscription(pub, p);
  }

  private syncSubscription(pub: RemoteTrackPublication, p: RemoteParticipant) {
    const want = isScreenSource(pub.source) ? this.hooks.watching(p.identity) : true;
    if (pub.isDesired !== want) pub.setSubscribed(want);
  }

  /** Começa/para de receber a live de alguém (vídeo e áudio da tela). */
  syncWatch(socketId: string) {
    const p = this.room.remoteParticipants.get(socketId);
    if (p) this.subscribeAll(p);
  }

  private attach(track: RemoteTrack, pub: RemoteTrackPublication, p: RemoteParticipant) {
    const remote = this.remoteOf(p.identity);
    const stream = isScreenSource(pub.source) ? remote.screen : remote.user;
    const mst = track.mediaStreamTrack;
    if (!stream.getTracks().includes(mst)) stream.addTrack(mst);
    if (pub.source === Track.Source.Microphone) this.hooks.onRemoteMic(p.identity, mst);
    this.hooks.onRemote(p.identity, remote);
  }

  private detach(track: RemoteTrack, p: RemoteParticipant) {
    const remote = this.remotes.get(p.identity);
    if (!remote) return;
    remote.user.removeTrack(track.mediaStreamTrack);
    remote.screen.removeTrack(track.mediaStreamTrack);
    this.hooks.onRemote(p.identity, remote);
  }

  private emitConn() {
    const st = this.room.state;
    const value: RTCPeerConnectionState =
      st === ConnectionState.Connected ? 'connected' : st === ConnectionState.Disconnected ? 'disconnected' : 'connecting';
    const states: Record<string, RTCPeerConnectionState> = {};
    for (const id of this.room.remoteParticipants.keys()) states[id] = value;
    this.hooks.onConnState(states);
  }

  /** A pessoa já está na sala de mídia? (o socket pode avisar antes) */
  has(socketId: string) {
    return this.room.remoteParticipants.has(socketId);
  }

  // --- Estatísticas ---------------------------------------------------------------

  /** Relatório do áudio que chega dessa pessoa (inclui o ping até o servidor de mídia). */
  async micStats(socketId: string): Promise<RTCStatsReport | undefined> {
    const pub = this.room.remoteParticipants.get(socketId)?.getTrackPublication(Track.Source.Microphone);
    return pub?.track?.getRTCStatsReport();
  }

  /** Relatório da faixa de vídeo remota que tem esta MediaStreamTrack. */
  async videoStats(socketId: string, track: MediaStreamTrack): Promise<RTCStatsReport | undefined> {
    const p = this.room.remoteParticipants.get(socketId);
    if (!p) return undefined;
    for (const pub of p.trackPublications.values()) {
      if (pub.track?.mediaStreamTrack === track) return pub.track.getRTCStatsReport();
    }
    return undefined;
  }

  /** Trata a sala como perdida (usado quando a remoção não foi confirmada pelo socket). */
  forceLost() {
    if (!this.closed) this.hooks.onLost(false);
  }

  remoteIds() {
    return [...this.room.remoteParticipants.keys()];
  }
}
