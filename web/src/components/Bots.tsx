/**
 * B2: bots. "Meus bots" (criar aplicações, ver o token, montar o link para adicionar) e a tela
 * "Adicionar bot" que o link abre, onde quem gerencia um servidor escolhe o servidor e as permissões.
 */
import { useEffect, useRef, useState } from 'react';
import { Bot, Check, Copy, ImagePlus, KeyRound, Link2, LoaderCircle, Trash2 } from 'lucide-react';
import { api } from '../api';
import { selectServer } from '../actions';
import { botInviteLink, DEFAULT_BOT_PERMISSIONS, loadBotAccess, useBotAccess } from '../botLinks';
import { ALL_PERMISSIONS, PERMISSION_GROUPS } from '../permissions';
import { closeModal, toast } from '../state';
import type { ServerSummary, User } from '../types';
import { cls, errorMessage } from '../util';
import { Avatar } from './Avatar';
import { BotAccessRequest, BotGuide } from './BotAccess';
import { Modal } from './Modals';

interface Application {
  id: string;
  name: string;
  description: string;
  public: boolean;
  createdAt: number;
  bot: User;
  serverCount: number;
}
type WithToken = Application & { token: string };

interface AuthorizeInfo {
  application: { id: string; name: string; description: string; bot: User; owner: User | null };
  servers: (ServerSummary & { botIsMember: boolean; myPermissions: number })[];
}

/** Marquinha "BOT" ao lado do nome ("OFICIAL" no perfil do próprio Concord). */
export function BotTag({ user }: { user: Pick<User, 'bot' | 'official'> | null | undefined }) {
  if (!user?.bot) return null;
  if (user.official) {
    return (
      <span className="bot-badge official" title="Perfil oficial do Concord">
        <Check size={9} strokeWidth={4} aria-hidden /> OFICIAL
      </span>
    );
  }
  return (
    <span className="bot-badge" title="Bot: conta automática de uma aplicação">
      BOT
    </span>
  );
}

/** Lista de permissões para marcar. `allowed` limita ao que quem escolhe pode conceder. */
function PermissionPicker({
  value,
  onChange,
  allowed = ALL_PERMISSIONS,
  disabled,
}: {
  value: number;
  onChange: (next: number) => void;
  allowed?: number;
  disabled?: boolean;
}) {
  return (
    <div className="bot-perms">
      {PERMISSION_GROUPS.map((group) => (
        <div key={group.title} className="perm-group">
          <h4>{group.title}</h4>
          {group.items.map((item) => {
            const on = (value & item.flag) === item.flag;
            const grantable = (allowed & item.flag) === item.flag;
            return (
              <label key={item.flag} className={cls('switch-row', (disabled || !grantable) && 'locked')}>
                <input
                  type="checkbox"
                  checked={on && grantable}
                  disabled={disabled || !grantable}
                  onChange={(e) => onChange(e.target.checked ? value | item.flag : value & ~item.flag)}
                />
                <span>
                  <strong>{item.label}</strong>
                  <small>{grantable ? item.detail : 'Você não tem esta permissão no servidor escolhido.'}</small>
                </span>
              </label>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function copy(text: string, what: string) {
  void navigator.clipboard
    .writeText(text)
    .then(() => toast(`${what} copiado.`))
    .catch(() => toast(`Selecione e copie o ${what.toLowerCase()} manualmente.`));
}

// ---------------------------------------------------------------------------
// Meus bots
// ---------------------------------------------------------------------------

export function DeveloperModal() {
  const [apps, setApps] = useState<Application[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [secret, setSecret] = useState<WithToken | null>(null);
  const [linkFor, setLinkFor] = useState<string | null>(null);
  const [linkPerms, setLinkPerms] = useState(DEFAULT_BOT_PERMISSIONS);
  const [pendingDelete, setPendingDelete] = useState<Application | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const avatarFor = useRef<string | null>(null);
  // Criar bots só depois que a administração aprova o pedido (atualiza em tempo real).
  const access = useBotAccess((s) => s.access);

  useEffect(() => {
    let alive = true;
    loadBotAccess().catch((err) => alive && setError(errorMessage(err)));
    api<Application[]>('/applications')
      .then((rows) => alive && setApps(rows))
      .catch((err) => alive && setError(errorMessage(err)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, []);

  const replace = (app: Application) => setApps((rows) => rows.map((r) => (r.id === app.id ? app : r)));

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const create = () =>
    run(async () => {
      const made = await api<WithToken>('/applications', { method: 'POST', body: { name, description } });
      const { token: _token, ...app } = made;
      setApps((rows) => [...rows, app]);
      setSecret(made);
      setName('');
      setDescription('');
    });

  const resetToken = (app: Application) =>
    run(async () => {
      const made = await api<WithToken>(`/applications/${app.id}/token`, { method: 'POST' });
      const { token: _token, ...rest } = made;
      replace(rest);
      setSecret(made);
    });

  const remove = (app: Application) =>
    run(async () => {
      await api(`/applications/${app.id}`, { method: 'DELETE' });
      setApps((rows) => rows.filter((r) => r.id !== app.id));
      setSecret((s) => (s?.id === app.id ? null : s));
      setPendingDelete(null);
      toast(`${app.name} foi apagado.`);
    });

  const uploadAvatar = (file: File) =>
    run(async () => {
      const id = avatarFor.current;
      if (!id) return;
      replace(await api<Application>(`/applications/${id}/avatar`, { method: 'PUT', file }));
    });

  return (
    <Modal title="Meus bots" subtitle="Crie bots para os seus servidores. Cada bot entra como membro e usa a mesma API do app." wide>
      <section className="bots-tab">
        {!access ? (
          !error && <p role="status">Carregando…</p>
        ) : access.status !== 'approved' ? (
          <BotAccessRequest access={access} />
        ) : (
        <form
          className="webhook-form"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <label className="field">
            <span>Nome do bot</span>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={32} placeholder="ex.: Lorito" required disabled={busy} />
          </label>
          <label className="field">
            <span>Descrição (opcional)</span>
            <input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={400} disabled={busy} />
          </label>
          <button className="btn primary" disabled={busy || name.trim().length < 2}>
            {busy && <LoaderCircle size={16} className="spin" />} Criar bot
          </button>
        </form>
        )}
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}

        {secret && (
          <div className="webhook-secret" role="status">
            <strong>Token de {secret.name}</strong>
            <p>
              Copie agora: ele não aparece de novo. Quem tiver o token controla o bot; se vazar, gere outro. Use no cabeçalho{' '}
              <code>Authorization: Bot &lt;token&gt;</code>.
            </p>
            <input aria-label="Token do bot" readOnly value={secret.token} onFocus={(e) => e.target.select()} />
            <div className="webhook-actions">
              <button className="btn" onClick={() => copy(secret.token, 'Token')}>
                <Copy size={14} /> Copiar token
              </button>
              <button className="btn ghost" onClick={() => setSecret(null)}>
                Ocultar
              </button>
            </div>
          </div>
        )}

        {pendingDelete && (
          <div className="webhook-secret" role="alert">
            <strong>Apagar {pendingDelete.name}?</strong>
            <p>O bot sai de todos os servidores e o token para de funcionar. As mensagens já enviadas ficam como "Bot excluído".</p>
            <div className="webhook-actions">
              <button className="btn danger" disabled={busy} onClick={() => void remove(pendingDelete)}>
                Apagar bot
              </button>
              <button className="btn ghost" disabled={busy} onClick={() => setPendingDelete(null)}>
                Cancelar
              </button>
            </div>
          </div>
        )}

        <input
          ref={fileInput}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void uploadAvatar(file);
          }}
        />

        {access?.status === 'approved' && !loading && <BotGuide open={apps.length === 0} />}

        {loading ? (
          <p role="status">Carregando bots…</p>
        ) : apps.length === 0 ? (
          access?.status === 'approved' && <p className="dim">Você ainda não criou nenhum bot.</p>
        ) : (
          <ul className="webhook-list bot-list">
            {apps.map((app) => (
              <li key={app.id}>
                <div className="bot-row">
                  <Avatar user={app.bot} size={40} />
                  <div>
                    <strong>{app.name}</strong> <BotTag user={app.bot} />
                    <p className="small dim">
                      @{app.bot.username} · {app.serverCount === 1 ? 'em 1 servidor' : `em ${app.serverCount} servidores`}
                    </p>
                  </div>
                </div>
                <div className="webhook-actions">
                  <button
                    className="btn ghost sm"
                    disabled={busy}
                    onClick={() => {
                      setLinkFor(linkFor === app.id ? null : app.id);
                      setLinkPerms(DEFAULT_BOT_PERMISSIONS);
                    }}
                  >
                    <Link2 size={14} /> Link para adicionar
                  </button>
                  <button
                    className="btn ghost sm"
                    disabled={busy}
                    onClick={() => {
                      avatarFor.current = app.id;
                      fileInput.current?.click();
                    }}
                  >
                    <ImagePlus size={14} /> Foto
                  </button>
                  <button className="btn ghost sm" disabled={busy} onClick={() => void resetToken(app)}>
                    <KeyRound size={14} /> Gerar novo token
                  </button>
                  <button className="btn danger sm" disabled={busy} onClick={() => setPendingDelete(app)}>
                    <Trash2 size={14} /> Apagar
                  </button>
                </div>
                {linkFor === app.id && (
                  <div className="bot-link">
                    <p className="small dim">Escolha o que o bot pode fazer. Quem abrir o link escolhe o servidor e pode tirar permissões.</p>
                    <PermissionPicker value={linkPerms} onChange={setLinkPerms} />
                    <input aria-label="Link para adicionar o bot" readOnly value={botInviteLink(app.id, linkPerms)} onFocus={(e) => e.target.select()} />
                    <div className="webhook-actions">
                      <button className="btn" onClick={() => copy(botInviteLink(app.id, linkPerms), 'Link')}>
                        <Copy size={14} /> Copiar link
                      </button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Adicionar bot a um servidor
// ---------------------------------------------------------------------------

export function AddBotModal({
  applicationId,
  permissions,
  serverId: wanted,
}: {
  applicationId: string;
  permissions: number;
  /** já escolhe este servidor (menu do servidor › "Adicionar o Lorito") */
  serverId?: string;
}) {
  const [info, setInfo] = useState<AuthorizeInfo | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [serverId, setServerId] = useState('');
  const [perms, setPerms] = useState(permissions);

  useEffect(() => {
    let alive = true;
    api<AuthorizeInfo>(`/applications/${encodeURIComponent(applicationId)}/authorize`)
      .then((data) => {
        if (!alive) return;
        setInfo(data);
        const free = data.servers.filter((s) => !s.botIsMember);
        setServerId((free.find((s) => s.id === wanted) ?? free[0])?.id ?? '');
      })
      .catch((err) => alive && setError(errorMessage(err)));
    return () => {
      alive = false;
    };
  }, [applicationId, wanted]);

  const server = info?.servers.find((s) => s.id === serverId);
  const allowed = server?.myPermissions ?? 0;

  async function submit() {
    if (!server) return;
    setBusy(true);
    setError('');
    try {
      await api(`/applications/${encodeURIComponent(applicationId)}/authorize`, {
        method: 'POST',
        body: { serverId: server.id, permissions: perms & allowed },
      });
      toast(`${info!.application.name} entrou em ${server.name}.`);
      closeModal();
      void selectServer(server.id);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  const app = info?.application;
  const free = info?.servers.filter((s) => !s.botIsMember) ?? [];
  return (
    <Modal title="Adicionar bot" subtitle="O bot entra no servidor como membro, com um cargo próprio com as permissões abaixo.">
      {!info && !error && (
        <p role="status">
          <LoaderCircle size={16} className="spin" /> Carregando…
        </p>
      )}
      {app && (
        <div className="bot-row bot-authorize-head">
          <Avatar user={app.bot} size={56} />
          <div>
            <strong>{app.name}</strong> <BotTag user={app.bot} />
            <p className="small dim">
              @{app.bot.username}
              {app.owner ? ` · criado por ${app.owner.displayName}` : ''}
            </p>
            {app.description && <p className="small">{app.description}</p>}
          </div>
        </div>
      )}
      {info && free.length === 0 && (
        <p className="dim">
          <Bot size={16} /> Não há servidor onde você possa adicionar este bot: é preciso a permissão "Gerenciar servidor", e o
          bot não pode já estar lá.
        </p>
      )}
      {info && free.length > 0 && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <label className="field">
            <span>Servidor</span>
            <select className="select" value={serverId} onChange={(e) => setServerId(e.target.value)} disabled={busy}>
              {free.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <PermissionPicker value={perms} onChange={setPerms} allowed={allowed} disabled={busy} />
          {error && <div className="form-error">{error}</div>}
          <div className="modal-actions">
            <button type="button" className="btn ghost" onClick={closeModal}>
              Cancelar
            </button>
            <button className="btn primary" disabled={busy || !server}>
              {busy && <LoaderCircle size={16} className="spin" />} Adicionar
            </button>
          </div>
        </form>
      )}
      {error && !info && <div className="form-error">{error}</div>}
    </Modal>
  );
}
