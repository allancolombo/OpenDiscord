/**
 * Admin > Personalização: catálogo de ícones para as insígnias. Busca nas coleções abertas do
 * Iconify (pelo servidor, que manda a prévia pronta), mostra o ícone escolhido já na insígnia com
 * as duas cores e põe no pedido ao Claude ("ícone game-icons:dragon-head").
 */
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Check, LoaderCircle, Search, X } from 'lucide-react';
import { api } from '../api';
import { cls, errorMessage } from '../util';
import { BadgePreview } from './Badges';

interface IconSet {
  id: string;
  name: string;
  license: string;
  credit: string | null;
  style: string;
}
interface IconHit {
  id: string;
  set: string;
  name: string;
  svg: string;
}

/** O Iconify busca em inglês: as palavras mais comuns em português viram a de lá. */
const PT_EN: Record<string, string> = {
  dragao: 'dragon', espada: 'sword', espadas: 'swords', escudo: 'shield', coroa: 'crown', trofeu: 'trophy', medalha: 'medal',
  estrela: 'star', caveira: 'skull', cranio: 'skull', pocao: 'potion', fogo: 'fire', chama: 'flame', coracao: 'heart',
  raio: 'lightning', machado: 'axe', arco: 'bow', flecha: 'arrow', martelo: 'hammer', magia: 'magic', mago: 'wizard',
  bruxa: 'witch', fantasma: 'ghost', monstro: 'monster', lobo: 'wolf', gato: 'cat', cachorro: 'dog', passaro: 'bird',
  peixe: 'fish', cobra: 'snake', aranha: 'spider', arvore: 'tree', folha: 'leaf', flor: 'flower', sol: 'sun', lua: 'moon',
  neve: 'snow', gelo: 'ice', agua: 'water', montanha: 'mountain', castelo: 'castle', torre: 'tower', chave: 'key',
  bau: 'chest', tesouro: 'treasure', moeda: 'coin', dinheiro: 'money', joia: 'gem', diamante: 'diamond', anel: 'ring',
  livro: 'book', pergaminho: 'scroll', mapa: 'map', bussola: 'compass', ancora: 'anchor', navio: 'ship', foguete: 'rocket',
  controle: 'gamepad', jogo: 'game', dado: 'dice', dados: 'dice', musica: 'music', fone: 'headphones', microfone: 'microphone',
  camera: 'camera', presente: 'gift', bolo: 'cake', festa: 'party', natal: 'christmas', abobora: 'pumpkin', bandeira: 'flag',
  alvo: 'target', mira: 'crosshair', relogio: 'clock', cerveja: 'beer', cafe: 'coffee', pizza: 'pizza', robo: 'robot',
  alien: 'alien', ninja: 'ninja', pirata: 'pirate', cavaleiro: 'knight', guerreiro: 'warrior', rei: 'king', rainha: 'queen',
  asa: 'wing', asas: 'wings', olho: 'eye', mao: 'hand', punho: 'fist', capacete: 'helmet', armadura: 'armor', bomba: 'bomb',
  arma: 'gun', faca: 'knife', adaga: 'dagger', cristal: 'crystal', runa: 'rune', portal: 'portal', planeta: 'planet',
};
const norm = (t: string) =>
  t
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
const toQuery = (t: string) => PT_EN[norm(t)] ?? t.trim();

/** Buscas prontas para começar. */
const SUGGESTIONS = ['Dragão', 'Espada', 'Escudo', 'Coroa', 'Troféu', 'Caveira', 'Poção', 'Fogo', 'Estrela', 'Controle', 'Lobo', 'Baú'];

const dataUrl = (svg: string) => `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;

export function IconCatalog({ onUse, onClose }: { onUse: (icon: { id: string; colors: [string, string] }) => void; onClose: () => void }) {
  const [text, setText] = useState('');
  const [set, setSet] = useState('');
  const [sets, setSets] = useState<IconSet[]>([]);
  const [icons, setIcons] = useState<IconHit[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<IconHit | null>(null);
  const [colors, setColors] = useState<[string, string]>(['#ffe38a', '#c4472f']);
  const query = toQuery(text);

  useEffect(() => {
    api<{ sets: IconSet[] }>('/admin/icons').then(
      (d) => setSets(d.sets),
      () => undefined,
    );
  }, []);

  // Busca enquanto digita (espera a pessoa parar um pouco).
  useEffect(() => {
    if (query.length < 2) {
      setIcons(null);
      setError(null);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      setLoading(true);
      api<{ icons: IconHit[] }>(`/admin/icons?q=${encodeURIComponent(query)}${set ? `&set=${set}` : ''}`)
        .then(
          (d) => live && (setIcons(d.icons), setError(null)),
          (err) => live && (setIcons([]), setError(errorMessage(err))),
        )
        .finally(() => live && setLoading(false));
    }, 350);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, set]);

  const pickedSet = useMemo(() => sets.find((s) => s.id === picked?.set), [sets, picked]);

  return (
    <div className="icon-catalog">
      <div className="icon-catalog-head">
        <strong>Catálogo de ícones</strong>
        <span className="dim">Coleções abertas do Iconify, para as insígnias.</span>
        <button type="button" className="icon-btn" title="Fechar o catálogo" onClick={onClose}>
          <X size={16} />
        </button>
      </div>

      <label className="icon-catalog-search">
        <Search size={15} />
        <input
          autoFocus
          placeholder="Buscar (ex.: dragão, sword, poção)"
          value={text}
          maxLength={60}
          onChange={(e) => setText(e.target.value)}
        />
        {loading && <LoaderCircle size={15} className="spin dim" />}
      </label>
      {query !== text.trim() && query.length >= 2 && <div className="icon-catalog-note dim">Buscando por “{query}”.</div>}

      <div className="claude-presets icon-catalog-sets" role="radiogroup" aria-label="Coleção">
        <button type="button" role="radio" aria-checked={!set} className={cls('pe-chip', !set && 'active')} onClick={() => setSet('')}>
          Todas
        </button>
        {sets.map((s) => (
          <button
            key={s.id}
            type="button"
            role="radio"
            aria-checked={set === s.id}
            className={cls('pe-chip', set === s.id && 'active')}
            title={`${s.style} · ${s.license}`}
            onClick={() => setSet(s.id)}
          >
            {s.name}
          </button>
        ))}
      </div>

      {icons === null ? (
        <div className="claude-presets icon-catalog-suggest">
          <span className="dim">Comece por:</span>
          {SUGGESTIONS.map((w) => (
            <button key={w} type="button" className="pe-chip" onClick={() => setText(w)}>
              {w}
            </button>
          ))}
        </div>
      ) : error ? (
        <p className="dim icon-catalog-empty">{error}</p>
      ) : icons.length === 0 && !loading ? (
        <p className="dim icon-catalog-empty">Nada encontrado. Tente outra palavra (em inglês acha mais) ou outra coleção.</p>
      ) : (
        <div className="icon-catalog-grid" role="listbox" aria-label="Ícones">
          {icons.map((ic) => (
            <button
              key={ic.id}
              type="button"
              role="option"
              aria-selected={picked?.id === ic.id}
              className={cls('icon-catalog-item', picked?.id === ic.id && 'active')}
              title={ic.id}
              onClick={() => setPicked(ic)}
            >
              <span style={{ '--ic': `url("${dataUrl(ic.svg)}")` } as CSSProperties} />
            </button>
          ))}
        </div>
      )}

      {picked && (
        <div className="icon-catalog-picked">
          <BadgePreview symbol={dataUrl(picked.svg)} colors={colors} size={64} />
          <BadgePreview symbol={dataUrl(picked.svg)} colors={colors} size={22} />
          <div className="icon-catalog-info">
            <strong>{picked.name.replace(/-/g, ' ')}</strong>
            <span className="dim">
              {pickedSet?.name ?? picked.set} · {pickedSet?.license}
            </span>
            {pickedSet?.credit && <span className="dim">Pede crédito ao autor: vai junto sozinho na insígnia.</span>}
            <div className="icon-catalog-colors">
              <label title="Cor clara">
                <input type="color" value={colors[0]} onChange={(e) => setColors([e.target.value, colors[1]])} /> Clara
              </label>
              <label title="Cor escura">
                <input type="color" value={colors[1]} onChange={(e) => setColors([colors[0], e.target.value])} /> Escura
              </label>
            </div>
          </div>
          <button type="button" className="btn primary sm" onClick={() => onUse({ id: picked.id, colors })}>
            <Check size={14} /> Usar no pedido
          </button>
        </div>
      )}
    </div>
  );
}
