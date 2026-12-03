import { useState, type FormEvent } from 'react';
import { LoaderCircle } from 'lucide-react';
import { clearResetParam, forgotPassword, login, register, resetPassword } from '../actions';
import { toast } from '../state';
import { cls, errorMessage } from '../util';
import { Logo } from './Logo';
import { DesktopAppLink } from './DesktopApp';

export function AuthScreen() {
  const [mode, setMode] = useState<'login' | 'register' | 'forgot'>('login');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const hasInvite = new URLSearchParams(window.location.search).has('convite');

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (mode === 'forgot') return;
    setBusy(true);
    setError(null);
    try {
      if (mode === 'login') await login(username, password);
      else await register(username, password, displayName);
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
            <Logo size={40} />
          </span>
          <div>
            <h1>Concord</h1>
            <p>Servidores, canais e transmissões ao vivo.</p>
          </div>
        </div>

        {hasInvite && <div className="auth-invite">Você recebeu um convite. Entre ou crie uma conta para aceitar.</div>}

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

        {error && <div className="form-error">{error}</div>}

        <button className="btn primary block" disabled={busy}>
          {busy && <LoaderCircle size={16} className="spin" />}
          {mode === 'login' ? 'Entrar' : 'Criar conta'}
        </button>
          </>
        )}
      </form>
      <DesktopAppLink />
    </div>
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
            <Logo size={40} />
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
