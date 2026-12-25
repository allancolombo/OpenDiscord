import { useEffect, useState, type FormEvent } from 'react';
import { LoaderCircle } from 'lucide-react';
import { cancelOAuthWait, clearResetParam, forgotPassword, loadOAuthProviders, login, oauthAvailable, register, resetPassword, startOAuth } from '../actions';
import { OAUTH_NAMES, toast, useOAuth } from '../state';
import type { OAuthProvider } from '../types';
import { cls, errorMessage } from '../util';
import { LiveLogo } from './LiveLogo';
import { DesktopAppCard } from './DesktopApp';
import { OAuthIcon } from './OAuthIcon';
import { api } from '../api';
import { captureSignupInviteFromUrl, readSignupInvite, saveSignupInvite, signupInviteCode } from '../signupInvite';
import { readServerInvite } from '../serverInvite';

// O link /convite/CODIGO guarda o código no cookie assim que o app abre.
const cameFromInviteLink = captureSignupInviteFromUrl();

interface InviteInfo {
  code: string;
  expiresAt: number;
  inviter: { displayName: string; username: string } | null;
}

/** Cadastro só por convite: o código (cookie ou digitado) e quem convidou. */
function useSignupInvite() {
  const [inviteOnly, setInviteOnly] = useState(true);
  const [code, setCodeState] = useState(() => readSignupInvite() ?? '');
  const [info, setInfo] = useState<InviteInfo | null>(null);
  const [invalid, setInvalid] = useState<string | null>(null);

  useEffect(() => {
    api<{ inviteOnly: boolean }>('/signup-config')
      .then((r) => setInviteOnly(r.inviteOnly))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const clean = signupInviteCode(code);
    setInfo(null);
    setInvalid(null);
    if (!clean) return;
    let active = true;
    const t = setTimeout(() => {
      api<InviteInfo>(`/signup-invites/${clean}`)
        .then((r) => {
          if (!active) return;
          setInfo(r);
          // Guarda até o convite vencer: vale também para a volta do Google/GitHub.
          saveSignupInvite(r.code, (r.expiresAt - Date.now()) / 1000);
        })
        .catch((err) => { if (active) setInvalid(errorMessage(err)); });
    }, 250);
    return () => { active = false; clearTimeout(t); };
  }, [code]);

  function setCode(v: string) {
    setCodeState(v);
    setInfo(null);
    setInvalid(null);
    // Salva antes do debounce: clicar no Google logo após colar não perde o código.
    saveSignupInvite(signupInviteCode(v) ?? '');
  }

  return { inviteOnly, code, setCode, info, invalid };
}

export function AuthScreen() {
  const invite = useSignupInvite();
  const [mode, setMode] = useState<'login' | 'register' | 'forgot'>(cameFromInviteLink ? 'register' : 'login');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // A6: erro da entrada pelo Google/GitHub (ex.: e-mail já usado por outra conta).
  const oauthError = useOAuth((s) => s.error);
  // Tentou criar a conta pelo Google/GitHub sem convite: abre o cadastro com o campo do código.
  useEffect(() => {
    if (oauthError && /convite/i.test(oauthError)) setMode('register');
  }, [oauthError]);
  const showInviteField = mode === 'register' && (invite.inviteOnly || !!invite.code);

  const hasInvite = new URLSearchParams(window.location.search).has('convite') || !!readServerInvite();

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (mode === 'forgot') return;
    setBusy(true);
    setError(null);
    useOAuth.setState({ error: null });
    try {
      if (mode === 'login') await login(username, password);
      else await register(username, password, displayName, signupInviteCode(invite.code) ?? invite.code);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <div className="auth">
      <form className="auth-card" onSubmit={submit}>
        <div className="auth-brand">
          <span className="auth-logo">
            <LiveLogo mode="enter" />
          </span>
          <div>
            <h1>Concord</h1>
            <p>Servidores, canais e transmissões ao vivo.</p>
          </div>
        </div>

        {hasInvite && <div className="auth-invite">Você recebeu um convite para um servidor. Entre para aceitar.{invite.inviteOnly && ' Para criar uma conta, use também o convite de acesso ao Concord enviado por quem te convidou.'}</div>}

        {mode === 'forgot' ? (
          <ForgotPassword initial={username} onBack={() => setMode('login')} />
        ) : (
          <>
        <div className="tabs">
          <button type="button" className={cls('tab', mode === 'login' && 'active')} onClick={() => setMode('login')}>
            Entrar
          </button>
          <button
            type="button"
            className={cls('tab', mode === 'register' && 'active')}
            onClick={() => setMode('register')}
          >
            Criar conta
          </button>
        </div>

        <label className="field">
          <span>Usuário</span>
          <input
            autoFocus
            autoComplete="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="seu_usuario"
            required
          />
        </label>

        {showInviteField && (
          <div className="auth-invite-code">
            <label className="field">
              <span>
                Convite de acesso ao Concord{!invite.inviteOnly && <em> (opcional)</em>}
              </span>
              <input
                value={invite.code}
                onChange={(e) => invite.setCode(e.target.value)}
                placeholder="XXXX-XXXX"
                autoCapitalize="characters"
                spellCheck={false}
                maxLength={500}
              />
            </label>
            {invite.info ? (
              <div className="auth-invite ok small">
                Convidado por <strong>{invite.info.inviter?.displayName ?? 'alguém'}</strong>
                {invite.info.inviter && <> (@{invite.info.inviter.username})</>}. Ao criar a conta, vocês viram amigos.
              </div>
            ) : invite.invalid ? (
              <div className="form-error small">{invite.invalid}</div>
            ) : (
              invite.inviteOnly && (
                <p className="dim small">
                  O cadastro é só por convite. Peça um convite de acesso a quem já usa o Concord; o código do servidor sozinho não libera o cadastro. Você pode colar o código ou o link de acesso completo. Se o convite foi para o seu e-mail,
                  dá para entrar direto com o Google ou o GitHub desse e-mail.
                </p>
              )
            )}
          </div>
        )}

        {mode === 'register' && (
          <label className="field">
            <span>
              Nome de exibição <em>(opcional)</em>
            </span>
            <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Como os outros vão te ver" />
          </label>
        )}

        <label className="field">
          <span>Senha</span>
          <input
            type="password"
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </label>
        {/* Fora do <label>: um botão dentro dele roubaria o rótulo do campo de senha. */}
        {mode === 'login' && (
          <button type="button" className="link-button small auth-forgot-link" onClick={() => setMode('forgot')}>
            Esqueci a senha
          </button>
        )}

        {(error || oauthError) && <div className="form-error">{error || oauthError}</div>}

        <button className="btn primary block" disabled={busy}>
          {busy && <LoaderCircle size={16} className="spin" />}
          {mode === 'login' ? 'Entrar' : 'Criar conta'}
        </button>
        <OAuthButtons mode={mode} />
          </>
        )}
      </form>
      <DesktopAppCard />
    </div>
  );
}

/** A6: entrar (ou criar a conta) com Google e GitHub, se o servidor tiver configurado. */
function OAuthButtons({ mode }: { mode: 'login' | 'register' }) {
  const providers = useOAuth((s) => s.providers);
  const waiting = useOAuth((s) => s.waiting);
  const [busy, setBusy] = useState<OAuthProvider | null>(null);

  useEffect(() => {
    void loadOAuthProviders();
    // Voltou com o botão "voltar" do navegador: a página reaparece como estava, com o botão girando.
    const onShow = (e: PageTransitionEvent) => e.persisted && setBusy(null);
    window.addEventListener('pageshow', onShow);
    return () => window.removeEventListener('pageshow', onShow);
  }, []);

  if (!providers?.length || !oauthAvailable()) return null;

  if (waiting) {
    return (
      <div className="oauth-wait">
        <LoaderCircle size={18} className="spin" />
        <p>
          Continue no navegador para entrar com o <strong>{OAUTH_NAMES[waiting]}</strong>. Quando terminar, o Concord volta sozinho.
        </p>
        <button type="button" className="link-button small" onClick={cancelOAuthWait}>
          Cancelar
        </button>
      </div>
    );
  }

  async function go(provider: OAuthProvider) {
    setBusy(provider);
    useOAuth.setState({ error: null });
    try {
      await startOAuth(provider, 'login');
      // Na web a página já está indo para o provedor; no app, o aviso de espera assume.
      if (useOAuth.getState().waiting) setBusy(null);
    } catch (err) {
      useOAuth.setState({ error: errorMessage(err) });
      setBusy(null);
    }
  }

  return (
    <>
      <div className="auth-divider" role="separator">
        <span>ou</span>
      </div>
      <div className="oauth-buttons">
        {providers.map((p) => (
          <button key={p} type="button" className={cls('btn block oauth-btn', p)} disabled={!!busy} onClick={() => void go(p)}>
            {busy === p ? <LoaderCircle size={18} className="spin" /> : <OAuthIcon provider={p} />}
            {mode === 'register' ? 'Criar conta com o' : 'Entrar com o'} {OAUTH_NAMES[p]}
          </button>
        ))}
      </div>
    </>
  );
}

/** "Esqueci a senha" (A1): manda o link para o e-mail confirmado da conta. */
function ForgotPassword({ initial, onBack }: { initial: string; onBack: () => void }) {
  const [loginValue, setLoginValue] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function send() {
    setBusy(true);
    setError(null);
    try {
      await forgotPassword(loginValue);
      setSent(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-forgot">
      <h2>Esqueci a senha</h2>
      {sent ? (
        <p className="small auth-sent">
          Se existir uma conta com esse usuário ou e-mail, e o e-mail dela estiver confirmado, enviamos um link para
          redefinir a senha. Ele vale por 30 minutos.
        </p>
      ) : (
        <>
          <p className="dim small">Informe seu usuário ou o e-mail confirmado da conta. Vamos mandar um link para escolher uma nova senha.</p>
          <label className="field">
            <span>Usuário ou e-mail</span>
            <input
              autoFocus
              autoComplete="username"
              value={loginValue}
              onChange={(e) => setLoginValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  if (loginValue.trim()) void send();
                }
              }}
            />
          </label>
          {error && <div className="form-error">{error}</div>}
          <button type="button" className="btn primary block" disabled={busy || !loginValue.trim()} onClick={() => void send()}>
            {busy && <LoaderCircle size={16} className="spin" />}
            Enviar link
          </button>
        </>
      )}
      <button type="button" className="link-button small auth-back" onClick={onBack}>
        Voltar para entrar
      </button>
    </div>
  );
}

/** Tela aberta pelo link do e-mail: escolher a nova senha. */
export function ResetPasswordScreen({ token, onDone }: { token: string; onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (password !== confirm) {
      setError('A confirmação não é igual à nova senha.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await resetPassword(token, password);
      onDone();
      toast('Senha redefinida. As outras sessões foram encerradas.');
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  function cancel() {
    clearResetParam();
    onDone();
  }

  return (
    <div className="auth">
      <form className="auth-card" onSubmit={(e) => void submit(e)}>
        <div className="auth-brand">
          <span className="auth-logo">
            <LiveLogo mode="enter" />
          </span>
          <div>
            <h1>Nova senha</h1>
            <p>Escolha a nova senha da sua conta. Depois disso, as sessões abertas em outros aparelhos são encerradas.</p>
          </div>
        </div>
        <label className="field">
          <span>Nova senha</span>
          <input autoFocus type="password" autoComplete="new-password" minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} required />
        </label>
        <label className="field">
          <span>Confirmar nova senha</span>
          <input type="password" autoComplete="new-password" minLength={6} value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
        </label>
        {error && <div className="form-error">{error}</div>}
        <button className="btn primary block" disabled={busy || password.length < 6}>
          {busy && <LoaderCircle size={16} className="spin" />}
          Salvar nova senha
        </button>
        <button type="button" className="link-button small auth-back" onClick={cancel}>
          Cancelar
        </button>
      </form>
    </div>
  );
}
