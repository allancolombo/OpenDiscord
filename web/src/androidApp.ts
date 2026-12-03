/**
 * Só no app Android: avisa o app quando a pessoa entra e sai de uma chamada de voz, para ele
 * manter a chamada viva em segundo plano (aviso "Em chamada" do Android). Devolve o "parar".
 */
import { useApp } from './state';
import { useVoice } from './voice/store';

type Bridge = { setInCall: (inCall: boolean, title: string | null) => void };

const bridge = () => (window as unknown as { ConcordAndroid?: Bridge }).ConcordAndroid;

function callTitle(): string | null {
  const v = useVoice.getState();
  if (v.status !== 'connected' || !v.serverId || !v.channelId) return null;
  const d = useApp.getState().details[v.serverId];
  const channel = d?.channels.find((c) => c.id === v.channelId)?.name;
  return channel ? `🔊 ${channel}` : 'Chamada de voz';
}

export function syncAndroidCall(): () => void {
  const app = bridge();
  if (!app) return () => {};
  let last: string | null = null;
  const send = () => {
    const title = callTitle();
    if (title === last) return;
    last = title;
    try {
      app.setInCall(title !== null, title);
    } catch {
      // App antigo sem a ponte: segue sem o aviso.
    }
  };
  const offVoice = useVoice.subscribe(send);
  const offApp = useApp.subscribe(send);
  send();
  return () => {
    offVoice();
    offApp();
    if (last !== null) app.setInCall(false, null);
  };
}
