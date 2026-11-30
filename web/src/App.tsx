import { useEffect } from 'react';
import { LoaderCircle, Plus, UserPlus, WifiOff } from 'lucide-react';
import { bootstrap } from './actions';
import { openModal, useApp } from './state';
import { AuthScreen } from './components/AuthScreen';
import { ChannelSidebar } from './components/ChannelSidebar';
import { ChatView } from './components/ChatView';
import { VoiceAudioLayer } from './components/Media';
import { MemberList } from './components/MemberList';
import { ModalHost } from './components/Modals';
import { ServerRail } from './components/ServerRail';
import { VoiceView } from './components/VoiceView';
import { Logo } from './components/Logo';

export function App() {
  const booting = useApp((s) => s.booting);
  const bootError = useApp((s) => s.bootError);
  const me = useApp((s) => s.me);

  useEffect(() => {
    void bootstrap();
  }, []);

  if (booting) {
    return (
      <div className="splash">
        <span className="splash-logo">
          <Logo size={56} />
        </span>
        <LoaderCircle size={22} className="spin dim" />
        {bootError && <p className="dim small">{bootError}</p>}
      </div>
    );
  }

  return (
    <>
      {me ? <Shell /> : <AuthScreen />}
      <ModalHost />
      <Toast />
    </>
  );
}

function Shell() {
  const activeServerId = useApp((s) => s.activeServerId);
  const servers = useApp((s) => s.servers);
  const details = useApp((s) => (activeServerId ? s.details[activeServerId] : undefined));
  const channelId = useApp((s) => (activeServerId ? s.activeChannelByServer[activeServerId] : undefined));
  const showMembers = useApp((s) => s.showMembers);
  const connected = useApp((s) => s.connected);
  const channel = details?.channels.find((c) => c.id === channelId);

  let main;
  if (!activeServerId) main = <Welcome hasServers={servers.length > 0} />;
  else if (!details)
    main = (
      <div className="center-fill">
        <LoaderCircle size={24} className="spin dim" />
      </div>
    );
  else if (channel?.type === 'voice') main = <VoiceView details={details} channel={channel} />;
  else if (channel) main = <ChatView details={details} channel={channel} />;
  else
    main = (
      <div className="center-fill dim">
        <p>Nenhum canal selecionado.</p>
      </div>
    );

  return (
    <div className="app">
      <ServerRail />
      <ChannelSidebar details={details} activeChannelId={channelId} />
      <main className="main">
        {!connected && (
          <div className="offline-bar">
            <WifiOff size={14} /> Sem conexão com o servidor. Tentando reconectar…
          </div>
        )}
        {main}
      </main>
      {details && showMembers && channel?.type === 'text' && <MemberList details={details} />}
      <VoiceAudioLayer />
    </div>
  );
}

function Welcome({ hasServers }: { hasServers: boolean }) {
  return (
    <div className="welcome">
      <span className="welcome-logo">
        <Logo size={64} />
      </span>
      <h1>{hasServers ? 'Escolha um servidor' : 'Bem-vindo ao OpenDiscord'}</h1>
      <p className="dim">
        Crie um servidor para sua turma, organize canais de texto e de voz, e transmita sua tela ao vivo.
      </p>
      <div className="welcome-actions">
        <button className="btn primary lg" onClick={() => openModal({ type: 'createServer' })}>
          <Plus size={18} /> Criar servidor
        </button>
        <button className="btn ghost lg" onClick={() => openModal({ type: 'createServer', tab: 'join' })}>
          <UserPlus size={18} /> Entrar com convite
        </button>
      </div>
    </div>
  );
}

function Toast() {
  const toast = useApp((s) => s.toast);
  if (!toast) return null;
  return (
    <div className="toast" role="status" onClick={() => useApp.setState({ toast: null })}>
      {toast}
    </div>
  );
}
