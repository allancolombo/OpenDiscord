/**
 * MD6: filtro automático. Aba das configurações do servidor com as regras
 * (palavras, menções, links, spam repetido), as ações e as exceções.
 */
import { useEffect, useState, type FormEvent } from 'react';
import { AtSign, Link2, LoaderCircle, MessageSquareWarning, Pencil, Plus, Repeat, ShieldAlert, Trash } from 'lucide-react';
import { deleteAutomodRule, listAutomod, saveAutomodRule } from '../actions';
import { toast } from '../state';
import type { AutomodKind, AutomodRule, ServerDetails } from '../types';
import { cls, errorMessage } from '../util';

export const MAX_RULES = 10;

const KINDS: { id: AutomodKind; label: string; hint: string }[] = [
  { id: 'keyword', label: 'Palavras proibidas', hint: 'Bloqueia mensagens com certas palavras ou trechos.' },
  { id: 'mentions', label: 'Excesso de menções', hint: 'Bloqueia mensagens que mencionam gente demais de uma vez.' },
  { id: 'links', label: 'Links', hint: 'Bloqueia links, menos os dos domínios liberados.' },
  { id: 'spam', label: 'Mensagem repetida', hint: 'Bloqueia quem manda a mesma coisa várias vezes em pouco tempo.' },
];

const KIND_ICON = { keyword: MessageSquareWarning, mentions: AtSign, links: Link2, spam: Repeat };

export const TIMEOUTS: [number, string][] = [
  [0, 'Sem castigo'],
  [60, '1 minuto'],
  [300, '5 minutos'],
  [600, '10 minutos'],
  [3600, '1 hora'],
  [86400, '1 dia'],
  [604800, '1 semana'],
];

const kindLabel = (k: AutomodKind) => KINDS.find((x) => x.id === k)?.label ?? k;
const splitList = (s: string) =>
  s
    .split(/[\n,]+/)
    .map((x) => x.trim())
    .filter(Boolean);

function summary(r: AutomodRule): string {
  const c = r.config;
  if (r.kind === 'keyword') return `${c.words?.length ?? 0} palavra(s)${c.allow?.length ? `, ${c.allow.length} exceção(ões)` : ''}`;
  if (r.kind === 'mentions') return `mais de ${c.limit} menções numa mensagem`;
  if (r.kind === 'links') return c.allowDomains?.length ? `liberados: ${c.allowDomains.join(', ')}` : 'qualquer link';
  return `${c.count} vezes em ${c.seconds} s`;
}

function actionsText(r: AutomodRule, details: ServerDetails): string {
  const parts: string[] = [];
  if (r.block) parts.push('bloqueia');
  if (r.alertChannelId) parts.push(`avisa em #${details.channels.find((c) => c.id === r.alertChannelId)?.name ?? '?'}`);
  if (r.timeoutSeconds) parts.push(`castigo de ${TIMEOUTS.find(([s]) => s === r.timeoutSeconds)?.[1] ?? `${r.timeoutSeconds} s`}`);
  return parts.join(', ');
}

export function AutomodTab({ details }: { details: ServerDetails }) {
  const serverId = details.server.id;
  const [rules, setRules] = useState<AutomodRule[] | null>(null);
  const [editing, setEditing] = useState<AutomodRule | AutomodKind | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);

  async function load() {
    try {
      setRules(await listAutomod(serverId));
    } catch (err) {
      toast(errorMessage(err));
    }
  }
  useEffect(() => {
    void load();
  }, [serverId]);

  if (editing) {
    return (
      <RuleEditor
        details={details}
        rule={typeof editing === 'string' ? null : editing}
        kind={typeof editing === 'string' ? editing : editing.kind}
        onDone={(saved) => {
          setEditing(null);
          if (saved) void load();
        }}
      />
    );
  }

  const full = (rules?.length ?? 0) >= MAX_RULES;
  return (
    <div className="settings-section automod-tab">
      <p className="dim">
        As regras conferem cada mensagem antes de ela aparecer. O dono, administradores e quem gerencia o servidor nunca são
        filtrados. Até {MAX_RULES} regras por servidor.
      </p>
      <div className="automod-new">
        {KINDS.map((k) => {
          const Icon = KIND_ICON[k.id];
          return (
            <button key={k.id} className="automod-kind" onClick={() => setEditing(k.id)} disabled={full} title={k.hint}>
              <Icon size={18} />
              <span>
                <strong>{k.label}</strong>
                <small>{k.hint}</small>
              </span>
              <Plus size={16} className="automod-plus" />
            </button>
          );
        })}
      </div>
      {rules === null ? (
        <p className="dim">
          <LoaderCircle size={16} className="spin" /> Carregando…
        </p>
      ) : rules.length === 0 ? (
        <p className="dim automod-empty">Nenhuma regra ainda. Escolha um tipo acima para criar a primeira.</p>
      ) : (
        <ul className="automod-list">
          {rules.map((r) => {
            const Icon = KIND_ICON[r.kind];
            return (
              <li key={r.id} className={cls('automod-rule', !r.enabled && 'off')}>
                <Icon size={18} className="automod-rule-icon" />
                <div className="automod-rule-text">
                  <strong>{r.name}</strong>
                  <small>
                    {kindLabel(r.kind)}: {summary(r)}. Ação: {actionsText(r, details)}.
                  </small>
                </div>
                <label className="automod-switch" title={r.enabled ? 'Desligar' : 'Ligar'}>
                  <input
                    type="checkbox"
                    aria-label={`Regra ${r.name} ligada`}
                    checked={r.enabled}
                    onChange={async (e) => {
                      const enabled = e.target.checked;
                      setRules((list) => list?.map((x) => (x.id === r.id ? { ...x, enabled } : x)) ?? list);
                      try {
                        await saveAutomodRule(serverId, { ...r, enabled });
                      } catch (err) {
                        toast(errorMessage(err));
                        void load();
                      }
                    }}
                  />
                </label>
                <button className="icon-btn xs" onClick={() => setEditing(r)} title="Editar" aria-label={`Editar regra ${r.name}`}>
                  <Pencil size={15} />
                </button>
                <button
                  className="icon-btn xs danger-hover"
                  title="Excluir"
                  aria-label={`Excluir regra ${r.name}`}
                  onClick={() => setConfirming(r.id)}
                >
                  <Trash size={15} />
                </button>
                {confirming === r.id && (
                  <div className="inline-confirm">
                    <span>Excluir a regra "{r.name}"?</span>
                    <button className="btn ghost sm" onClick={() => setConfirming(null)}>
                      Cancelar
                    </button>
                    <button
                      className="btn danger sm"
                      onClick={() =>
                        void deleteAutomodRule(serverId, r.id)
                          .then(() => {
                            setConfirming(null);
                            return load();
                          })
                          .catch((err) => toast(errorMessage(err)))
                      }
                    >
                      Excluir
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function RuleEditor({
  details,
  rule,
  kind,
  onDone,
}: {
  details: ServerDetails;
  rule: AutomodRule | null;
  kind: AutomodKind;
  onDone: (saved: boolean) => void;
}) {
  const c = rule?.config ?? {};
  const [name, setName] = useState(rule?.name ?? kindLabel(kind));
  const [words, setWords] = useState((c.words ?? []).join('\n'));
  const [allow, setAllow] = useState((c.allow ?? []).join('\n'));
  const [limit, setLimit] = useState(c.limit ?? 5);
  const [domains, setDomains] = useState((c.allowDomains ?? []).join('\n'));
  const [count, setCount] = useState(c.count ?? 3);
  const [seconds, setSeconds] = useState(c.seconds ?? 30);
  const [block, setBlock] = useState(rule?.block ?? true);
  const [alertChannelId, setAlert] = useState<string | null>(rule?.alertChannelId ?? null);
  const [timeoutSeconds, setTimeoutSeconds] = useState(rule?.timeoutSeconds ?? 0);
  const [exemptRoles, setExemptRoles] = useState<string[]>(rule?.exemptRoles ?? []);
  const [exemptChannels, setExemptChannels] = useState<string[]>(rule?.exemptChannels ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const textChannels = details.channels.filter((ch) => ch.type === 'text');
  const scopes = details.channels.filter((ch) => ch.type === 'text' || ch.type === 'category');
  const roles = details.roles.filter((r) => r.position > 0).sort((a, b) => b.position - a.position);
  const toggle = (list: string[], id: string, on: boolean) => (on ? [...list, id] : list.filter((x) => x !== id));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const config =
        kind === 'keyword'
          ? { words: splitList(words), allow: splitList(allow) }
          : kind === 'mentions'
            ? { limit }
            : kind === 'links'
              ? { allowDomains: splitList(domains).map((d) => d.toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')) }
              : { count, seconds };
      await saveAutomodRule(details.server.id, {
        id: rule?.id,
        name: name.trim(),
        kind,
        enabled: rule?.enabled ?? true,
        config,
        block,
        alertChannelId,
        timeoutSeconds,
        exemptRoles,
        exemptChannels,
      });
      toast(rule ? 'Regra salva.' : 'Regra criada.');
      onDone(true);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <form className="settings-section automod-editor" onSubmit={(e) => void submit(e)}>
      <h3>
        <ShieldAlert size={18} /> {rule ? 'Editar regra' : 'Nova regra'}: {kindLabel(kind)}
      </h3>
      <label className="field">
        <span>Nome da regra</span>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required />
      </label>

      {kind === 'keyword' && (
        <div className="account-row">
          <label className="field">
            <span>Palavras proibidas</span>
            <textarea className="topic-input" value={words} onChange={(e) => setWords(e.target.value)} rows={5} placeholder={'uma por linha ou separadas por vírgula\nspam*  (começa com)\n*spam  (termina com)\n*spam*  (contém)'} />
          </label>
          <label className="field">
            <span>Permitir mesmo assim</span>
            <textarea className="topic-input" value={allow} onChange={(e) => setAllow(e.target.value)} rows={5} placeholder="palavras que nunca contam" />
          </label>
        </div>
      )}
      {kind === 'keyword' && <small className="field-hint dim">Maiúsculas e acentos não importam. Sem curinga, só a palavra inteira conta.</small>}
      {kind === 'mentions' && (
        <label className="field">
          <span>Máximo de menções por mensagem</span>
          <input type="number" min={1} max={50} value={limit} onChange={(e) => setLimit(Number(e.target.value))} required />
        </label>
      )}
      {kind === 'links' && (
        <label className="field">
          <span>Domínios liberados</span>
          <textarea className="topic-input" value={domains} onChange={(e) => setDomains(e.target.value)} rows={4} placeholder={'um por linha, ex.:\nexemplo.com.br'} />
          <small className="field-hint dim">Subdomínios contam junto (liberar exemplo.com libera blog.exemplo.com).</small>
        </label>
      )}
      {kind === 'spam' && (
        <div className="account-row">
          <label className="field">
            <span>Repetições</span>
            <input type="number" min={2} max={20} value={count} onChange={(e) => setCount(Number(e.target.value))} required />
          </label>
          <label className="field">
            <span>Em quantos segundos</span>
            <input type="number" min={5} max={3600} value={seconds} onChange={(e) => setSeconds(Number(e.target.value))} required />
          </label>
        </div>
      )}

      <h4>O que fazer</h4>
      <label className="switch-row">
        <input type="checkbox" checked={block} onChange={(e) => setBlock(e.target.checked)} />
        <span>
          <strong>Bloquear a mensagem</strong>
          <small>A mensagem não aparece e a pessoa vê o nome da regra.</small>
        </span>
      </label>
      <div className="account-row">
        <label className="field">
          <span>Avisar a moderação em</span>
          <select className="select" value={alertChannelId ?? ''} onChange={(e) => setAlert(e.target.value || null)}>
            <option value="">Não avisar</option>
            {textChannels.map((ch) => (
              <option key={ch.id} value={ch.id}>
                #{ch.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Castigo</span>
          <select className="select" value={timeoutSeconds} onChange={(e) => setTimeoutSeconds(Number(e.target.value))}>
            {TIMEOUTS.map(([s, label]) => (
              <option key={s} value={s}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <h4>Exceções</h4>
      <div className="account-row automod-exempt">
        <fieldset className="field">
          <legend>Cargos que não passam pela regra</legend>
          {roles.length === 0 && <small className="dim">Nenhum cargo criado.</small>}
          {roles.map((r) => (
            <label key={r.id} className="check-row">
              <input type="checkbox" checked={exemptRoles.includes(r.id)} onChange={(e) => setExemptRoles(toggle(exemptRoles, r.id, e.target.checked))} />
              <span style={{ color: r.color ?? undefined }}>@{r.name}</span>
            </label>
          ))}
        </fieldset>
        <fieldset className="field">
          <legend>Canais e categorias fora da regra</legend>
          {scopes.map((ch) => (
            <label key={ch.id} className="check-row">
              <input
                type="checkbox"
                checked={exemptChannels.includes(ch.id)}
                onChange={(e) => setExemptChannels(toggle(exemptChannels, ch.id, e.target.checked))}
              />
              <span>{ch.type === 'category' ? `Categoria ${ch.name}` : `#${ch.name}`}</span>
            </label>
          ))}
        </fieldset>
      </div>

      {error && <div className="form-error">{error}</div>}
      <div className="modal-actions">
        <div className="spacer" />
        <button type="button" className="btn ghost" onClick={() => onDone(false)}>
          Cancelar
        </button>
        <button className="btn primary" disabled={busy || !name.trim()}>
          {busy && <LoaderCircle size={16} className="spin" />}
          {rule ? 'Salvar regra' : 'Criar regra'}
        </button>
      </div>
    </form>
  );
}
