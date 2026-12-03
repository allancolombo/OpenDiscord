/** Converts native WASAPI PCM into a WebRTC track without playing it locally. */
export interface NativeAudio {
  track: MediaStreamTrack;
  stop: () => void;
}

export async function startNativeAudio(url: string, onError: () => void): Promise<NativeAudio> {
  const context = new AudioContext({ sampleRate: 48_000, latencyHint: 'interactive' });
  let socket: WebSocket | null = null;
  let node: AudioWorkletNode | null = null;
  let destination: MediaStreamAudioDestinationNode | null = null;
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    socket?.close();
    node?.disconnect();
    node?.port.close();
    destination?.stream.getTracks().forEach((track) => track.stop());
    void context.close().catch(() => {});
  };
  try {
    await context.audioWorklet.addModule(new URL('./screenAudio.worklet.js', import.meta.url));
    await context.resume();
    destination = context.createMediaStreamDestination();
    node = new AudioWorkletNode(context, 'screen-audio', {
      numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2],
    });
    node.connect(destination);
    socket = new WebSocket(url);
    socket.binaryType = 'arraybuffer';
    socket.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => {
      if (!stopped && data.byteLength && data.byteLength % 8 === 0) {
        node!.port.postMessage(data, [data]);
      }
    };
    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => fail(), 8000);
      const fail = () => {
        window.clearTimeout(timeout);
        reject(new Error('Não foi possível conectar o áudio da transmissão.'));
      };
      socket!.onopen = () => { window.clearTimeout(timeout); resolve(); };
      socket!.onerror = fail;
      socket!.onclose = fail;
    });
    const fail = () => {
      if (stopped) return;
      stop();
      onError();
    };
    socket.onerror = fail;
    socket.onclose = fail;
    return { track: destination.stream.getAudioTracks()[0]!, stop };
  } catch (error) {
    stop();
    throw error;
  }
}
