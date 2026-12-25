import { useEffect, useState, type FormEvent } from 'react';
import { KeyRound, ShieldCheck } from 'lucide-react';
import { api } from '../api';
import { useApp } from '../state';
import { errorMessage, formatDateTime } from '../util';

interface IntegrationStatus {
  vaultReady: boolean; configured: boolean; source: 'database' | 'environment' | 'none';
  updatedAt: number | null; validatedAt: number | null;
  events: { action: string; created_at: number }[];
}
const eventNames: Record<string, string> = {
  save: 'Chave cadastrada ou substituída', remove: 'Chave removida', import: 'Chave importada da configuração do servidor',
  test: 'Conexão validada', 'test-failed': 'Falha no teste de conexão', 'rotate-encryption': 'Criptografia atualizada',
};
const path = '/admin/integrations/itad';

export function AdminIntegrationsPanel() {
  const hasPassword = useApp((s) => s.account.hasPassword);
  const [status, setStatus] = useState<IntegrationStatus | null>(null);
  const [key, setKey] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [removing, setRemoving] = useState(false);

  useEffect(() => {
    let alive = true;
    api<IntegrationStatus>(path).then((data) => { if (alive) setStatus(data); }).catch((err) => { if (alive) setError(errorMessage(err)); });
    return () => { alive = false; };
  }, []);

  async function perform(action: 'save' | 'test' | 'remove') {
    setBusy(true);
    setError('');
    setNotice('');
    // Não retém valores em storage; o campo é apagado antes de aguardar a rede.
    const body = { password: password || undefined, ...(action === 'save' ? { key } : {}) };
    setPassword('');
    setKey('');
    try {
      const data = await api<IntegrationStatus>(action === 'test' ? `${path}/test` : path, {
        method: action === 'save' ? 'PUT' : action === 'remove' ? 'DELETE' : 'POST', body,
      });
      setStatus(data);
      setRemoving(false);
      setNotice(action === 'save' ? 'Chave validada e salva com criptografia. Já está disponível para as próximas consultas, sem reiniciar.'
        : action === 'test' ? 'Conexão com a IsThereAnyDeal validada com sucesso.' : 'Chave removida. As consultas de promoções foram desativadas.');
    } catch (err) { setError(errorMessage(err)); }
    finally { setBusy(false); }
  }
  function save(e: FormEvent) { e.preventDefault(); void perform('save'); }

  return <section className="webhooks-tab">
    <h3><KeyRound size={18} aria-hidden="true" /> Integrações</h3>
    <p className="modal-text">Gerencie as credenciais usadas pelo Concord. Esta configuração vale para todos os servidores e só aparece para a administração.</p>
    {error && <p className="form-error" role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!status ? <p role="status">{error ? 'Não foi possível carregar a integração.' : 'Carregando integrações…'}</p> : <>
      <h4>IsThereAnyDeal</h4>
      <p className="small dim">Promoções da Steam, Nuuvem e Epic Games.</p>
      <p role="status"><ShieldCheck size={16} aria-hidden="true" /> {status.configured ? status.source === 'database' ? 'Chave configurada · criptografada no banco' : 'Chave configurada no ambiente do servidor' : 'Nenhuma chave configurada'}</p>
      {status.updatedAt && <p className="small dim">Atualizada em {formatDateTime(status.updatedAt)}.</p>}
      {status.validatedAt && <p className="small dim">Última validação: {formatDateTime(status.validatedAt)}.</p>}
      {!status.vaultReady && <p className="form-error">O cofre precisa ser habilitado pela infraestrutura antes de receber novas chaves.</p>}
      <form className="webhook-form" onSubmit={save} autoComplete="off">
        <label className="field"><span>{status.configured ? 'Nova chave de API' : 'Chave de API'}</span>
          <input type="password" name="integration-key" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" spellCheck={false} maxLength={512} minLength={16} disabled={busy || !status.vaultReady} placeholder="Cole a chave da IsThereAnyDeal" />
        </label>
        {hasPassword ? <label className="field"><span>Confirme sua senha do Concord</span>
          <input type="password" name="confirm-password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" maxLength={128} disabled={busy || !status.vaultReady} />
        </label> : <p className="small dim">Para confirmar a operação, seu login pelo Google/GitHub deve ter sido realizado nos últimos cinco minutos. Se necessário, saia e entre novamente.</p>}
        <p className="small dim">A chave salva nunca será exibida novamente. Você pode substituí-la ou removê-la. Testes de conexão consultam a API sem publicar ofertas.</p>
        <div className="webhook-actions">
          <button className="btn primary" disabled={busy || !status.vaultReady || key.trim().length < 16 || (!!hasPassword && !password)}>{busy ? 'Aguarde…' : status.configured ? 'Validar e substituir chave' : 'Validar e salvar chave'}</button>
          <button type="button" className="btn ghost" disabled={busy || !status.vaultReady || !status.configured || (!!hasPassword && !password)} onClick={() => void perform('test')}>Testar conexão</button>
          <button type="button" className="btn danger" disabled={busy || !status.vaultReady || !status.configured} onClick={() => setRemoving(true)}>Remover chave</button>
        </div>
      </form>
      {removing && <div className="webhook-secret" role="alert">
        <strong>Remover a chave da IsThereAnyDeal?</strong>
        <p>As promoções de todos os servidores deixarão de ser consultadas até uma nova chave ser cadastrada. Confirme sua identidade no campo acima.</p>
        <div className="webhook-actions">
          <button className="btn danger" disabled={busy || (!!hasPassword && !password)} onClick={() => void perform('remove')}>Confirmar remoção</button>
          <button className="btn ghost" disabled={busy} onClick={() => setRemoving(false)}>Cancelar</button>
        </div>
      </div>}
      <p className="small dim">Até cinco operações sensíveis a cada 15 minutos.</p>
      {status.events.length > 0 && <>
        <h4>Atividade recente</h4>
        <ul>{status.events.map((event, index) => <li key={`${event.created_at}-${index}`} className="small dim">{eventNames[event.action] ?? event.action} · {formatDateTime(event.created_at)}</li>)}</ul>
      </>}
    </>}
  </section>;
}
