import { useState, type FormEvent } from 'react';
import { LoaderCircle } from 'lucide-react';
import { login, register } from '../actions';
import { cls, errorMessage } from '../util';
import { Logo } from './Logo';

export function AuthScreen() {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const hasInvite = new URLSearchParams(window.location.search).has('convite');

  async function submit(e: FormEvent) {
    e.preventDefault();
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
            <h1>OpenDiscord</h1>
            <p>Servidores, canais e transmissões ao vivo.</p>
          </div>
        </div>

        {hasInvite && <div className="auth-invite">Você recebeu um convite. Entre ou crie uma conta para aceitar.</div>}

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

        {error && <div className="form-error">{error}</div>}

        <button className="btn primary block" disabled={busy}>
          {busy && <LoaderCircle size={16} className="spin" />}
          {mode === 'login' ? 'Entrar' : 'Criar conta'}
        </button>
      </form>
    </div>
  );
}
