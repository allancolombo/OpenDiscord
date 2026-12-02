import { useEffect, useState } from 'react';
import { api } from '../api';
import { can, Perm, useAccess } from '../permissions';
import { toast } from '../state';
import type { ServerDetails } from '../types';
import { errorMessage } from '../util';

interface Webhook {
  id: string;
  channelId: string;
  name: string;
  avatarUrl: string | null;
  createdAt: number;
}
type Secret = Webhook & { token: string };

export function WebhooksTab({ details }: { details: ServerDetails }) {
  const access = useAccess(details.server.id);
  const [items, setItems] = useState<Webhook[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const channels = details.channels.filter((c) => c.type === 'text');
  const [channelId, setChannelId] = useState(channels[0]?.id ?? '');
  const [name, setName] = useState('Integração');
  const [avatarUrl, setAvatarUrl] = useState('');
  const [secret, setSecret] = useState<Secret | null>(null);
  const [pending, setPending] = useState<{ item: Webhook; action: 'rotate' | 'revoke' } | null>(null);
  const url = secret ? `${location.origin}/api/webhooks/${secret.id}/${secret.token}` : '';

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setSecret(null);
    api<Webhook[]>(`/servers/${details.server.id}/webhooks`)
      .then((rows) => { if (alive) { setItems(rows); setError(''); } })
      .catch((err) => { if (alive) setError(errorMessage(err)); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [details.server.id]);

  async function create() {
    setBusy(true);
    setError('');
    try {
      const made = await api<Secret>(`/channels/${channelId}/webhooks`, {
        method: 'POST', body: { name, avatarUrl: avatarUrl.trim() || null },
      });
      // Não mantém o token na lista nem no armazenamento do navegador.
      const { token: _token, ...metadata } = made;
      setItems((rows) => [...rows, metadata]);
      setSecret(made);
    } catch (err) { setError(errorMessage(err)); }
    finally { setBusy(false); }
  }

  async function rotate(item: Webhook) {
    setBusy(true);
    setError('');
    try { setSecret(await api<Secret>(`/webhooks/${item.id}`, { method: 'PATCH' })); }
    catch (err) { setError(errorMessage(err)); }
    finally { setBusy(false); }
  }

  async function revoke(item: Webhook) {
    setBusy(true);
    setError('');
    try {
      await api(`/webhooks/${item.id}`, { method: 'DELETE' });
      setItems((rows) => rows.filter((row) => row.id !== item.id));
      setSecret((s) => s?.id === item.id ? null : s);
      toast('Webhook revogado.');
    } catch (err) { setError(errorMessage(err)); }
    finally { setBusy(false); }
  }

  if (!can(access, Perm.MANAGE_SERVER)) return <p>Você não tem permissão para gerenciar webhooks.</p>;
  return (
    <section className="webhooks-tab">
      <h3>Webhooks de entrada</h3>
      <p className="dim">Receba mensagens de outros sistemas em um canal de texto. Cada endereço secreto permite publicar sem entrar na conta.</p>
      <form onSubmit={(e) => { e.preventDefault(); void create(); }} className="webhook-form">
        <label className="field"><span>Canal</span>
          <select className="select" value={channelId} onChange={(e) => setChannelId(e.target.value)} required disabled={busy || loading}>
            {channels.map((c) => <option key={c.id} value={c.id}>#{c.name}</option>)}
          </select>
        </label>
        <label className="field"><span>Nome do webhook</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required disabled={busy || loading} />
        </label>
        <label className="field"><span>Avatar HTTPS (opcional)</span>
          <input type="url" value={avatarUrl} onChange={(e) => setAvatarUrl(e.target.value)} placeholder="https://exemplo.com/avatar.png" maxLength={2048} disabled={busy || loading} />
        </label>
        <button className="btn primary" disabled={busy || loading || !channelId || !name.trim()}>Criar webhook</button>
      </form>
      {error && <p role="alert" className="form-error">{error}</p>}
      {pending && <div className="webhook-secret" role="alert">
        <strong>{pending.action === 'rotate' ? 'Renovar endereço' : 'Revogar webhook'}: {pending.item.name}?</strong>
        <p>O endereço atual deixará de funcionar. As mensagens já enviadas serão mantidas.</p>
        <div className="webhook-actions">
          <button className="btn danger" disabled={busy} onClick={() => {
            const operation = pending.action === 'rotate' ? rotate(pending.item) : revoke(pending.item);
            void operation.then(() => setPending(null));
          }}>Confirmar {pending.action === 'rotate' ? 'renovação' : 'revogação'}</button>
          <button className="btn ghost" disabled={busy} onClick={() => setPending(null)}>Cancelar</button>
        </div>
      </div>}
      {secret && <div className="webhook-secret" role="status">
        <strong>Endereço secreto de {secret.name}</strong>
        <p>Copie agora: ele não será exibido novamente ao fechar esta tela. Para obter outro, use Renovar endereço.</p>
        <input aria-label="Endereço secreto do webhook" readOnly value={url} onFocus={(e) => e.target.select()} />
        <div className="webhook-actions">
          <button className="btn" onClick={() => void navigator.clipboard.writeText(url).then(() => toast('Endereço copiado.')).catch(() => toast('Selecione e copie o endereço manualmente.'))}>Copiar endereço</button>
          <button className="btn ghost" onClick={() => setSecret(null)}>Ocultar endereço</button>
        </div>
      </div>}
      <p className="small dim">Envie um POST com JSON: <code>{'{"content":"Sua mensagem"}'}</code>. Opcionalmente inclua <code>username</code> e <code>avatar_url</code>. Até 2000 caracteres; menções não notificam.</p>
      {loading ? <p role="status">Carregando webhooks…</p> : items.length === 0 ? <p>Nenhum webhook criado.</p> : (
        <ul className="webhook-list">{items.map((item) => <li key={item.id}>
          <div><strong>{item.name}</strong><p className="small dim">#{channels.find((c) => c.id === item.channelId)?.name ?? 'canal'}</p></div>
          <div className="webhook-actions">
            <button className="btn ghost sm" disabled={busy} onClick={() => setPending({ item, action: 'rotate' })}>Renovar endereço</button>
            <button className="btn danger sm" disabled={busy} onClick={() => setPending({ item, action: 'revoke' })}>Revogar</button>
          </div>
        </li>)}</ul>
      )}
    </section>
  );
}
