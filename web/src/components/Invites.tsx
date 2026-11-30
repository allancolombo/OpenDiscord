/**
 * S5: convites avançados. Formulário para gerar um convite com validade, limite de
 * usos e acesso temporário (no modal de convite) e a aba que lista e revoga convites.
 */
import { useEffect, useState } from 'react';
import { Check, Clock, Copy, LoaderCircle, Settings2, Trash, UserRoundX } from 'lucide-react';
import { createInvite, inviteLink, listInvites, revokeInvite } from '../actions';
import { toast } from '../state';
import type { Invite } from '../types';
import { errorMessage, formatDateTime } from '../util';
import { Avatar } from './Avatar';

export const INVITE_AGES: [number, string][] = [
  [1800, '30 minutos'],
  [3600, '1 hora'],
  [21600, '6 horas'],
  [43200, '12 horas'],
  [86400, '1 dia'],
  [604800, '7 dias'],
  [0, 'Nunca'],
];
export const INVITE_USES: [number, string][] = [
  [0, 'Sem limite'],
  [1, '1 uso'],
  [5, '5 usos'],
  [10, '10 usos'],
  [25, '25 usos'],
  [50, '50 usos'],
  [100, '100 usos'],
];

/** "expira em 3 h", "expira em 2 dias", "nunca expira". */
export function expiresText(expiresAt: number | null, now = Date.now()): string {
  if (!expiresAt) return 'nunca expira';
  const ms = expiresAt - now;
  if (ms <= 0) return 'expirado';
  const min = Math.ceil(ms / 60000);
  if (min < 60) return `expira em ${min} min`;
  const h = Math.round(min / 60);
  if (h < 48) return `expira em ${h} h`;
  return `expira em ${Math.round(h / 24)} dias`;
}

export const usesText = (i: Pick<Invite, 'uses' | 'maxUses'>) => (i.maxUses ? `${i.uses} de ${i.maxUses} usos` : `${i.uses} usos`);

/** Dentro do modal de convite: gerar um link com regras próprias. */
export function CustomInviteForm({ serverId }: { serverId: string }) {
  const [open, setOpen] = useState(false);
  const [maxAge, setMaxAge] = useState(604800);
  const [maxUses, setMaxUses] = useState(0);
  const [temporary, setTemporary] = useState(false);
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<Invite | null>(null);
  const [copied, setCopied] = useState(false);

  if (!open) {
    return (
      <button className="link-btn" onClick={() => setOpen(true)}>
        <Settings2 size={14} /> Criar um link com validade ou limite de usos
      </button>
    );
  }

  async function generate() {
    setBusy(true);
    try {
      setMade(await createInvite(serverId, { maxAge, maxUses, temporary }));
      setCopied(false);
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="custom-invite">
      <h4>Link personalizado</h4>
      <div className="account-row">
        <label className="field">
          <span>Expira depois de</span>
          <select className="select" value={maxAge} onChange={(e) => setMaxAge(Number(e.target.value))}>
            {INVITE_AGES.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Número máximo de usos</span>
          <select className="select" value={maxUses} onChange={(e) => setMaxUses(Number(e.target.value))}>
            {INVITE_USES.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="switch-row">
        <input type="checkbox" checked={temporary} onChange={(e) => setTemporary(e.target.checked)} />
        <span>
          <strong>Acesso temporário</strong>
          <small>Quem entrar por este link sai sozinho ao ficar offline, a não ser que receba um cargo.</small>
        </span>
      </label>
      {made && (
        <div className="field">
          <span>
            Novo link ({expiresText(made.expiresAt)}, {made.maxUses ? `até ${made.maxUses} usos` : 'sem limite de usos'}
            {made.temporary ? ', temporário' : ''})
          </span>
          <div className="copy-row">
            <input readOnly aria-label="Novo link de convite" value={inviteLink(made.code)} onFocus={(e) => e.target.select()} />
            <button
              className="btn primary"
              onClick={() =>
                void navigator.clipboard.writeText(inviteLink(made.code)).then(
                  () => setCopied(true),
                  () => toast('Não foi possível copiar. Selecione e copie manualmente.'),
                )
              }
            >
              {copied ? <Check size={16} /> : <Copy size={16} />}
              {copied ? 'Copiado' : 'Copiar'}
            </button>
          </div>
        </div>
      )}
      <div className="modal-actions">
        <div className="spacer" />
        <button className="btn primary" onClick={() => void generate()} disabled={busy}>
          {busy && <LoaderCircle size={16} className="spin" />}
          {made ? 'Gerar outro link' : 'Gerar link'}
        </button>
      </div>
    </div>
  );
}

/** Configurações do servidor → Convites: todos os convites ativos, com criador e usos. */
export function InvitesTab({ serverId }: { serverId: string }) {
  const [invites, setInvites] = useState<Invite[] | null>(null);
  // Confirmação na própria linha (as configurações já são um modal).
  const [confirming, setConfirming] = useState<string | null>(null);

  async function load() {
    try {
      setInvites(await listInvites(serverId));
    } catch (err) {
      toast(errorMessage(err));
    }
  }
  useEffect(() => {
    void load();
  }, [serverId]);

  if (!invites) {
    return (
      <div className="center-row">
        <LoaderCircle size={20} className="spin dim" />
      </div>
    );
  }
  return (
    <div className="settings-section invites-tab">
      <p className="dim">Convites ativos deste servidor. Convites vencidos ou que chegaram ao limite de usos somem da lista sozinhos.</p>
      <ul className="invite-list">
        {invites.map((i) => (
          <li key={i.code} className="invite-row">
            {i.creator ? <Avatar user={i.creator} size={28} /> : <span className="invite-avatar-empty" />}
            <div className="invite-main">
              <span className="mono invite-code">{i.code}</span>
              <small className="dim">
                {i.isDefault ? 'Convite padrão · ' : ''}
                por {i.creator?.displayName ?? 'conta excluída'} · {formatDateTime(i.createdAt)}
              </small>
            </div>
            <span className="invite-uses">{usesText(i)}</span>
            <span className="invite-exp dim">
              <Clock size={13} /> {expiresText(i.expiresAt)}
            </span>
            {i.temporary ? (
              <span className="invite-temp" title="Acesso temporário">
                <UserRoundX size={14} /> temporário
              </span>
            ) : (
              <span className="invite-temp" />
            )}
            <button
              className="icon-btn xs danger-hover"
              title="Revogar"
              aria-label={`Revogar convite ${i.code}`}
              onClick={() => setConfirming(i.code)}
            >
              <Trash size={15} />
            </button>
            {confirming === i.code && (
              <div className="inline-confirm">
                <span>
                  {i.isDefault
                    ? 'Revogar o convite padrão? Ele para de funcionar e um novo é criado.'
                    : 'Revogar este convite? Ele para de funcionar na hora.'}
                </span>
                <button className="btn ghost sm" onClick={() => setConfirming(null)}>
                  Cancelar
                </button>
                <button
                  className="btn danger sm"
                  onClick={() =>
                    void revokeInvite(i.code)
                      .then(() => {
                        setConfirming(null);
                        return load();
                      })
                      .catch((err) => toast(errorMessage(err)))
                  }
                >
                  Revogar
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
