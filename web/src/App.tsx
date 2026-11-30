import { useEffect, useState } from 'react';
import { LoaderCircle, WifiOff } from 'lucide-react';
import { bootstrap, readResetParam } from './actions';
import { DM_SERVER, useApp } from './state';
import { AuthScreen, ResetPasswordScreen } from './components/AuthScreen';
import { ChannelSidebar } from './components/ChannelSidebar';
import { ChatView } from './components/ChatView';
import { VoiceAudioLayer } from './components/Media';
import { MemberList } from './components/MemberList';
import { ModalHost } from './components/Modals';
import { ServerRail } from './components/ServerRail';
import { VoiceView } from './components/VoiceView';
import { Logo } from './components/Logo';
import { FriendsView } from './components/Friends';
import { IncomingCall } from './components/IncomingCall';

export function App() {
  const booting = useApp((s) => s.booting);
  const bootError = useApp((s) => s.bootError);
  const me = useApp((s) => s.me);
  // Página aberta pelo link "redefinir senha" do e-mail (A1).
  const [resetToken, setResetToken] = useState(readResetParam);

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
      {resetToken ? (
        <ResetPasswordScreen token={resetToken} onDone={() => setResetToken(null)} />
      ) : me ? (
        <Shell />
      ) : (
        <AuthScreen />
      )}
      <ModalHost />
      {me && <IncomingCall />}
      <Toast />
    </>
  );
}

function Shell() {
  const activeServerId = useApp((s) => s.activeServerId);
  const details = useApp((s) => (activeServerId ? s.details[activeServerId] : undefined));
  const channelId = useApp((s) => (activeServerId ? s.activeChannelByServer[activeServerId] : undefined));
  const showMembers = useApp((s) => s.showMembers);
  const connected = useApp((s) => s.connected);
  const channel = details?.channels.find((c) => c.id === channelId);

  let main;
  if (!activeServerId) main = <FriendsView />;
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
      <ChannelSidebar details={activeServerId === DM_SERVER ? undefined : details} activeChannelId={channelId} />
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

function Toast() {
  const toast = useApp((s) => s.toast);
  if (!toast) return null;
  return (
    <div className="toast" role="status" onClick={() => useApp.setState({ toast: null })}>
      {toast}
    </div>
  );
}
