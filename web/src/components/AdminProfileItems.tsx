/**
 * Painel do superadmin: itens de personalização do perfil (U9) gravados no banco.
 * Fonte (arquivo WOFF2/WOFF/TTF/OTF), tema (duas cores), degradê do nome, decoração da foto e
 * efeito do cartão (imagem PNG/GIF/WEBP ou SVG; GIF e SVG continuam animados). Todos aparecem no
 * editor de perfil, conforme o nível: normal (todos), turbo (bloqueado para quem não tem Turbo) ou
 * superadmin (só a administração vê).
 */
import { useCallback, useEffect, useState } from 'react';
import { Eye, EyeOff, LoaderCircle, Plus, Trash, Upload } from 'lucide-react';
import { api } from '../api';
import { fontFamilyOf, loadProfileItems, type ProfileItem, type ProfileItemKind } from '../profileItems';
import { toast, useApp } from '../state';
import { TIER_LABEL, type ItemTier } from '../turbo';
import { cls, errorMessage } from '../util';
import { Avatar } from './Avatar';

const KINDS: { id: ProfileItemKind; label: string; file?: string; hint: string }[] = [
  { id: 'font', label: 'Fontes', file: '.woff2,.woff,.ttf,.otf', hint: 'Fonte do nome de exibição. WOFF2, WOFF, TTF ou OTF (até 8 MB).' },
  {
    id: 'decoration',
    label: 'Decorações',
    file: 'image/png,image/gif,image/webp,.svg,image/svg+xml',
    hint: 'Moldura por cima da foto: imagem quadrada com fundo transparente (PNG, GIF animado, WEBP ou SVG). A foto fica no meio, ocupando ~70%.',
  },
  {
    id: 'effect',
    label: 'Efeitos',
    file: 'image/png,image/gif,image/webp,.svg,image/svg+xml',
    hint: 'Imagem por cima do cartão inteiro (GIF animado ou SVG com fundo transparente funcionam melhor).',
  },
  { id: 'theme', label: 'Temas', hint: 'Cores do cartão: em cima e embaixo.' },
  { id: 'gradient', label: 'Degradês do nome', hint: 'Degradê pronto para a cor do nome.' },
];

function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

export function AdminProfileItemsPanel() {
  const me = useApp((s) => s.me);
  const [items, setItems] = useState<ProfileItem[] | null>(null);
  const [kind, setKind] = useState<ProfileItemKind>('font');
  const [label, setLabel] = useState('');
  const [c1, setC1] = useState('#10b4af');
  const [c2, setC2] = useState('#7c5cff');
  const [tier, setTier] = useState<ItemTier>('normal');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api<ProfileItem[]>('/admin/profile-items')
      .then((list) => {
        setItems(list);
        list.filter((i) => i.kind === 'font' && i.url).forEach((i) => ensureFontFor(i));
      })
      .catch((err) => toast(errorMessage(err)));
  }, []);
  useEffect(load, [load]);

  const refresh = async () => {
    load();
    await loadProfileItems(true);
  };

  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    try {
      await fn();
      await refresh();
      if (ok) toast(ok);
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const meta = KINDS.find((k) => k.id === kind)!;

  const add = () =>
    run(async () => {
      const name = label.trim();
      if (!name) throw new Error('Dê um nome ao item.');
      const data = kind === 'theme' ? { primary: c1, accent: c2 } : kind === 'gradient' ? { from: c1, to: c2 } : {};
      let file: File | null = null;
      if (meta.file) {
        file = await pickFile(meta.file);
        if (!file) throw new Error('Nenhum arquivo escolhido.');
      }
      const item = await api<ProfileItem>('/admin/profile-items', { method: 'POST', body: { kind, label: name, data, tier } });
      if (file) {
        try {
          await api(`/admin/profile-items/${item.id}/file`, { method: 'PUT', file });
        } catch (err) {
          await api(`/admin/profile-items/${item.id}`, { method: 'DELETE' }).catch(() => undefined);
          throw err;
        }
      }
      setLabel('');
    }, 'Item adicionado.');

  const list = (items ?? []).filter((i) => i.kind === kind);

  return (
    <div className="admin-games admin-items">
      <h3>Itens cadastrados</h3>
      <p className="field-note">
        Itens de Editar perfil, além dos que já vêm no app. O nível diz quem usa: Normal (todos), Turbo (os outros veem bloqueado) ou SuperAdmin (só a
        administração vê).
      </p>
      <div className="admin-filters">
        {KINDS.map((k) => (
          <button key={k.id} type="button" className={cls('admin-filter', kind === k.id && 'active')} onClick={() => setKind(k.id)}>
            {k.label}
            <span className="admin-count">{(items ?? []).filter((i) => i.kind === k.id).length}</span>
          </button>
        ))}
      </div>
      <p className="field-note">{meta.hint}</p>
      <div className="admin-item-new">
        <input className="admin-search-input" placeholder="Nome (aparece no editor)" value={label} maxLength={40} onChange={(e) => setLabel(e.target.value)} />
        {(kind === 'theme' || kind === 'gradient') && (
          <>
            <input type="color" className="admin-game-color" value={c1} onChange={(e) => setC1(e.target.value)} aria-label={kind === 'theme' ? 'Cor de cima' : 'Cor inicial'} />
            <input type="color" className="admin-game-color" value={c2} onChange={(e) => setC2(e.target.value)} aria-label={kind === 'theme' ? 'Cor de baixo' : 'Cor final'} />
            <span className="admin-item-swatch" style={{ background: `linear-gradient(${kind === 'theme' ? '180deg' : '90deg'}, ${c1}, ${c2})` }} />
          </>
        )}
        <TierSelect value={tier} onChange={setTier} />
        <button type="button" className="btn primary sm" disabled={busy} onClick={() => void add()}>
          {busy ? <LoaderCircle size={14} className="spin" /> : meta.file ? <Upload size={14} /> : <Plus size={14} />}
          {meta.file ? 'Enviar arquivo e adicionar' : 'Adicionar'}
        </button>
      </div>
      {!items ? (
        <LoaderCircle size={18} className="spin dim" />
      ) : list.length === 0 ? (
        <p className="dim">Nenhum item deste tipo ainda.</p>
      ) : (
        <ul className="admin-game-list">
          {list.map((it) => (
            <li key={it.id} className={cls('admin-game admin-item', !it.enabled && 'off')}>
              <div className="admin-item-row">
                <span className="admin-item-preview">
                  {it.kind === 'font' && <span style={{ fontFamily: fontFamilyOf(it.id), fontSize: 18 }}>{me?.displayName ?? 'Aa'}</span>}
                  {(it.kind === 'theme' || it.kind === 'gradient') && (
                    <span
                      className="admin-item-swatch"
                      style={{
                        background:
                          it.kind === 'theme'
                            ? `linear-gradient(180deg, ${String(it.data.primary)}, ${String(it.data.accent)})`
                            : `linear-gradient(90deg, ${String(it.data.from)}, ${String(it.data.to)})`,
                      }}
                    />
                  )}
                  {it.kind === 'decoration' && me && (
                    <span className="deco deco-custom" style={{ '--deco-size': '40px' } as React.CSSProperties}>
                      <Avatar user={me} size={40} />
                      {it.url && <img className="deco-img" src={it.url} alt="" />}
                    </span>
                  )}
                  {it.kind === 'effect' && it.url && <img src={it.url} alt="" className="admin-item-effect" />}
                </span>
                <input
                  className="admin-game-name"
                  defaultValue={it.label}
                  maxLength={40}
                  aria-label="Nome do item"
                  onBlur={(e) => {
                    const v = e.target.value.trim();
                    if (v && v !== it.label) void run(() => api(`/admin/profile-items/${it.id}`, { method: 'PATCH', body: { label: v } }));
                  }}
                />
                {!it.url && meta.file && <span className="admin-status pending">sem arquivo</span>}
                <TierSelect
                  value={it.tier ?? 'normal'}
                  disabled={busy}
                  onChange={(t) => void run(() => api(`/admin/profile-items/${it.id}`, { method: 'PATCH', body: { tier: t } }), `Nível: ${TIER_LABEL[t]}.`)}
                />
                {meta.file && (
                  <button
                    type="button"
                    className="icon-btn"
                    title="Trocar arquivo"
                    disabled={busy}
                    onClick={() =>
                      void pickFile(meta.file!).then((f) => f && run(() => api(`/admin/profile-items/${it.id}/file`, { method: 'PUT', file: f }), 'Arquivo trocado.'))
                    }
                  >
                    <Upload size={15} />
                  </button>
                )}
                <button
                  type="button"
                  className="icon-btn"
                  title={it.enabled ? 'Esconder do editor' : 'Mostrar no editor'}
                  disabled={busy}
                  onClick={() => void run(() => api(`/admin/profile-items/${it.id}`, { method: 'PATCH', body: { enabled: !it.enabled } }))}
                >
                  {it.enabled ? <Eye size={15} /> : <EyeOff size={15} />}
                </button>
                <button
                  type="button"
                  className="icon-btn danger"
                  title="Excluir"
                  disabled={busy}
                  onClick={() => {
                    if (confirm(`Excluir "${it.label}"? Quem estiver usando volta para o padrão.`)) {
                      void run(() => api(`/admin/profile-items/${it.id}`, { method: 'DELETE' }), 'Item excluído.');
                    }
                  }}
                >
                  <Trash size={15} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function TierSelect({ value, onChange, disabled }: { value: ItemTier; onChange: (t: ItemTier) => void; disabled?: boolean }) {
  return (
    <select className={cls('admin-tier', `tier-${value}`)} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as ItemTier)} aria-label="Nível do item">
      {(Object.keys(TIER_LABEL) as ItemTier[]).map((t) => (
        <option key={t} value={t}>
          {TIER_LABEL[t]}
        </option>
      ))}
    </select>
  );
}

/** No painel o item pode estar desligado (fora do catálogo público): registra a fonte direto. */
function ensureFontFor(it: ProfileItem) {
  if (typeof FontFace === 'undefined' || !it.url) return;
  if ([...document.fonts].some((f) => f.family.replace(/['"]/g, '') === `concord-${it.id}`)) return;
  const face = new FontFace(`concord-${it.id}`, `url(${it.url})`, { display: 'swap' });
  document.fonts.add(face);
  void face.load().catch(() => undefined);
}
