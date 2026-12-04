/**
 * "Selecionar processo": quando o app não reconhece o jogo, a pessoa escolhe o programa aberto.
 * O executável entra na lista do servidor (vale para todo mundo) e passa a contar como jogo
 * mesmo em modo janela.
 */
import { useState } from 'react';
import { Gamepad2, LoaderCircle, RefreshCw } from 'lucide-react';
import { api } from '../api';
import { toast } from '../state';
import { errorMessage } from '../util';
import { desktopInvoke } from './DesktopApp';

type Candidate = { exe: string; title: string; icon: string | null };

/** Busca a lista no servidor e entrega para o app (que usa na detecção). */
export async function syncGameWhitelist() {
  try {
    const exes = await api<string[]>('/games/forced');
    await desktopInvoke('set_game_whitelist', { exes });
  } catch {
    /* app antigo (sem o comando) ou servidor fora: segue com a detecção normal */
  }
}

export function GamePicker() {
  const [list, setList] = useState<Candidate[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      setList(await desktopInvoke<Candidate[]>('game_candidates'));
    } catch {
      toast('Atualize o app do Concord para usar esta opção.');
    } finally {
      setLoading(false);
    }
  };

  const pick = async (c: Candidate) => {
    setSaving(c.exe);
    try {
      await api('/games/forced', { method: 'POST', body: { exe: c.exe, title: c.title, icon: c.icon } });
      await syncGameWhitelist();
      toast(`${c.title} agora conta como jogo.`);
      setList(null);
    } catch (err) {
      toast(errorMessage(err));
    } finally {
      setSaving(null);
    }
  };

  return (
    <div className="field">
      <span>Jogo não reconhecido?</span>
      <p className="field-note">
        Abra o jogo e escolha o programa dele na lista. Ele passa a contar como jogo, mesmo em modo janela.
      </p>
      {!list ? (
        <button type="button" className="btn ghost" onClick={() => void load()} disabled={loading}>
          {loading ? <LoaderCircle size={16} className="spin" /> : <Gamepad2 size={16} />} Selecionar processo
        </button>
      ) : (
        <div className="game-picker">
          <div className="game-picker-head">
            <small className="dim">{list.length} programas abertos</small>
            <button type="button" className="btn ghost sm" onClick={() => void load()} disabled={loading}>
              <RefreshCw size={14} /> Atualizar
            </button>
            <button type="button" className="btn ghost sm" onClick={() => setList(null)}>
              Fechar
            </button>
          </div>
          <ul className="game-picker-list">
            {list.map((c) => (
              <li key={c.exe}>
                <button type="button" onClick={() => void pick(c)} disabled={!!saving}>
                  {c.icon ? <img src={c.icon} alt="" width={24} height={24} /> : <Gamepad2 size={20} />}
                  <span className="game-picker-name">
                    <strong className="truncate">{c.title}</strong>
                    <small className="dim truncate">{c.exe}</small>
                  </span>
                  {saving === c.exe && <LoaderCircle size={16} className="spin" />}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
