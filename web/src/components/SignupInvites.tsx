/**
 * Convites de cadastro (menu do perfil > Convites). Cada pessoa tem um saldo; o superadmin não tem
 * limite. O convite é um código (ou o link com ele) e pode ir por e-mail.
 */
import { useEffect, useState } from 'react';
import { Check, Copy, LoaderCircle, Mail, Ticket, X } from 'lucide-react';
import { api } from '../api';
import { Modal } from './Modals';
import { toast } from '../state';
import { cls, errorMessage } from '../util';

interface SignupInvite {
  id: string;
  code: string;
  link: string;
  email: string | null;
  createdAt: number;
  expiresAt: number;
  status: 'pending' | 'used' | 'expired' | 'canceled';
  usedAt: number | null;
  usedBy: { id: string; displayName: string | null; username: string | null } | null;
}

interface Summary {
  unlimited: boolean;
  quota: number;
  remaining: number | null;
  emailEnabled: boolean;
  invites: SignupInvite[];
}

const DAYS = [1, 7, 30] as const;
const fmt = (t: number) => new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });

const STATUS_LABEL: Record<SignupInvite['status'], string> = {
  pending: 'Pendente',
  used: 'Usado',
  expired: 'Vencido',
  canceled: 'Cancelado',
};

function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn ghost small"
      onClick={() =>
        void navigator.clipboard.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        })
      }
    >
      {done ? <Check size={14} /> : <Copy size={14} />} {label}
    </button>
  );
}

export function SignupInvitesModal() {
  const [data, setData] = useState<Summary | null>(null);
  const [days, setDays] = useState<(typeof DAYS)[number]>(7);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Summary>('/me/signup-invites')
      .then(setData)
      .catch((err) => setError(errorMessage(err)));
  }, []);

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<Summary>('/me/signup-invites', { method: 'POST', body: { days, email: email.trim() || undefined } });
      setData(r);
      toast(email.trim() ? `Convite enviado para ${email.trim()}.` : 'Convite gerado. Copie o código ou o link e mande para a pessoa.');
      setEmail('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function cancel(id: string) {
    try {
      setData(await api<Summary>(`/me/signup-invites/${id}`, { method: 'DELETE' }));
    } catch (err) {
      toast(errorMessage(err));
    }
  }

  const canCreate = !!data && (data.unlimited || (data.remaining ?? 0) > 0);

  return (
    <Modal title="Convites" subtitle="O cadastro no Concord é só por convite. Quem entrar pelo seu convite já vira seu amigo.">
      {!data ? (
        error ? <div className="form-error">{error}</div> : <LoaderCircle size={20} className="spin" />
      ) : (
        <div className="signup-invites">
          <div className="signup-invites-balance">
            <Ticket size={18} />
            {data.unlimited ? (
              <span>
                <strong>Convites ilimitados</strong> (administração)
              </span>
            ) : data.quota <= 0 ? (
              <span>Sua conta não pode convidar ninguém.</span>
            ) : (
              <span>
                <strong>{data.remaining}</strong> de {data.quota} convites disponíveis
              </span>
            )}
          </div>
          {!data.unlimited && data.quota > 0 && (
            <p className="dim small">Convites vencidos ou cancelados voltam para o saldo. Quem você convidar poderá convidar {Math.max(data.quota - 1, 0)} pessoa(s).</p>
          )}

          {canCreate && (
            <div className="signup-invites-new">
              <label className="field">
                <span>
                  E-mail da pessoa <em>(opcional)</em>
                </span>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="nome@exemplo.com"
                />
              </label>
              <p className="dim small">
                {data.emailEnabled ? 'Mandamos o convite por e-mail. ' : ''}Entrando pelo Google ou GitHub com esse e-mail, a pessoa não precisa digitar o código.
              </p>
              <div className="signup-invites-row">
                <span className="small dim">Validade</span>
                {DAYS.map((d) => (
                  <button key={d} type="button" className={cls('chip', days === d && 'active')} onClick={() => setDays(d)}>
                    {d === 1 ? '1 dia' : `${d} dias`}
                  </button>
                ))}
                <button type="button" className="btn primary" disabled={busy} onClick={() => void create()}>
                  {busy ? <LoaderCircle size={16} className="spin" /> : email.trim() ? <Mail size={16} /> : <Ticket size={16} />}
                  {email.trim() ? 'Enviar convite' : 'Gerar convite'}
                </button>
              </div>
            </div>
          )}
          {error && <div className="form-error">{error}</div>}

          <div className="signup-invites-list">
            {data.invites.length === 0 && <p className="dim small">Você ainda não gerou nenhum convite.</p>}
            {data.invites.map((i) => (
              <div key={i.id} className={cls('signup-invite', i.status)}>
                <div className="signup-invite-main">
                  <code className="signup-invite-code">{i.code}</code>
                  <span className={cls('signup-invite-status', i.status)}>{STATUS_LABEL[i.status]}</span>
                </div>
                <div className="small dim">
                  {i.email && <>Para {i.email} · </>}
                  {i.status === 'used' && i.usedBy
                    ? `Usado por ${i.usedBy.displayName ?? '?'} (@${i.usedBy.username ?? '?'}) em ${fmt(i.usedAt!)}`
                    : i.status === 'pending'
                      ? `Vale até ${fmt(i.expiresAt)}`
                      : i.status === 'expired'
                        ? `Venceu em ${fmt(i.expiresAt)}`
                        : 'Cancelado'}
                </div>
                {i.status === 'pending' && (
                  <div className="signup-invite-actions">
                    <CopyButton text={i.code} label="Código" />
                    <CopyButton text={i.link} label="Link" />
                    <button type="button" className="btn ghost small danger-text" onClick={() => void cancel(i.id)}>
                      <X size={14} /> Cancelar
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </Modal>
  );
}
