/**
 * O Groove numa chamada: uma conexão própria com o servidor (a chamada é guardada por conexão),
 * `voice:join` com a resposta trazendo o token do LiveKit, e uma faixa de áudio publicada como
 * "microfone": para quem está na chamada o Groove é uma pessoa falando (com volume próprio, igual
 * aos outros). Entra ensurdecido, porque não ouve ninguém (não assina nenhuma faixa).
 *
 * Se a conexão com o servidor cai e volta (servidor reiniciou), entra de novo sozinho. Se um
 * moderador tira o bot da chamada, avisa com `closed` e o motivo.
 */
import { EventEmitter } from 'node:events';
import {
  AudioSource,
  LocalAudioTrack,
  Room,
  RoomEvent,
  TrackPublishOptions,
  TrackSource,
} from '@livekit/rtc-node';
import type { Socket } from 'socket.io-client';
import type { Client } from './sdk/client.js';

export const SAMPLE_RATE = 48_000;
export const CHANNELS = 2;
/** 10 ms por quadro */
export const FRAME_SAMPLES = SAMPLE_RATE / 100;
/** Quanto áudio fica na fila do LiveKit: pouco, para pausar e mudar o volume sem demora. */
const QUEUE_MS = 400;
const JOIN_TIMEOUT_MS = 15_000;

interface JoinReply {
  ok?: boolean;
  error?: string;
  livekit?: { url: string; token: string } | null;
  canSpeak?: boolean;
}

export class VoiceError extends Error {}

export class VoiceConnection extends EventEmitter<{ closed: [reason: string | null]; joined: [channelId: string] }> {
  readonly source = new AudioSource(SAMPLE_RATE, CHANNELS, QUEUE_MS);
  readonly serverId: string;
  channelId: string;
  private readonly client: Client;
  private socket?: Socket;
  private room?: Room;
  private closed = false;
  private joining?: Promise<void>;

  constructor(client: Client, serverId: string, channelId: string) {
    super();
    this.client = client;
    this.serverId = serverId;
    this.channelId = channelId;
  }

  /** Conecta e entra no canal. Erro com a mensagem do servidor quando não dá. */
  async connect(): Promise<void> {
    const socket = this.client.openSocket();
    this.socket = socket;
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new VoiceError('O servidor não respondeu.')), JOIN_TIMEOUT_MS);
        socket.once('connect', () => {
          clearTimeout(timer);
          resolve();
        });
        socket.once('connect_error', (err) => {
          clearTimeout(timer);
          reject(new VoiceError(`Não consegui conectar ao servidor (${err.message}).`));
        });
      });
      await this.join();
    } catch (err) {
      await this.close(null, false);
      throw err;
    }
    // Reconexão (o servidor reiniciou): a chamada antiga acabou lá; entra de novo.
    socket.io.on('reconnect', () => {
      if (this.closed) return;
      this.join().catch((err: Error) => void this.close(`Caí da chamada e não consegui voltar: ${err.message}`));
    });
    socket.on('voice:kicked', ({ reason }: { reason?: string }) => void this.close(reason ?? 'Fui tirado da chamada.'));
    socket.on('session:revoked', () => void this.close('O token do bot mudou.'));
  }

  /** Muda de canal (mesmo servidor). */
  async move(channelId: string): Promise<void> {
    const old = this.channelId;
    this.channelId = channelId;
    try {
      await this.join();
    } catch (err) {
      this.channelId = old;
      throw err;
    }
  }

  get connected(): boolean {
    return !this.closed && !!this.room?.isConnected;
  }

  private join(): Promise<void> {
    // Duas entradas ao mesmo tempo (reconexão + mover) fariam duas salas: espera a outra acabar.
    const run = (this.joining ?? Promise.resolve()).catch(() => {}).then(() => this.joinOnce());
    this.joining = run;
    return run;
  }

  private async joinOnce(): Promise<void> {
    const socket = this.socket;
    if (!socket || this.closed) throw new VoiceError('A conexão já foi fechada.');
    // Solta a sala atual antes de pedir a nova: o servidor tira o bot dela, e a queda não pode
    // parecer uma queda de verdade (que faria entrar de novo).
    const previous = this.room;
    this.room = undefined;
    const res = (await socket
      .timeout(JOIN_TIMEOUT_MS)
      .emitWithAck('voice:join', { channelId: this.channelId, muted: false, deafened: true })
      .catch(() => ({ error: 'O servidor não respondeu.' }))) as JoinReply;
    await previous?.disconnect().catch(() => {});
    if (!res?.ok) throw new VoiceError(res?.error ?? 'Não consegui entrar na chamada.');
    if (!res.livekit) throw new VoiceError('Este servidor está com a voz no modo antigo (sem LiveKit): bots não entram assim.');
    if (res.canSpeak === false) {
      socket.emit('voice:leave');
      throw new VoiceError('Não tenho permissão de falar nesse canal.');
    }

    const room = new Room();
    await room.connect(res.livekit.url, res.livekit.token, { autoSubscribe: false, dynacast: false });
    if (this.closed) {
      await room.disconnect().catch(() => {});
      return;
    }
    const track = LocalAudioTrack.createAudioTrack('groove', this.source);
    const options = new TrackPublishOptions({ source: TrackSource.SOURCE_MICROPHONE, dtx: false, red: true });
    await room.localParticipant!.publishTrack(track, options);
    room.on(RoomEvent.Disconnected, () => {
      // Caiu só o LiveKit (a conexão com o servidor continua): entra de novo.
      if (this.closed || this.room !== room) return;
      this.join().catch((err: Error) => void this.close(`Caí da chamada e não consegui voltar: ${err.message}`));
    });
    this.room = room;
    this.emit('joined', this.channelId);
  }

  /** Sai da chamada e fecha tudo. `notify`: avisa quem usa (evento `closed`). */
  async close(reason: string | null = null, notify = true): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    const room = this.room;
    this.room = undefined;
    this.socket?.emit('voice:leave');
    await room?.disconnect().catch(() => {});
    // Dá tempo do "voice:leave" sair antes de fechar a conexão.
    setTimeout(() => this.socket?.disconnect(), 200);
    this.source.clearQueue();
    await this.source.close().catch(() => {});
    if (notify) this.emit('closed', reason);
  }
}
