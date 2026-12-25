import { useEffect, useMemo, useRef, useState } from 'react';
import { Building2, Check, Dices, Hash, Headphones, ImagePlus, Volume2 } from 'lucide-react';
import { openImage } from '../image';
import { OFFICE_SIZES, OFFICE_TEMPLATES, shade } from '../office/catalog';
import { cls, errorMessage } from '../util';

export type ServerKind = 'voice' | 'office' | 'table';

/**
 * Adicionar servidor › Criar: o tipo do servidor. O escritório virtual e a mesa de RPG, por
 * enquanto, só a administração do Concord cria; para as outras pessoas o cartão aparece com "Em breve".
 */
export function ServerKindPicker({ kind, onChange, officeOpen }: { kind: ServerKind; onChange: (k: ServerKind) => void; officeOpen: boolean }) {
  return (
    <div className="field" role="radiogroup" aria-label="Tipo do servidor">
      <span>Tipo do servidor</span>
      <div className="server-kinds">
        <button
          type="button"
          role="radio"
          aria-checked={kind === 'voice'}
          aria-label="Canais de voz"
          className={cls('server-kind', kind === 'voice' && 'active')}
          onClick={() => onChange('voice')}
        >
          <span className="server-kind-art voice" aria-hidden>
            <span className="server-kind-cat">Canais de texto</span>
            <span>
              <Hash size={13} /> geral
            </span>
            <span className="server-kind-cat">Canais de voz</span>
            <span className="on">
              <Volume2 size={13} /> Geral
            </span>
          </span>
          <span className="server-kind-body">
            <b>
              <Headphones size={16} /> Canais de voz
            </b>
            <small>Canais de texto e chamadas numa lista, como sempre.</small>
          </span>
          {kind === 'voice' && <Check size={16} className="server-kind-check" aria-hidden />}
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={kind === 'office'}
          aria-disabled={!officeOpen}
          aria-label={officeOpen ? 'Escritório virtual' : 'Escritório virtual (em breve)'}
          title={officeOpen ? undefined : 'Em breve'}
          className={cls('server-kind', kind === 'office' && 'active', !officeOpen && 'soon')}
          onClick={() => officeOpen && onChange('office')}
        >
          <span className="server-kind-art" aria-hidden>
            <MiniOffice floor="#dccdac" rug="#666abb" wallL="#3f7396" wallR="#528db3" desk="#e8ebf0" people />
          </span>
          <span className="server-kind-body">
            <b>
              <Building2 size={16} /> Escritório virtual
            </b>
            <small>Um mapa em pixel art onde cada pessoa anda com um boneco.</small>
          </span>
          {officeOpen ? (
            kind === 'office' && <Check size={16} className="server-kind-check" aria-hidden />
          ) : (
            <span className="soon-badge">Em breve</span>
          )}
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={kind === 'table'}
          aria-disabled={!officeOpen}
          aria-label={officeOpen ? 'Mesa de RPG' : 'Mesa de RPG (em breve)'}
          title={officeOpen ? undefined : 'Em breve'}
          className={cls('server-kind', kind === 'table' && 'active', !officeOpen && 'soon')}
          onClick={() => officeOpen && onChange('table')}
        >
          <span className="server-kind-art" aria-hidden>
            <MiniTable />
          </span>
          <span className="server-kind-body">
            <b>
              <Dices size={16} /> Mesa de RPG
            </b>
            <small>Mapa com fichinhas, dados e turnos, com canais de texto e de voz.</small>
          </span>
          {officeOpen ? (
            kind === 'table' && <Check size={16} className="server-kind-check" aria-hidden />
          ) : (
            <span className="soon-badge">Em breve</span>
          )}
        </button>
      </div>
    </div>
  );
}

/** Amostra da mesa: chão de pedra com grade e três fichinhas. */
function MiniTable() {
  return (
    <svg viewBox="0 0 240 92" width="100%" height="100%" preserveAspectRatio="xMidYMid slice">
      <rect width="240" height="92" fill="#b98549" />
      <rect x="34" y="-8" width="172" height="108" fill="#806d5b" stroke="#3b2c22" strokeWidth="8" />
      <circle cx="120" cy="46" r="25" fill="#0a2742" stroke="#a58d73" strokeWidth="7" />
      <circle cx="120" cy="46" r="11" fill="#59e6ff" opacity=".75" />
      <path d="M0 23H240M0 46H240M0 69H240M28 0V92M51 0V92M74 0V92M97 0V92M120 0V92M143 0V92M166 0V92M189 0V92M212 0V92" stroke="#140a05" strokeOpacity=".3" />
      <circle cx="62" cy="57" r="10" fill="#e5c08a" stroke="#3a9be8" strokeWidth="4" />
      <circle cx="85" cy="80" r="10" fill="#e5c08a" stroke="#a855f7" strokeWidth="4" />
      <circle cx="172" cy="32" r="16" fill="#8e2036" stroke="#e2413f" strokeWidth="5" />
      <circle cx="172" cy="32" r="6" fill="#ffd04a" />
      <circle cx="172" cy="32" r="2.5" fill="#120a0a" />
    </svg>
  );
}

const TABLE_PRESETS = [
  { id: 'ruinas', name: 'Ruínas', desc: 'Um salão antigo no deserto.' },
  { id: 'pergaminho', name: 'Em branco', desc: 'Papel com grade.' },
];

/** Com que cenário a mesa nova começa. */
export function TableOptions({ preset, onChange }: { preset: string; onChange: (p: string) => void }) {
  return (
    <div className="field" role="radiogroup" aria-label="Cenário">
      <span>
        Cenário <em>(dá para enviar o seu mapa depois)</em>
      </span>
      <div className="office-sizes">
        {TABLE_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            role="radio"
            aria-checked={preset === p.id}
            className={cls('office-size', preset === p.id && 'active')}
            onClick={() => onChange(p.id)}
          >
            <b>{p.name}</b>
            <small>{p.desc}</small>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Modelo e tamanho do mapa do escritório novo. */
export function OfficeOptions({
  template,
  size,
  onTemplate,
  onSize,
}: {
  template: string;
  size: string;
  onTemplate: (t: string) => void;
  onSize: (s: string) => void;
}) {
  return (
    <>
      <div className="field" role="radiogroup" aria-label="Mapa">
        <span>Mapa</span>
        <div className="office-templates">
          {OFFICE_TEMPLATES.map((t) => (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={template === t.id}
              aria-label={t.name}
              className={cls('office-template', template === t.id && 'active')}
              onClick={() => onTemplate(t.id)}
              title={t.desc}
            >
              <MiniOffice floor={t.floor} rug={t.rug} wallL={t.wallL} wallR={t.wallR} desk={t.desk} />
              <b>{t.name}</b>
              <small>{t.desc}</small>
            </button>
          ))}
        </div>
      </div>
      <div className="field" role="radiogroup" aria-label="Tamanho do mapa">
        <span>Tamanho do mapa</span>
        <div className="office-sizes">
          {OFFICE_SIZES.map((s) => (
            <button
              key={s.id}
              type="button"
              role="radio"
              aria-checked={size === s.id}
              aria-label={`${s.name}, ${s.dims}, ${s.cap}`}
              className={cls('office-size', size === s.id && 'active')}
              onClick={() => onSize(s.id)}
            >
              <b>
                {s.name} <em>{s.dims}</em>
              </b>
              <small>{s.cap}</small>
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

/**
 * Logo do escritório (opcional): vira o ícone do servidor e fica pendurada na parede do mapa. Sempre
 * parada: a imagem vira um PNG (de um GIF fica só o primeiro quadro).
 */
export function OfficeLogoPicker({ logo, onChange }: { logo: Blob | null; onChange: (b: Blob | null) => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const url = useMemo(() => (logo ? URL.createObjectURL(logo) : null), [logo]);
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );
  async function pick(file: File | undefined) {
    if (fileRef.current) fileRef.current.value = '';
    if (!file) return;
    setError(null);
    try {
      onChange(await staticLogo(file));
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  return (
    <div className="field">
      <span>Logo (opcional)</span>
      <div className="office-logo-pick">
        <button type="button" className="office-logo-box" onClick={() => fileRef.current?.click()} aria-label={logo ? 'Trocar a logo' : 'Escolher a logo'}>
          {url ? <img src={url} alt="" /> : <ImagePlus size={22} />}
        </button>
        <div className="office-logo-text">
          <small className="dim">Fica na parede do escritório e vira o ícone do servidor. PNG, JPG ou WEBP; a logo fica sempre parada.</small>
          <div className="office-logo-actions">
            <button type="button" className="btn ghost sm" onClick={() => fileRef.current?.click()}>
              {logo ? 'Trocar' : 'Escolher imagem'}
            </button>
            {logo && (
              <button type="button" className="btn ghost sm" onClick={() => onChange(null)}>
                Tirar
              </button>
            )}
          </div>
          {error && <small className="form-error">{error}</small>}
        </div>
        <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={(e) => void pick(e.target.files?.[0])} />
      </div>
    </div>
  );
}

/** A logo inteira (sem cortar) num quadrado transparente de 256 px, em PNG. */
async function staticLogo(file: File): Promise<Blob> {
  const bmp = await openImage(file);
  const S = 256;
  const cv = document.createElement('canvas');
  cv.width = S;
  cv.height = S;
  const c = cv.getContext('2d')!;
  const f = Math.min(S / bmp.width, S / bmp.height);
  const w = Math.round(bmp.width * f);
  const h = Math.round(bmp.height * f);
  c.imageSmoothingQuality = 'high';
  c.drawImage(bmp, Math.round((S - w) / 2), Math.round((S - h) / 2), w, h);
  bmp.close();
  return new Promise((resolve, reject) => cv.toBlob((b) => (b ? resolve(b) : reject(new Error('Não foi possível preparar a logo.'))), 'image/png'));
}

/** Desenho pequeno de um escritório (paredes, piso, tapete e uma mesa) para os cartões. */
function MiniOffice({ floor, rug, wallL, wallR, desk, people }: { floor: string; rug: string; wallL: string; wallR: string; desk: string; people?: boolean }) {
  const o = '#1b1726';
  return (
    <svg viewBox="0 0 240 150" shapeRendering="crispEdges" className="mini-office">
      <polygon points="120,46 24,94 24,58 120,10" fill={wallL} stroke={o} />
      <polygon points="120,46 216,94 216,58 120,10" fill={wallR} stroke={o} />
      <polygon points="120,46 216,94 120,142 24,94" fill={floor} stroke={o} />
      <polygon points="80,74 112,90 72,110 40,94" fill={rug} />
      <polygon points="176,44 200,56 200,74 176,62" fill="#8fd0ee" stroke={o} />
      <polygon points="96,30 56,50 56,66 96,46" fill="#1f6f86" stroke={o} />
      <polygon points="149,70 181,86 181,96 149,80" fill={shade(desk, 0.8)} stroke={o} />
      <polygon points="194,82 181,86 181,96 194,92" fill={shade(desk, 0.64)} stroke={o} />
      <polygon points="162,66 194,82 181,86 149,70" fill={desk} stroke={o} />
      <polygon points="167,73 177,78 177,68 167,63" fill="#5fd6d2" stroke={o} />
      {people && (
        <>
          <ellipse cx="90" cy="93" rx="32" ry="16" fill="none" stroke="#5fd6d2" strokeDasharray="2 3" />
          <Person x={73} y={69} shirt="#e85d75" skin="#f1c7a1" hair="#3a2418" />
          <Person x={98} y={72} shirt="#4f7cff" skin="#c68c5d" hair="#1b1b1f" />
          <Person x={153} y={72} shirt="#2fbf71" skin="#f4d0b0" hair="#e0a43a" />
        </>
      )}
    </svg>
  );
}

function Person({ x, y, shirt, skin, hair }: { x: number; y: number; shirt: string; skin: string; hair: string }) {
  const o = '#1b1726';
  return (
    <>
      <rect x={x + 1} y={y + 16} width="2" height="7" fill="#2f3e5c" stroke={o} />
      <rect x={x + 5} y={y + 16} width="2" height="7" fill="#2f3e5c" stroke={o} />
      <rect x={x} y={y + 8} width="8" height="8" fill={shirt} stroke={o} />
      <rect x={x + 1} y={y + 1} width="6" height="7" fill={skin} stroke={o} />
      <rect x={x + 1} y={y} width="6" height="3" fill={hair} />
    </>
  );
}
