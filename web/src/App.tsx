import { NudgeLayer } from './components/Nudge';
import { ConcordBubble } from './components/ConcordBubble';
import { useEffect, useState } from 'react';
import { LoaderCircle, WifiOff } from 'lucide-react';
import { bootstrap, readResetParam } from './actions';
import { DM_SERVER, useApp } from './state';
import { AuthScreen, ResetPasswordScreen } from './components/AuthScreen';
import { ChannelSidebar } from './components/ChannelSidebar';
import { ChatView } from './components/ChatView';
import { VoiceAudioLayer } from './components/Media';
import { RadioDock } from './components/Radio';
import { BotMusicDock } from './components/BotMusic';
import { CompanionScreen } from './components/Companion';
import { MemberList } from './components/MemberList';
import { SearchPanel } from './components/Search';
import { ModalHost } from './components/Modals';
import { BadgeNoticeHost } from './components/Badges';
import { UpdateBar } from './components/UpdateBar';
import { FriendGameHost } from './components/FriendGame';
import { ScreenPicker } from './components/ScreenPicker';
import { ContextMenuHost } from './components/ContextMenu';
import { ServerRail } from './components/ServerRail';
import { VoiceView } from './components/VoiceView';
import { LiveLogo } from './components/LiveLogo';
import { FriendsView } from './components/Friends';
import { IncomingCall } from './components/IncomingCall';
import { ServerInvitePopup } from './components/ServerInvites';
import { showPane, useMobileNavigation } from './mobile';
import { cls } from './util';
import { installShortcuts } from './shortcuts';
import { ScreenReaderAnnouncer } from './components/AppearanceModal';
import { DesktopAppBar, DesktopAppCard, syncDesktopGame, syncOverlayCall } from './components/DesktopApp';
import { syncAndroidCall } from './androidApp';
import { IdeasCoach } from './components/Ideas';
import { useWhatsNewOnce } from './components/WhatsNew';
import { TitleBar } from './components/TitleBar';
import { syncGlobalKeys } from './voice/globalKeys';
import { ActivityFrame } from './components/Activities';
import { OfficeView } from './components/OfficeView';
import { TableView } from './components/TableView';
import { OFFICE_VIEW } from './office/store';
import { TABLE_VIEW } from './table/store';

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
      <>
      <TitleBar />
      <div className="splash">
        <span className="splash-logo">
          <LiveLogo mode="busy" />
        </span>
        <LoaderCircle size={22} className="spin dim" />
        {bootError && <p className="dim small">{bootError}</p>}
      </div>
      </>
    );
  }

  return (
    <>
      <TitleBar />
      {resetToken ? (
        <ResetPasswordScreen token={resetToken} onDone={() => setResetToken(null)} />
      ) : me ? (
        <Shell />
      ) : (
        <AuthScreen />
      )}
      <ModalHost />
      <ContextMenuHost />
      <ScreenPicker />
      {me && <IncomingCall />}
      {me && <ServerInvitePopup />}
      {me && <IdeasCoach />}
      {me && <UpdateBar />}
      {me && <ConcordBubble />}
      <Toast />
      <NudgeLayer />
      <BadgeNoticeHost />
      <FriendGameHost />
    </>
  );
}

function Shell() {
  // I3: atalhos de teclado (Ctrl+K, Alt+setas...).
  useEffect(() => installShortcuts(), []);
  useEffect(() => syncOverlayCall(), []);
  useEffect(() => syncGlobalKeys(), []);
  useEffect(() => syncDesktopGame(), []);
  useEffect(() => syncAndroidCall(), []);
  // Novidades da versão: uma vez quando chega uma versão nova.
  useWhatsNewOnce();
  const activeServerId = useApp((s) => s.activeServerId);
  const details = useApp((s) => (activeServerId ? s.details[activeServerId] : undefined));
  const channelId = useApp((s) => (activeServerId ? s.activeChannelByServer[activeServerId] : undefined));
  const showMembers = useApp((s) => s.showMembers);
  const voiceChat = useApp((s) => s.voiceChat);
  const connected = useApp((s) => s.connected);
  const channel = details?.channels.find((c) => c.id === channelId);
  const pane = useApp((s) => s.mobilePane);
  const searching = useApp((s) => !!activeServerId && s.search?.serverId === activeServerId);
  const membersAvailable = !!details && channel?.type === 'text';
  useMobileNavigation(membersAvailable || searching);

  // Celular: tocar num canal ou conversa abre o canal; tocar num servidor mostra os canais dele.
  function onNavigate(e: React.MouseEvent) {
    const target = e.target as HTMLElement;
    const hit = target.closest('button, [role=button]');
    if (!hit) return;
    if (hit.closest('.sidebar') && hit.classList.contains('channel')) showPane('main');
    else if (hit.closest('.rail') && hit.closest('.rail-item')) showPane('nav');
  }

  let main;
  if (!activeServerId) main = <FriendsView />;
  else if (!details)
    main = (
      <div className="center-fill late">
        <LoaderCircle size={24} className="spin dim" />
      </div>
    );
  // No escritório, o canal de voz (escondido) também abre o mapa: a voz é nele.
  else if ((channelId === OFFICE_VIEW || channel?.type === 'voice') && details.server.kind === 'office') main = <OfficeView key={details.server.id} details={details} />;
  else if (channelId === TABLE_VIEW && details.server.kind === 'table') main = <TableView key={details.server.id} details={details} />;
  else if (channel?.type === 'voice')
    main = (
      <div className={cls('voice-split', voiceChat && 'with-chat')}>
        <VoiceView details={details} channel={channel} />
        {voiceChat && <ChatView details={details} channel={channel} side />}
      </div>
    );
  else if (channel) main = <ChatView details={details} channel={channel} />;
  else
    main = (
      <div className="center-fill dim">
        <p>Nenhum canal selecionado.</p>
      </div>
    );

  return (
    <div className="app" data-pane={pane} onClick={onNavigate}>
      <ServerRail />
      <ChannelSidebar
        details={activeServerId === DM_SERVER ? undefined : details}
        loadingId={activeServerId && activeServerId !== DM_SERVER && !details ? activeServerId : undefined}
        activeChannelId={channelId}
      />
      <main className="main">
        {!connected && (
          <div className="offline-bar">
            <WifiOff size={14} /> Sem conexão com o servidor. Tentando reconectar…
          </div>
        )}
        {/* No Início o convite é o card do canto; nos servidores, a barra no topo. */}
        {activeServerId ? <DesktopAppBar /> : <DesktopAppCard />}
        {main}
      </main>
      {searching && details ? (
        <SearchPanel details={details} />
      ) : (
        membersAvailable && (showMembers || pane === 'members') && <MemberList details={details} />
      )}
      {pane === 'members' && <div className="mobile-backdrop" onClick={() => showPane('main')} aria-hidden />}
      <VoiceAudioLayer />
      {/* Rádio da chamada e a música do Groove (cada um no próprio player): continuam tocando em
          qualquer tela enquanto estou na chamada. Empilhadas no canto de baixo. */}
      <div className="media-docks">
        <BotMusicDock />
        <RadioDock />
      </div>
      {/* Celular como câmera: a tela da câmera enquanto este aparelho manda a imagem. */}
      <CompanionScreen />
      {/* O jogo da atividade: fica aqui para não recarregar ao trocar de tela. */}
      <ActivityFrame />
      <ScreenReaderAnnouncer />
    </div>
  );
}

function Toast() {
  const toast = useApp((s) => s.toast);
  if (!toast) return null;
  return (
    // A chave faz o aviso novo entrar enquanto o anterior sai.
    <div key={toast} className="toast" role="status" onClick={() => useApp.setState({ toast: null })}>
      {toast}
    </div>
  );
}
