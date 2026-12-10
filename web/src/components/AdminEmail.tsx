/**
 * Painel do superadmin: configurar o SMTP (servidor de e-mail) e mandar um e-mail de teste.
 * A config fica no banco e vence sobre a variável de ambiente SMTP_URL. Os e-mails de confirmação
 * e de "esqueci a senha" (A1) saem por aqui.
 */
import { useEffect, useState } from 'react';
import { LoaderCircle, Mail, Send } from 'lucide-react';
import { api } from '../api';
import { toast } from '../state';
import { cls, errorMessage } from '../util';

interface MailStatus {
  source: 'db' | 'env' | 'none';
  from: string;
  publicUrl: string;
  envSmtpConfigured: boolean;
  config: { host: string; port: number; secure: boolean; user: string; from: string; hasPassword: boolean } | null;
}

export function AdminEmailPanel() {
  const [status, setStatus] = useState<MailStatus | null>(null);
  const [host, setHost] = useState('');
  const [port, setPort] = useState(587);
  const [secure, setSecure] = useState(false);
  const [user, setUser] = useState('');
  const [pass, setPass] = useState('');
  const [from, setFrom] = useState('');
  const [testTo, setTestTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function fill(s: MailStatus) {
    setStatus(s);
    setHost(s.config?.host ?? '');
    setPort(s.config?.port ?? 587);
    setSecure(s.config?.secure ?? false);
    setUser(s.config?.user ?? '');
    setFrom(s.config?.from ?? s.from);
    setPass('');
  }

  useEffect(() => {
    api<MailStatus>('/admin/mail')
      .then(fill)
      .catch((err) => setError(errorMessage(err)));
  }, []);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const saved = await api<MailStatus>('/admin/mail', {
        method: 'PUT',
        body: { host, port, secure, user, from, ...(pass ? { pass } : {}) },
      });
      fill(saved);
      toast('Configuração de e-mail salva.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function useEnv() {
    setBusy(true);
    setError(null);
    try {
      fill(await api<MailStatus>('/admin/mail', { method: 'DELETE' }));
      toast('Voltou a usar o servidor do ambiente (SMTP_URL).');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function sendTest() {
    if (!testTo.trim()) return;
    setTesting(true);
    setError(null);
    try {
      await api('/admin/mail/test', { method: 'POST', body: { to: testTo.trim() } });
      toast(`E-mail de teste enviado para ${testTo.trim()}.`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setTesting(false);
    }
  }

  if (!status) {
    return (
      <div className="admin-panel">
        {error ? <div className="form-error">{error}</div> : <LoaderCircle size={20} className="spin" />}
      </div>
    );
  }

  const canTest = status.source !== 'none';

  return (
    <div className="admin-panel admin-email">
      <header className="admin-head">
        <h3>
          <Mail size={18} /> E-mail
        </h3>
        <p className="dim small">
          Servidor de envio para a confirmação de e-mail e o “esqueci a senha”. Os links apontam para{' '}
          <code>{status.publicUrl}</code> (variável <code>PUBLIC_URL</code>).
        </p>
      </header>

      <div className={cls('admin-email-status', `src-${status.source}`)}>
        {status.source === 'db' && <span>Usando a configuração salva aqui.</span>}
        {status.source === 'env' && <span>Usando o servidor do ambiente (<code>SMTP_URL</code>). Preencher abaixo substitui.</span>}
        {status.source === 'none' && <span>Nenhum servidor configurado — os e-mails só vão para o log. Configure abaixo.</span>}
      </div>

      <label className="field">
        <span>Servidor SMTP</span>
        <input value={host} onChange={(e) => setHost(e.target.value)} placeholder="smtp.hostinger.com" />
      </label>
      <div className="admin-email-row">
        <label className="field">
          <span>Porta</span>
          <input
            type="number"
            value={port}
            onChange={(e) => {
              const n = Number(e.target.value);
              setPort(n);
              // 465 pede conexão segura (SSL); 587 usa STARTTLS.
              if (n === 465) setSecure(true);
              else if (n === 587) setSecure(false);
            }}
          />
        </label>
        <label className="field admin-email-check">
          <input type="checkbox" checked={secure} onChange={(e) => setSecure(e.target.checked)} />
          <span>Conexão segura (SSL/TLS, porta 465)</span>
        </label>
      </div>
      <label className="field">
        <span>Usuário</span>
        <input value={user} onChange={(e) => setUser(e.target.value)} placeholder="no-reply@seudominio.com" autoComplete="off" />
      </label>
      <label className="field">
        <span>Senha</span>
        <input
          type="password"
          value={pass}
          onChange={(e) => setPass(e.target.value)}
          autoComplete="new-password"
          placeholder={status.config?.hasPassword ? '•••••••• (mantém a atual)' : 'Senha da caixa de e-mail'}
        />
      </label>
      <label className="field">
        <span>Remetente (De:)</span>
        <input value={from} onChange={(e) => setFrom(e.target.value)} placeholder="Concord <no-reply@seudominio.com>" />
      </label>

      {error && <div className="form-error">{error}</div>}

      <div className="admin-email-actions">
        <button type="button" className="btn primary" disabled={busy || !host.trim() || !from.trim()} onClick={() => void save()}>
          {busy && <LoaderCircle size={16} className="spin" />}
          Salvar
        </button>
        {status.source === 'db' && status.envSmtpConfigured && (
          <button type="button" className="btn ghost" disabled={busy} onClick={() => void useEnv()}>
            Usar o do ambiente
          </button>
        )}
      </div>

      <div className="admin-email-test">
        <h4>Testar envio</h4>
        <p className="dim small">Manda um e-mail de teste com a config atual para conferir se está funcionando.</p>
        <div className="admin-email-row">
          <label className="field">
            <span>Enviar para</span>
            <input
              type="email"
              value={testTo}
              onChange={(e) => setTestTo(e.target.value)}
              placeholder="voce@exemplo.com"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && testTo.trim() && canTest) {
                  e.preventDefault();
                  void sendTest();
                }
              }}
            />
          </label>
          <button type="button" className="btn" disabled={testing || !canTest || !testTo.trim()} onClick={() => void sendTest()}>
            {testing ? <LoaderCircle size={16} className="spin" /> : <Send size={16} />}
            Enviar teste
          </button>
        </div>
        {!canTest && <p className="dim small">Configure e salve um servidor antes de testar.</p>}
      </div>
    </div>
  );
}
