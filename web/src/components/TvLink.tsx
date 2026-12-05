/**
 * Conectar TV (modo TV): a TV mostra um código (e um QR com o link que já traz o código).
 * Aqui a pessoa confere que aparelho é e confirma; a TV entra na conta dela só para
 * assistir às transmissões (não manda mensagens nem entra em chamadas).
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CircleCheck, LoaderCircle, ShieldAlert, Tv } from 'lucide-react';
import { api } from '../api';
import { closeModal } from '../state';
import { errorMessage } from '../util';
import { Modal } from './Modals';

interface TvLookup {
  code: string;
  device: string;
  expiresAt: number;
}

const CODE_LENGTH = 8;

/** "abcd efgh" → "ABCD-EFGH" (o traço só para ler; o servidor ignora). */
function formatCode(raw: string): string {
  const clean = raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, CODE_LENGTH);
  return clean.length > 4 ? `${clean.slice(0, 4)}-${clean.slice(4)}` : clean;
}

const cleanCode = (raw: string) => raw.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Endereço que a pessoa digita no navegador da TV. */
export const tvAddress = () => `${window.location.host}/tv`;

export function TvLinkModal({ code: initial }: { code?: string }) {
  const [code, setCode] = useState(() => formatCode(initial ?? ''));
  const [found, setFound] = useState<TvLookup | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  async function lookup(raw: string) {
    setBusy(true);
    setError(null);
    try {
      setFound(await api<TvLookup>(`/tv/link/${encodeURIComponent(cleanCode(raw))}`));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  // Veio pelo QR da TV: o código já está no link, só falta confirmar.
  useEffect(() => {
    if (initial && cleanCode(initial).length === CODE_LENGTH) void lookup(initial);
    else inputRef.current?.focus();
  }, [initial]);

  async function confirm() {
    if (!found) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ ok: true; device: string }>('/tv/link', { method: 'POST', body: { code: found.code } });
      setDone(res.device);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (cleanCode(code).length !== CODE_LENGTH) {
      setError('O código da TV tem 8 letras e números.');
      return;
    }
    void lookup(code);
  }

  if (done) {
    return (
      <Modal title="TV conectada" className="tv-link-modal">
        <div className="tv-link-done">
          <CircleCheck size={44} aria-hidden />
          <p>
            <strong>{done}</strong> já está na sua conta e mostrando as transmissões dos seus amigos.
          </p>
          <p className="dim small">Para desconectar, use o botão na própria TV ou encerre a sessão em Conta e segurança.</p>
          <button type="button" className="btn primary" onClick={closeModal}>
            Pronto
          </button>
        </div>
      </Modal>
    );
  }

  if (found) {
    return (
      <Modal title="Conectar esta TV?" className="tv-link-modal">
        <div className="tv-link-device">
          <span className="tv-link-device-icon" aria-hidden>
            <Tv size={26} />
          </span>
          <span>
            <strong>{found.device}</strong>
            <span className="dim small mono">{formatCode(found.code)}</span>
          </span>
        </div>
        <p className="tv-link-warning">
          <ShieldAlert size={18} aria-hidden />
          <span>
            Só confirme se essa TV estiver na sua frente, mostrando este mesmo código. Ela vai assistir às transmissões dos
            servidores e conversas em que você está, sem entrar nas chamadas.
          </span>
        </p>
        {error && <div className="form-error">{error}</div>}
        <div className="modal-actions">
          <button
            type="button"
            className="btn ghost"
            onClick={() => {
              setFound(null);
              setError(null);
            }}
            disabled={busy}
          >
            Voltar
          </button>
          <button type="button" className="btn primary" onClick={() => void confirm()} disabled={busy}>
            {busy ? <LoaderCircle size={16} className="spin" /> : <Tv size={16} />} Conectar TV
          </button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="Conectar TV" subtitle="Assista às lives dos seus amigos na TV, sem entrar na call." className="tv-link-modal">
      <ol className="tv-link-steps">
        <li>
          No navegador da TV, abra <strong className="mono">{tvAddress()}</strong>.
        </li>
        <li>Aponte a câmera do celular para o QR code da TV, ou digite aqui o código que aparece nela.</li>
      </ol>
      <form onSubmit={submit}>
        <label className="field">
          <span>Código da TV</span>
          <input
            ref={inputRef}
            className="tv-code-input mono"
            value={code}
            onChange={(e) => setCode(formatCode(e.target.value))}
            placeholder="ABCD-EFGH"
            autoCapitalize="characters"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            inputMode="text"
            enterKeyHint="go"
            maxLength={CODE_LENGTH + 1}
            aria-label="Código que aparece na TV"
          />
        </label>
        {error && <div className="form-error">{error}</div>}
        {busy && !error && (
          <div className="center-row">
            <LoaderCircle size={20} className="spin dim" />
          </div>
        )}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={closeModal}>
            Cancelar
          </button>
          <button type="submit" className="btn primary" disabled={busy || cleanCode(code).length !== CODE_LENGTH}>
            Continuar
          </button>
        </div>
      </form>
    </Modal>
  );
}
