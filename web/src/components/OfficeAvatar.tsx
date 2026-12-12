import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Check, Copy, Dices, Download, Footprints, LoaderCircle, Undo2, Upload } from 'lucide-react';
import { api } from '../api';
import { closeModal, useApp } from '../state';
import { cls, errorMessage } from '../util';
import {
  AvatarSprite,
  BOTTOMS,
  defaultLook,
  drawSkinGuide,
  HAIR_STYLES,
  loadSkin,
  PALETTE,
  paintSkin,
  randomLook,
  readSkinFile,
  SKIN_H,
  SKIN_PROMPT,
  SKIN_W,
  skinBlob,
  SLEEVES,
  type AvatarLook,
  type LookWire,
  type Pose,
} from '../office/avatar';
import { setMyLook } from '../office/store';
import { Modal } from './Modals';

type Tab = 'pick' | 'skin';

/**
 * "Meu boneco" no escritório virtual: escolher cabelo, cores e roupa, ou trabalhar com a skin (o molde
 * em PNG): baixar, editar fora (num editor de pixel art ou pedindo ao Claude, com o prompt pronto) e
 * enviar de volta. Vale em todos os escritórios.
 */
export function OfficeAvatarModal() {
  const me = useApp((s) => s.me);
  const [loading, setLoading] = useState(true);
  const [saved, setSaved] = useState<LookWire>({ look: null, skin: null });
  const [look, setLook] = useState<AvatarLook>(() => defaultLook(me?.id ?? '', me?.avatarColor));
  /** skin que vale na prévia; null = a montada pelas opções */
  const [skin, setSkin] = useState<HTMLCanvasElement | null>(null);
  /** a skin acabou de ser enviada (ainda não foi salva) */
  const [skinIsNew, setSkinIsNew] = useState(false);
  const [tab, setTab] = useState<Tab>('pick');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    api<LookWire>('/me/office-look')
      .then(async (w) => {
        if (!alive) return;
        setSaved(w);
        if (w.look) setLook(w.look);
        if (w.skin) {
          const cv = await loadSkin(w.skin).catch(() => null);
          if (alive && cv) setSkin(cv);
        }
      })
      .catch((e) => alive && setError(errorMessage(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(t);
  }, [copied]);

  const current = useMemo(() => skin ?? paintSkin(look), [skin, look]);
  const sprite = useMemo(() => new AvatarSprite(current), [current]);

  /** Mexer nas opções volta para o boneco montado (a skin enviada sai na hora de salvar). */
  function edit(patch: Partial<AvatarLook>) {
    setLook((l) => ({ ...l, ...patch }));
    setSkin(null);
    setSkinIsNew(false);
  }

  async function onFile(file: File | undefined) {
    if (fileRef.current) fileRef.current.value = '';
    if (!file) return;
    setError(null);
    try {
      setSkin(await readSkinFile(file));
      setSkinIsNew(true);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  async function download() {
    const url = URL.createObjectURL(await skinBlob(current));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'skin-concord.png';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(SKIN_PROMPT);
      setCopied(true);
    } catch {
      setError('Não deu para copiar. Selecione o texto e copie à mão.');
    }
  }

  async function save() {
    if (!me) return;
    setBusy(true);
    setError(null);
    try {
      let w: LookWire = saved;
      if (skin && skinIsNew) w = await api<LookWire>('/me/office-skin', { method: 'PUT', file: await skinBlob(skin) });
      else if (!skin) w = await api<LookWire>('/me/office-look', { method: 'PUT', body: { look, dropSkin: !!saved.skin } });
      setMyLook(me.id, w);
      closeModal();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  const usingSkin = !!skin;

  return (
    <Modal title="Meu boneco" subtitle="Como você aparece nos escritórios virtuais." className="office-avatar">
      <div className="oa-layout">
        <div className="oa-preview-col">
          <AvatarPreview sprite={sprite} />
          <button type="button" className="btn ghost sm" onClick={() => edit(randomLook(look))} disabled={loading}>
            <Dices size={15} /> Sortear
          </button>
        </div>
        <div className="oa-side">
          <div className="tabs" role="tablist">
            <button type="button" role="tab" aria-selected={tab === 'pick'} className={cls('tab', tab === 'pick' && 'active')} onClick={() => setTab('pick')}>
              Escolher
            </button>
            <button type="button" role="tab" aria-selected={tab === 'skin'} className={cls('tab', tab === 'skin' && 'active')} onClick={() => setTab('skin')}>
              Skin
            </button>
          </div>

          {tab === 'pick' ? (
            <div className="oa-pick">
              {usingSkin && (
                <p className="oa-note">
                  {skinIsNew ? 'Você enviou uma skin.' : 'Você está usando uma skin enviada.'} Mexer em qualquer opção daqui volta para o boneco montado.
                </p>
              )}
              <Field label="Cabelo">
                <Chips label="Cabelo" options={HAIR_STYLES} value={look.hair} onChange={(hair) => edit({ hair })} />
              </Field>
              <Swatches label="Cor do cabelo" colors={PALETTE.hair} value={look.hairColor} onChange={(hairColor) => edit({ hairColor })} />
              <Swatches label="Olhos" colors={PALETTE.eyes} value={look.eyes} onChange={(eyes) => edit({ eyes })} />
              <Swatches label="Pele" colors={PALETTE.skin} value={look.skin} onChange={(s) => edit({ skin: s })} />
              <Field label="Camisa">
                <Chips label="Manga" options={SLEEVES} value={look.sleeves} onChange={(sleeves) => edit({ sleeves })} />
              </Field>
              <Swatches label="Cor da camisa" colors={PALETTE.clothes} value={look.shirt} onChange={(shirt) => edit({ shirt })} />
              <Field label="Parte de baixo">
                <Chips label="Parte de baixo" options={BOTTOMS} value={look.bottom} onChange={(bottom) => edit({ bottom })} />
              </Field>
              <Swatches
                label={look.bottom === 'calca' ? 'Cor da calça' : look.bottom === 'bermuda' ? 'Cor da bermuda' : 'Cor da saia'}
                colors={PALETTE.clothes}
                value={look.bottomColor}
                onChange={(bottomColor) => edit({ bottomColor })}
              />
              <Swatches label="Sapato" colors={PALETTE.clothes} value={look.shoes} onChange={(shoes) => edit({ shoes })} />
            </div>
          ) : (
            <div className="oa-skin">
              <p className="oa-note">
                {usingSkin
                  ? skinIsNew
                    ? 'Skin nova, ainda não salva.'
                    : 'Você está usando uma skin enviada.'
                  : 'Essa é a sua skin, montada com as opções da aba Escolher.'}{' '}
                Baixe o PNG, edite num editor de pixel art (ou peça ao Claude) e envie de volta.
              </p>
              <SkinGuide skin={current} />
              <div className="oa-skin-actions">
                <button type="button" className="btn ghost sm" onClick={() => void download()}>
                  <Download size={15} /> Baixar skin
                </button>
                <button type="button" className="btn ghost sm" onClick={() => fileRef.current?.click()}>
                  <Upload size={15} /> Enviar skin
                </button>
                {usingSkin && (
                  <button
                    type="button"
                    className="btn ghost sm"
                    onClick={() => {
                      setSkin(null);
                      setSkinIsNew(false);
                    }}
                  >
                    <Undo2 size={15} /> Voltar para as opções
                  </button>
                )}
                <input ref={fileRef} type="file" accept="image/png" hidden onChange={(e) => void onFile(e.target.files?.[0])} />
              </div>
              <p className="oa-small dim">
                PNG de {SKIN_W} × {SKIN_H} pixels (ou um múltiplo exato, como {SKIN_W * 10} × {SKIN_H * 10}). Pixel transparente fica vazio; o contorno escuro o
                escritório põe sozinho.
              </p>
              <div className="oa-prompt">
                <div className="oa-prompt-head">
                  <b>Personalizar com o Claude</b>
                  <button type="button" className="btn ghost sm" onClick={() => void copyPrompt()}>
                    {copied ? <Check size={15} /> : <Copy size={15} />} {copied ? 'Copiado' : 'Copiar prompt'}
                  </button>
                </div>
                <p className="oa-small dim">
                  Mande o PNG da skin para o Claude junto com este texto e diga o que quer mudar (por exemplo: “põe um chapéu de palha e uma camisa
                  listrada”). Depois é só enviar o PNG que ele devolver.
                </p>
                <textarea className="oa-prompt-text" readOnly value={SKIN_PROMPT} rows={7} aria-label="Prompt para o Claude" />
              </div>
            </div>
          )}
        </div>
      </div>
      {error && <div className="form-error">{error}</div>}
      <div className="modal-actions">
        <button type="button" className="btn ghost" onClick={closeModal}>
          Cancelar
        </button>
        <button type="button" className="btn primary" onClick={() => void save()} disabled={busy || loading}>
          {busy && <LoaderCircle size={16} className="spin" />}
          Salvar
        </button>
      </div>
    </Modal>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="oa-field">
      <span className="oa-label">{label}</span>
      {children}
    </div>
  );
}

function Chips<T extends string>({ label, options, value, onChange }: { label: string; options: { id: T; name: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="oa-chips" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={value === o.id} className={cls('oa-chip', value === o.id && 'active')} onClick={() => onChange(o.id)}>
          {o.name}
        </button>
      ))}
    </div>
  );
}

function Swatches({ label, colors, value, onChange }: { label: string; colors: string[]; value: string; onChange: (c: string) => void }) {
  const v = value.toLowerCase();
  const custom = !colors.includes(v);
  return (
    <Field label={label}>
      <div className="oa-swatches" role="radiogroup" aria-label={label}>
        {colors.map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={v === c}
            aria-label={c}
            title={c}
            className={cls('oa-swatch', v === c && 'active')}
            style={{ background: c }}
            onClick={() => onChange(c)}
          />
        ))}
        <label className={cls('oa-swatch custom', custom && 'active')} title="Outra cor" style={custom ? { background: value } : undefined}>
          <input type="color" value={value} onChange={(e) => onChange(e.target.value)} aria-label={`${label}: outra cor`} />
        </label>
      </div>
    </Field>
  );
}

/** O boneco de frente e de costas, bem grande (andando, se a pessoa quiser ver as pernas). */
function AvatarPreview({ sprite }: { sprite: AvatarSprite }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [walking, setWalking] = useState(false);
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (!walking) return;
    const t = setInterval(() => setStep((s) => s + 1), 280);
    return () => clearInterval(t);
  }, [walking]);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const S = 5;
    const fw = 22;
    const gap = 4;
    const rows = 40;
    cv.width = (fw * 2 + gap) * S;
    cv.height = rows * S;
    const c = cv.getContext('2d')!;
    c.imageSmoothingEnabled = false;
    c.clearRect(0, 0, cv.width, cv.height);
    const pose: Pose = walking ? (step % 2 ? 'stepR' : 'stepL') : 'stand';
    for (const [back, flip, ox] of [
      [false, false, 0],
      [true, true, fw + gap],
    ] as const) {
      c.fillStyle = 'rgba(0,0,0,0.22)';
      c.fillRect((ox + 6) * S, 35 * S, 10 * S, S);
      c.fillRect((ox + 5) * S, 36 * S, 12 * S, S);
      c.fillRect((ox + 6) * S, 37 * S, 10 * S, S);
      const fr = sprite.frame(back, flip, pose);
      c.drawImage(fr, ox * S, 0, fr.width * S, fr.height * S);
    }
  }, [sprite, walking, step]);
  return (
    <div className="oa-preview">
      <canvas ref={ref} className="oa-preview-canvas" aria-label="Prévia do boneco, de frente e de costas" role="img" />
      <button type="button" className={cls('icon-btn oa-walk', walking && 'on')} onClick={() => setWalking((w) => !w)} title={walking ? 'Parar' : 'Ver andando'} aria-pressed={walking}>
        <Footprints size={16} />
      </button>
    </div>
  );
}

function SkinGuide({ skin }: { skin: HTMLCanvasElement }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current) drawSkinGuide(ref.current, skin, 8);
  }, [skin]);
  return <canvas ref={ref} className="oa-guide" role="img" aria-label="Molde da skin: frente à esquerda, costas à direita" />;
}
