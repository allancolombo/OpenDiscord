/**
 * Conta e segurança: nome de usuário (A3), e-mail da conta (A1), trocar a senha, contas do Google/GitHub
 * conectadas (A6) e ver/encerrar as sessões abertas em outros aparelhos e navegadores (A2).
 *
 * Conta criada pelo Google/GitHub (A6) não tem senha até definir uma: os campos "Sua senha" somem.
 */
import { useEffect, useState, type FormEvent } from 'react';
import { CircleAlert, CircleCheck, LoaderCircle, LogOut, Monitor, Smartphone, Tv } from 'lucide-react';
import {
  changePassword,
  changeUsername,
  deleteAccount,
  disableAccount,
  endOtherSessions,
  endSession,
  listSessions,
  loadLinkedAccounts,
  loadPrivacy,
  confirmEmailCode,
  oauthAvailable,
  requestEmailCode,
  savePrivacy,
  startOAuth,
  unlinkAccount,
  type SessionInfo,
} from '../actions';
import type { OAuthProvider, Privacy } from '../types';
import { OAUTH_NAMES, openModal, toast, useApp, useOAuth } from '../state';
import { cls, errorMessage, formatDateTime } from '../util';
import { Modal } from './Modals';
import { OAuthIcon } from './OAuthIcon';

export function AccountModal() {
  // Trocar a senha encerra as outras sessões: a lista recarrega.
  const [rev, setRev] = useState(0);
  return (
    <Modal title="Conta e segurança" subtitle="Nome de usuário, e-mail, senha, contas conectadas e aparelhos com a sua conta aberta." wide>
      <UsernameSection />
      <EmailSection />
      <PasswordForm onChanged={() => setRev((r) => r + 1)} />
      <ConnectionsSection />
      <PrivacySection />
      <Sessions rev={rev} />
      <DangerSection />
    </Modal>
  );
}

/** D6: quem pode mandar mensagem direta e pedido de amizade. */
function PrivacySection() {
  const [p, setP] = useState<Privacy | null>(null);
  useEffect(() => {
    loadPrivacy().then(setP, (err) => toast(errorMessage(err)));
  }, []);
  if (!p) return null;
  // Mostra a mudança na hora; se o servidor recusar, volta ao que estava.
  const save = (patch: Parameters<typeof savePrivacy>[0]) => {
    const before = p;
    setP({ ...p, ...patch, friendRequests: { ...p.friendRequests, ...patch.friendRequests } } as Privacy);
    void savePrivacy(patch).then(setP, (err) => {
      setP(before);
      toast(errorMessage(err));
    });
  };
  const fr = p.friendRequests;
  return (
    <section className="account-section privacy-section">
      <h3>Privacidade</h3>
      <fieldset className="privacy-group">
        <legend>Quem pode mandar mensagem direta</legend>
        <label className="radio-row">
          <input type="radio" name="dm-policy" checked={p.dmPolicy === 'servers'} onChange={() => save({ dmPolicy: 'servers' })} />
          <span>
            Amigos e membros dos meus servidores
          </span>
        </label>
        <label className="radio-row">
          <input type="radio" name="dm-policy" checked={p.dmPolicy === 'friends'} onChange={() => save({ dmPolicy: 'friends' })} />
          <span>Só amigos</span>
        </label>
        <label className={cls('switch-row', p.dmPolicy === 'friends' && 'disabled')}>
          <input
            type="checkbox"
            checked={p.dmRequests}
            disabled={p.dmPolicy === 'friends'}
            onChange={(e) => save({ dmRequests: e.target.checked })}
          />
          <span>
            <strong>Separar mensagens de quem não é amigo</strong>
            <small>Elas vão para "Solicitações de mensagem", sem notificação, até você aceitar ou responder.</small>
          </span>
        </label>
      </fieldset>
      <fieldset className="privacy-group">
        <legend>Quem pode mandar pedido de amizade</legend>
        <label className="switch-row">
          <input type="checkbox" checked={fr.everyone} onChange={(e) => save({ friendRequests: { everyone: e.target.checked } })} />
          <span>
            <strong>Qualquer pessoa</strong>
            <small>Quem souber seu nome de usuário.</small>
          </span>
        </label>
        <label className={cls('switch-row', fr.everyone && 'disabled')}>
          <input
            type="checkbox"
            checked={fr.everyone || fr.friendsOfFriends}
            disabled={fr.everyone}
            onChange={(e) => save({ friendRequests: { friendsOfFriends: e.target.checked } })}
          />
          <span>
            <strong>Amigos de amigos</strong>
          </span>
        </label>
        <label className={cls('switch-row', fr.everyone && 'disabled')}>
          <input
            type="checkbox"
            checked={fr.everyone || fr.serverMembers}
            disabled={fr.everyone}
            onChange={(e) => save({ friendRequests: { serverMembers: e.target.checked } })}
          />
          <span>
            <strong>Membros dos meus servidores</strong>
          </span>
        </label>
      </fieldset>
    </section>
  );
}

/** A3: trocar o nome de usuário (@). Poucas trocas por hora; o nome antigo fica livre. */
function UsernameSection() {
  const me = useApp((s) => s.me);
  const needsPassword = useApp((s) => s.account.hasPassword);
  const [editing, setEditing] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await changeUsername(username.trim(), password);
      setEditing(false);
      setPassword('');
      toast(`Seu nome de usuário agora é @${username.trim()}.`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="account-section username-section">
      <h3>Nome de usuário</h3>
      <p className="dim small">É o nome único usado para entrar e para receber pedidos de amizade. Dá para trocar até 2 vezes por hora.</p>
      {!editing ? (
        <div className="email-current">
          <span className="email-address">@{me?.username}</span>
          <div className="spacer" />
          <button
            className="btn sm"
            onClick={() => {
              setUsername(me?.username ?? '');
              setError(null);
              setEditing(true);
            }}
          >
            Trocar nome de usuário
          </button>
        </div>
      ) : (
        <form onSubmit={(e) => void submit(e)}>
          <div className="account-row">
            <label className="field">
              <span>Novo nome de usuário</span>
              <input
                autoFocus
                autoComplete="username"
                minLength={3}
                maxLength={32}
                pattern="[A-Za-z0-9_.]+"
                title="Use apenas letras, números, _ ou ."
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
              />
            </label>
            {needsPassword && (
              <label className="field">
                <span>Sua senha</span>
                <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
              </label>
            )}
          </div>
          {error && <div className="form-error">{error}</div>}
          <div className="modal-actions">
            <div className="spacer" />
            <button type="button" className="btn ghost" onClick={() => setEditing(false)}>
              Cancelar
            </button>
            <button className="btn primary" disabled={busy || username.trim().length < 3 || (needsPassword && !password) || username.trim() === me?.username}>
              {busy && <LoaderCircle size={16} className="spin" />}
              Salvar
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

/** A5: desativar ou excluir a própria conta, confirmando a senha. */
function DangerSection() {
  const needsPassword = useApp((s) => s.account.hasPassword);
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState<'disable' | 'delete' | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(kind: 'disable' | 'delete') {
    setBusy(kind);
    setError(null);
    try {
      await (kind === 'disable' ? disableAccount(password) : deleteAccount(password));
    } catch (err) {
      setError(errorMessage(err));
      setBusy(null);
    }
  }

  return (
    <section className="account-section danger-section">
      <h3>Desativar ou excluir conta</h3>
      <p className="dim small">
        <strong>Desativar</strong>: você sai de todos os aparelhos e ninguém consegue te mandar mensagem nem pedido de amizade. Para voltar, é só
        entrar de novo. <strong>Excluir</strong>: a conta vira "Conta excluída" para sempre, você sai de todos os servidores e grupos e perde as
        amizades. Suas mensagens continuam onde estão. Se você é dono de algum servidor, transfira ou exclua antes.
      </p>
      {!open ? (
        <div className="modal-actions">
          <div className="spacer" />
          <button className="btn ghost danger-text" onClick={() => setOpen(true)}>
            Desativar ou excluir conta
          </button>
        </div>
      ) : (
        <>
          {needsPassword && (
            <label className="field">
              <span>Sua senha</span>
              <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </label>
          )}
          <label className="switch-row">
            <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} />
            <span>
              <strong>Entendo que excluir não tem volta</strong>
              <small>Só é preciso marcar para excluir. Desativar dá para desfazer.</small>
            </span>
          </label>
          {error && <div className="form-error">{error}</div>}
          <div className="modal-actions">
            <button className="btn ghost" onClick={() => setOpen(false)} disabled={!!busy}>
              Cancelar
            </button>
            <div className="spacer" />
            <button className="btn ghost" onClick={() => void run('disable')} disabled={!!busy || (needsPassword && !password)}>
              {busy === 'disable' && <LoaderCircle size={16} className="spin" />}
              Desativar conta
            </button>
            <button className="btn danger" onClick={() => void run('delete')} disabled={!!busy || (needsPassword && !password) || !sure}>
              {busy === 'delete' && <LoaderCircle size={16} className="spin" />}
              Excluir conta
            </button>
          </div>
        </>
      )}
    </section>
  );
}

function EmailSection() {
  const account = useApp((s) => s.account);
  // step: 'idle' = só mostra o e-mail atual; 'email' = digitando o e-mail; 'code' = esperando o código.
  const [step, setStep] = useState<'idle' | 'email' | 'code'>('idle');
  const [email, setEmailValue] = useState(account.email ?? '');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function start() {
    setEmailValue(account.email ?? '');
    setCode('');
    setError(null);
    setStep('email');
  }

  function cancel() {
    setStep('idle');
    setCode('');
    setError(null);
  }

  async function sendCode(e?: FormEvent) {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await requestEmailCode(email.trim());
      setStep('code');
      setCode('');
      toast(`Enviamos um código para ${email.trim()}.`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function confirm(e?: FormEvent) {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await confirmEmailCode(code.trim());
      setStep('idle');
      setCode('');
      toast('E-mail vinculado.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="account-section">
      <h3>E-mail</h3>
      <p className="dim small">Com um e-mail vinculado, você consegue redefinir a senha se esquecê-la e recebe avisos de novos acessos. Ninguém mais vê o seu e-mail.</p>
      {!account.emailEnabled && (
        <p className="small account-warn">
          <CircleAlert size={14} /> Este servidor ainda não tem envio de e-mail configurado: os e-mails vão para o log do servidor.
        </p>
      )}
      {step === 'idle' && (
        <div className="email-current">
          {account.email ? (
            <>
              <span className="email-address">{account.email}</span>
              {account.emailVerified ? (
                <span className="email-badge ok">
                  <CircleCheck size={14} /> Vinculado
                </span>
              ) : (
                <span className="email-badge pending">
                  <CircleAlert size={14} /> Não confirmado
                </span>
              )}
            </>
          ) : (
            <span className="dim">Nenhum e-mail vinculado.</span>
          )}
          <div className="spacer" />
          <button className="btn sm" onClick={start}>
            {account.email && account.emailVerified ? 'Trocar e-mail' : account.email ? 'Confirmar e-mail' : 'Vincular e-mail'}
          </button>
        </div>
      )}
      {step === 'email' && (
        <form onSubmit={(e) => void sendCode(e)}>
          <label className="field">
            <span>E-mail</span>
            <input autoFocus type="email" autoComplete="email" value={email} onChange={(e) => setEmailValue(e.target.value)} required />
          </label>
          <p className="dim small">Enviamos um código de 6 dígitos para esse endereço. Digite o código para vincular.</p>
          {error && <div className="form-error">{error}</div>}
          <div className="modal-actions">
            <div className="spacer" />
            <button type="button" className="btn ghost" onClick={cancel}>
              Cancelar
            </button>
            <button className="btn primary" disabled={busy || !email.trim()}>
              {busy && <LoaderCircle size={16} className="spin" />}
              Enviar código
            </button>
          </div>
        </form>
      )}
      {step === 'code' && (
        <form onSubmit={(e) => void confirm(e)}>
          <label className="field">
            <span>Código enviado para {email.trim()}</span>
            <input
              autoFocus
              inputMode="numeric"
              autoComplete="one-time-code"
              className="email-code-input"
              maxLength={6}
              placeholder="000000"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              required
            />
          </label>
          <button type="button" className="link-button small" disabled={busy} onClick={() => void sendCode()}>
            Reenviar código
          </button>
          {error && <div className="form-error">{error}</div>}
          <div className="modal-actions">
            <button type="button" className="btn ghost sm" onClick={() => setStep('email')}>
              Trocar e-mail
            </button>
            <div className="spacer" />
            <button type="button" className="btn ghost" onClick={cancel}>
              Cancelar
            </button>
            <button className="btn primary" disabled={busy || code.length !== 6}>
              {busy && <LoaderCircle size={16} className="spin" />}
              Confirmar
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

function PasswordForm({ onChanged }: { onChanged: () => void }) {
  // A6: conta criada pelo Google/GitHub define a primeira senha sem informar a atual.
  const hasPassword = useApp((s) => s.account.hasPassword);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setDone(null);
    if (next !== confirm) {
      setError('A confirmação não é igual à nova senha.');
      return;
    }
    setBusy(true);
    try {
      const ended = await changePassword(current, next);
      onChanged();
      setCurrent('');
      setNext('');
      setConfirm('');
      const what = hasPassword ? 'Senha trocada.' : 'Senha definida. Agora você também entra com usuário e senha.';
      setDone(ended > 0 ? `${what} ${ended === 1 ? '1 outra sessão foi encerrada' : `${ended} outras sessões foram encerradas`}.` : what);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="account-section" onSubmit={(e) => void submit(e)}>
      <h3>{hasPassword ? 'Trocar senha' : 'Definir senha'}</h3>
      <p className="dim small">
        {hasPassword
          ? 'Ao trocar, as outras sessões abertas são encerradas. Esta continua conectada.'
          : 'Sua conta entra pelo Google ou GitHub e ainda não tem senha. Com uma senha, você também entra com o nome de usuário. As outras sessões abertas são encerradas; esta continua conectada.'}
      </p>
      {hasPassword && (
        <label className="field">
          <span>Senha atual</span>
          <input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
        </label>
      )}
      <div className="account-row">
        <label className="field">
          <span>Nova senha</span>
          <input type="password" autoComplete="new-password" minLength={6} value={next} onChange={(e) => setNext(e.target.value)} required />
        </label>
        <label className="field">
          <span>Confirmar nova senha</span>
          <input type="password" autoComplete="new-password" minLength={6} value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
        </label>
      </div>
      {error && <div className="form-error">{error}</div>}
      {done && <p className="small account-ok">{done}</p>}
      <div className="modal-actions">
        <div className="spacer" />
        <button className="btn primary" disabled={busy || (hasPassword && !current) || next.length < 6}>
          {busy && <LoaderCircle size={16} className="spin" />}
          {hasPassword ? 'Trocar senha' : 'Definir senha'}
        </button>
      </div>
    </form>
  );
}

/** A6: contas do Google/GitHub conectadas. Com uma conectada, dá para entrar por ela. */
function ConnectionsSection() {
  const providers = useOAuth((s) => s.providers);
  const linked = useOAuth((s) => s.linked);
  const waiting = useOAuth((s) => s.waiting);
  const [busy, setBusy] = useState<OAuthProvider | null>(null);

  useEffect(() => {
    void loadLinkedAccounts().catch((err) => toast(errorMessage(err)));
  }, []);

  // Só aparece se o servidor tiver o Google ou o GitHub configurado (ou se já houver conta conectada).
  const shown = [...new Set([...(providers ?? []), ...(linked ?? []).map((a) => a.provider)])];
  if (!linked || !shown.length) return null;

  async function connect(p: OAuthProvider) {
    setBusy(p);
    try {
      await startOAuth(p, 'link');
      if (useOAuth.getState().waiting) setBusy(null);
    } catch (err) {
      toast(errorMessage(err));
      setBusy(null);
    }
  }

  async function disconnect(p: OAuthProvider) {
    setBusy(p);
    try {
      await unlinkAccount(p);
      toast(`${OAUTH_NAMES[p]} desconectado.`);
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="account-section">
      <h3>Contas conectadas</h3>
      <p className="dim small">Conecte o Google ou o GitHub para entrar com um clique, sem digitar a senha.</p>
      {waiting && (
        <p className="small account-warn">
          <LoaderCircle size={14} className="spin" /> Continue no navegador para conectar o {OAUTH_NAMES[waiting]}.
        </p>
      )}
      <ul className="oauth-linked">
        {shown.map((p) => {
          const account = linked.find((a) => a.provider === p);
          return (
            <li key={p}>
              <span className={cls('oauth-linked-icon', p)}>
                <OAuthIcon provider={p} size={20} />
              </span>
              <span className="oauth-linked-info">
                <strong>{OAUTH_NAMES[p]}</strong>
                <span className="dim small">{account ? `${account.label} · conectado em ${formatDateTime(account.createdAt)}` : 'Não conectado'}</span>
              </span>
              {account ? (
                <button className="btn ghost sm" disabled={!!busy} onClick={() => void disconnect(p)}>
                  {busy === p && <LoaderCircle size={14} className="spin" />}
                  Desconectar
                </button>
              ) : (
                providers?.includes(p) &&
                oauthAvailable() && (
                  <button className="btn sm" disabled={!!busy || !!waiting} onClick={() => void connect(p)}>
                    {busy === p && <LoaderCircle size={14} className="spin" />}
                    Conectar
                  </button>
                )
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Sessions({ rev }: { rev: number }) {
  const [list, setList] = useState<SessionInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    try {
      setList((await listSessions()).sort((a, b) => Number(b.current) - Number(a.current)));
    } catch (err) {
      setError(errorMessage(err));
    }
  }
  useEffect(() => {
    void load();
  }, [rev]);

  const others = list?.filter((s) => !s.current) ?? [];

  return (
    <section className="account-section">
      <h3>Aparelhos conectados</h3>
      <p className="dim small">Cada navegador ou aparelho onde você entrou. Encerre os que não reconhece.</p>
      {error && <div className="form-error">{error}</div>}
      {!list && !error && <LoaderCircle size={20} className="spin dim" />}
      <ul className="session-list">
        {list?.map((s) => (
          <li key={s.id} className={cls('session', s.current && 'current')}>
            <span className="session-icon">
              {s.tv ? <Tv size={20} /> : /Android|iOS/.test(s.device) ? <Smartphone size={20} /> : <Monitor size={20} />}
            </span>
            <span className="session-info">
              <strong>
                {s.device}
                {s.current && <span className="session-badge">Este aparelho</span>}
              </strong>
              <span className="dim small">
                {s.ip ? `IP ${s.ip} · ` : ''}
                {s.current ? 'Ativo agora' : `Último uso: ${formatDateTime(s.lastSeenAt)}`} · Entrou: {formatDateTime(s.createdAt)}
              </span>
            </span>
            {!s.current && (
              <button
                className="btn ghost sm"
                onClick={() =>
                  void endSession(s.id)
                    .then(() => setList((l) => l?.filter((x) => x.id !== s.id) ?? null))
                    .catch((err) => toast(errorMessage(err)))
                }
              >
                Encerrar
              </button>
            )}
          </li>
        ))}
      </ul>
      {others.length > 0 && (
        <button
          className="btn ghost danger-text"
          onClick={() =>
            void endOtherSessions()
              .then(() => {
                toast('As outras sessões foram encerradas.');
                return load();
              })
              .catch((err) => toast(errorMessage(err)))
          }
        >
          <LogOut size={16} /> Encerrar todas as outras sessões
        </button>
      )}
      <button className="btn ghost" onClick={() => openModal({ type: 'linkTv' })}>
        <Tv size={16} /> Conectar uma TV
      </button>
    </section>
  );
}
