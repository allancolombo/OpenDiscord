import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import { can, Perm, useAccess } from '../permissions';
import { toast } from '../state';
import type { Channel, ServerDetails } from '../types';
import { errorMessage, formatDateTime } from '../util';

interface DealSettings {
  available: boolean;
  feed: null | { channelId: string; enabled: boolean; minCut: number; lastCheckAt: number | null; lastError: string | null; nextCheckAt: number };
}

interface Deal {
  id: number; source: string; shop: string; title: string; priceCents: number; regularCents: number; cut: number;
  voucher: string | null; expiresAt: number | null; url: string; image: string | null; firstSeenAt: number;
}
interface DealList { minCut: number; updatedAt: number | null; deals: Deal[] }

const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const REFRESH_MS = 5 * 60_000;

/** O canal de promoções: as ofertas atuais, iguais para todos os servidores que ligaram a opção. */
export function GameDealsList({ channelId }: { channelId: string }) {
  const [list, setList] = useState<DealList | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    const load = () => api<DealList>(`/channels/${channelId}/game-deals`).then(
      (value) => { if (alive) { setList(value); setError(''); } },
      (err) => { if (alive) setError(errorMessage(err)); },
    );
    void load();
    const timer = window.setInterval(() => { if (!document.hidden) void load(); }, REFRESH_MS);
    return () => { alive = false; window.clearInterval(timer); };
  }, [channelId]);

  return <div className="messages deals">
    {!list ? <p className={error ? 'form-error' : 'dim'} role={error ? 'alert' : 'status'}>{error || 'Carregando promoções…'}</p> : <>
      <p className="small dim">
        Descontos a partir de {list.minCut}% na Steam, Nuuvem e Epic Games.{list.updatedAt ? ` Última atualização: ${formatDateTime(list.updatedAt)}.` : ''} Fonte: <a href="https://isthereanydeal.com/" target="_blank" rel="noreferrer">IsThereAnyDeal</a>. Confira o preço e a ativação na loja.
      </p>
      {!list.deals.length && <p className="dim" role="status">{list.updatedAt ? 'Nenhuma promoção com esse desconto agora.' : 'As promoções aparecem aqui depois da primeira consulta às lojas.'}</p>}
      <ul className="deals-grid">
        {list.deals.map((d) => <li key={d.id}>
          <a className="deal-card" href={d.url} target="_blank" rel="noopener noreferrer nofollow">
            <span className="deal-art">
              {d.image && <img src={d.image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.style.display = 'none'; }} />}
              <span className="deal-cut">−{d.cut}%</span>
            </span>
            <span className="deal-info">
              <strong className="deal-title">{d.title}</strong>
              <span className="small dim">{d.shop}</span>
              <span className="deal-price"><s className="dim">{brl.format(d.regularCents / 100)}</s> <b>{d.priceCents === 0 ? 'Grátis' : brl.format(d.priceCents / 100)}</b></span>
              {d.voucher && <span className="small">Cupom: <b>{d.voucher}</b></span>}
              {d.expiresAt && <span className="small dim">Até {formatDateTime(d.expiresAt)}</span>}
            </span>
          </a>
        </li>)}
      </ul>
    </>}
  </div>;
}

export function GameDealsTab({ details }: { details: ServerDetails }) {
  const access = useAccess(details.server.id);
  const [settings, setSettings] = useState<DealSettings | null>(null);
  const [channelId, setChannelId] = useState('');
  const [created, setCreated] = useState<Channel | null>(null);
  const [enabled, setEnabled] = useState(true);
  const [minCut, setMinCut] = useState(50);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const path = `/servers/${details.server.id}/game-deals`;
  const channels = details.channels.filter((c) => c.type === 'text');
  if (created && !channels.some((c) => c.id === created.id)) channels.push(created);

  useEffect(() => {
    let alive = true;
    setSettings(null);
    setCreated(null);
    setError('');
    api<DealSettings>(path).then((value) => {
      if (!alive) return;
      setSettings(value);
      setChannelId(value.feed?.channelId ?? '');
      setEnabled(value.feed?.enabled ?? true);
      setMinCut(value.feed?.minCut ?? 50);
    }).catch((err) => { if (alive) setError(errorMessage(err)); });
    return () => { alive = false; };
  }, [path]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      let destination = channelId;
      if (!destination) {
        // Usa a criação normal: limite de canais, permissões e atualização em tempo real.
        const channel = await api<Channel>(`/servers/${details.server.id}/channels`, {
          method: 'POST', body: { name: 'promoções', type: 'text' },
        });
        setCreated(channel);
        destination = channel.id;
        setChannelId(destination);
      }
      setSettings(await api<DealSettings>(path, { method: 'PUT', body: { channelId: destination, enabled, minCut } }));
      toast(!settings?.available ? 'Canal salvo. Aguardando a configuração da integração.' : enabled ? 'Promoções ativadas. Abra o canal para ver as ofertas.' : 'Promoções pausadas.');
    } catch (err) { setError(errorMessage(err)); }
    finally { setBusy(false); }
  }

  async function check() {
    setBusy(true);
    setError('');
    try {
      const result = await api<DealSettings & { added: number }>(`${path}/check`, { method: 'POST' });
      setSettings(result);
      toast(result.added ? `Promoções atualizadas: ${result.added} oferta(s) nova(s).` : 'Promoções atualizadas. Nenhuma oferta nova.');
    } catch (err) {
      setError(errorMessage(err));
      // Atualiza também o diagnóstico persistido quando a API externa falha.
      try { setSettings(await api<DealSettings>(path)); } catch { /* mantém o erro original */ }
    } finally { setBusy(false); }
  }

  const dirty = !settings?.feed || settings.feed.channelId !== channelId || settings.feed.enabled !== enabled || settings.feed.minCut !== minCut;
  return <section className="webhooks-tab">
    <h3>Promoções de jogos</h3>
    <p className="modal-text">Ofertas da Steam, Nuuvem e Epic Games, com preços em reais e links para comprar. Fonte: <a href="https://isthereanydeal.com/" target="_blank" rel="noreferrer">IsThereAnyDeal</a>.</p>
    <p className="small dim">A lista é a mesma para todos os servidores e se atualiza a cada hora. O canal mostra só as ofertas: não recebe mensagens, não notifica e não fica como não lido. As mensagens que já estavam nele ficam guardadas e voltam a aparecer se você desligar a opção.</p>
    {error && <p className="form-error" role="alert">{error}</p>}
    {!settings ? <p role="status">{error ? 'Não foi possível carregar as configurações.' : 'Carregando promoções…'}</p> : <>
      {!settings.available && <p role="status" className="form-error">A integração ainda precisa ser configurada pela administração do app. Você pode salvar o canal agora; as consultas começarão quando a integração estiver disponível.</p>}
      <form className="webhook-form" onSubmit={(e) => void save(e)}>
        <label className="field"><span>Canal de promoções</span>
          <select value={channelId} onChange={(e) => setChannelId(e.target.value)} disabled={busy} required={!can(access, Perm.MANAGE_CHANNELS)}>
            <option value="">{can(access, Perm.MANAGE_CHANNELS) ? 'Criar #promoções' : 'Selecione um canal'}</option>
            {channels.map((c) => <option key={c.id} value={c.id}>#{c.name}</option>)}
          </select>
        </label>
        <label className="field"><span>Desconto mínimo (%)</span>
          <input type="number" min={0} max={100} step={1} required value={minCut} onChange={(e) => setMinCut(e.target.valueAsNumber)} disabled={busy} />
        </label>
        <label><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} disabled={busy} /> Mostrar promoções neste canal</label>
        <button className="btn primary" disabled={busy || (!channelId && !can(access, Perm.MANAGE_CHANNELS))}>{busy ? 'Aguarde…' : 'Salvar promoções'}</button>
      </form>
      {settings.feed && <div className="small dim" role="status">
        <p>{settings.feed.enabled ? 'Promoções ativadas.' : 'Promoções pausadas.'} {settings.feed.lastCheckAt ? `Última consulta: ${formatDateTime(settings.feed.lastCheckAt)}.` : 'Nenhuma consulta concluída.'}</p>
        {settings.feed.lastError && <p className="form-error">{settings.feed.lastError}</p>}
      </div>}
      <button className="btn ghost" disabled={busy || !settings.available || !settings.feed?.enabled || dirty} onClick={() => void check()}>Consultar agora</button>
      {dirty && settings.feed && <p className="small dim">Salve as alterações antes de consultar.</p>}
    </>}
  </section>;
}
