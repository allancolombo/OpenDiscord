import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { ChevronLeft, ChevronRight, Copy, Download, ExternalLink, FileWarning, LoaderCircle, Minus, Plus, WrapText, X } from 'lucide-react';
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { uiZoom } from '../appearance';
import { closeModal, openModal, toast } from '../state';
import type { Attachment } from '../types';
import { cls, errorMessage, formatBytes } from '../util';

// ---------------------------------------------------------------------------
// O que dá para visualizar
// ---------------------------------------------------------------------------

export type PreviewKind = 'image' | 'text' | 'pdf';

const IMAGE_MIME = /^image\/(png|jpeg|gif|webp|avif)$/;
const TEXT_MIME =
  /^(text\/[a-z0-9.+-]+|application\/(json|ld\+json|x-ndjson|xml|javascript|x-javascript|ecmascript|sql|x-sh|x-yaml|yaml|toml|x-toml|graphql|x-httpd-php|x-python))$/;
/** Pela extensão: o navegador nem sempre sabe o tipo (.log, .ini, .pas…) ou erra (.ts vira vídeo). */
const TEXT_EXT = new Set([
  'txt', 'md', 'markdown', 'log', 'csv', 'tsv', 'json', 'jsonc', 'json5', 'ndjson', 'xml', 'yml', 'yaml', 'toml',
  'ini', 'cfg', 'conf', 'env', 'properties', 'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'py', 'java', 'kt', 'c', 'h',
  'cpp', 'hpp', 'cc', 'cs', 'go', 'rs', 'rb', 'php', 'sql', 'sh', 'bash', 'zsh', 'bat', 'cmd', 'ps1', 'css', 'scss',
  'less', 'html', 'htm', 'vue', 'svelte', 'dart', 'swift', 'lua', 'r', 'pas', 'dpr', 'dfm', 'srt', 'vtt',
  'gitignore', 'dockerfile',
]);

function extension(filename: string) {
  const name = filename.toLowerCase();
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot + 1) : name;
}

export function previewKind(a: Pick<Attachment, 'mime' | 'filename'>): PreviewKind | null {
  if (IMAGE_MIME.test(a.mime)) return 'image';
  const ext = extension(a.filename);
  if (a.mime === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (TEXT_MIME.test(a.mime) || TEXT_EXT.has(ext)) return 'text';
  return null;
}

/** Abre o visualizador em `current`, podendo passar pelos outros anexos visualizáveis da mensagem. */
export function openAttachmentViewer(items: Attachment[], current: Attachment) {
  const list = items.filter((a) => previewKind(a));
  const index = list.findIndex((a) => a.id === current.id);
  if (index < 0) return;
  openModal({ type: 'attachment', items: list, index });
}

// ---------------------------------------------------------------------------
// Janela
// ---------------------------------------------------------------------------

export function AttachmentViewer({ items, index: start }: { items: Attachment[]; index: number }) {
  const [index, setIndex] = useState(start);
  const a = items[index];
  const kind = a ? previewKind(a) : null;
  const many = items.length > 1;
  const go = useCallback((step: number) => setIndex((i) => (i + step + items.length) % items.length), [items.length]);

  // ← → passam pelos anexos da mensagem (Esc fecha, pelo ModalHost).
  useEffect(() => {
    if (!many) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        go(e.key === 'ArrowLeft' ? -1 : 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [many, go]);

  if (!a || !kind) return null;
  const closeOnEmpty = (e: React.MouseEvent) => e.target === e.currentTarget && closeModal();
  return (
    <div className="viewer-backdrop" role="dialog" aria-modal aria-label={`Visualizar ${a.filename}`}>
      <header className="viewer-bar">
        <div className="viewer-title">
          <strong className="truncate" title={a.filename}>
            {a.filename}
          </strong>
          <span className="dim small">
            {formatBytes(a.size)}
            {many ? ` · ${index + 1} de ${items.length}` : ''}
          </span>
        </div>
        <div className="spacer" />
        {kind === 'image' && (
          <a className="icon-btn" href={a.url} target="_blank" rel="noopener noreferrer" title="Abrir o original em outra aba" aria-label="Abrir o original em outra aba">
            <ExternalLink size={18} />
          </a>
        )}
        <a className="icon-btn" href={a.url} download={a.filename} title="Baixar" aria-label={`Baixar ${a.filename}`}>
          <Download size={18} />
        </a>
        <button className="icon-btn" onClick={closeModal} title="Fechar (Esc)" aria-label="Fechar">
          <X size={20} />
        </button>
      </header>
      <div className="viewer-stage" onMouseDown={closeOnEmpty}>
        {kind === 'image' && <ImageView key={a.id} a={a} onEmptyClick={closeOnEmpty} />}
        {kind === 'text' && <TextView key={a.id} a={a} />}
        {kind === 'pdf' && <PdfView key={a.id} a={a} />}
        {many && (
          <>
            <button className="viewer-nav prev" onClick={() => go(-1)} title="Anterior (←)" aria-label="Anexo anterior">
              <ChevronLeft size={26} />
            </button>
            <button className="viewer-nav next" onClick={() => go(1)} title="Próximo (→)" aria-label="Próximo anexo">
              <ChevronRight size={26} />
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function ViewerMessage({ a, text }: { a: Attachment; text: string }) {
  return (
    <div className="viewer-msg">
      <FileWarning size={34} />
      <span>{text}</span>
      <a className="btn primary sm" href={a.url} download={a.filename}>
        <Download size={15} /> Baixar arquivo
      </a>
    </div>
  );
}

function ViewerLoading({ text }: { text: string }) {
  return (
    <div className="viewer-msg">
      <LoaderCircle size={26} className="spin" />
      <span>{text}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Imagem: cabe na tela; clicar mostra no tamanho real
// ---------------------------------------------------------------------------

function ImageView({ a, onEmptyClick }: { a: Attachment; onEmptyClick: (e: React.MouseEvent) => void }) {
  const [zoomed, setZoomed] = useState(false);
  const [failed, setFailed] = useState(false);
  if (failed) return <ViewerMessage a={a} text="Não foi possível carregar a imagem." />;
  return (
    <div className={cls('viewer-image-box', zoomed && 'zoomed')} onMouseDown={onEmptyClick}>
      <img
        className="viewer-image"
        src={a.url}
        alt={a.filename}
        draggable={false}
        onClick={() => setZoomed((z) => !z)}
        onError={() => setFailed(true)}
        title={zoomed ? 'Clique para caber na tela' : 'Clique para ver no tamanho real'}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Texto: só o primeiro 1 MB, mostrado como texto puro (nada é interpretado)
// ---------------------------------------------------------------------------

const TEXT_LIMIT = 1024 * 1024;

type TextState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'binary' }
  | { status: 'ok'; text: string; lines: number; truncated: boolean };

/** UTF-8 (ou UTF-16 com BOM); se não for UTF-8 válido, Windows-1252 (texto antigo do Bloco de Notas). null se parecer binário. */
function decodeText(bytes: Uint8Array, partial: boolean): string | null {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  if (bytes.subarray(0, 8192).includes(0)) return null;
  try {
    // `stream`: um caractere cortado no fim do trecho não conta como erro.
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: partial });
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

function TextView({ a }: { a: Attachment }) {
  const [state, setState] = useState<TextState>({ status: 'loading' });
  const [wrap, setWrap] = useState(true);

  useEffect(() => {
    const ctrl = new AbortController();
    void (async () => {
      try {
        const partial = a.size > TEXT_LIMIT;
        const res = await fetch(a.url, {
          signal: ctrl.signal,
          headers: partial ? { Range: `bytes=0-${TEXT_LIMIT - 1}` } : undefined,
        });
        if (!res.ok) throw new Error(res.status === 404 ? 'O arquivo não foi encontrado (pode ter sido apagado).' : `O servidor respondeu ${res.status}.`);
        let bytes = new Uint8Array(await res.arrayBuffer());
        if (bytes.length > TEXT_LIMIT) bytes = bytes.subarray(0, TEXT_LIMIT);
        const text = decodeText(bytes, partial);
        if (text === null) setState({ status: 'binary' });
        else setState({ status: 'ok', text, lines: text.split('\n').length, truncated: partial });
      } catch (err) {
        if (!ctrl.signal.aborted) setState({ status: 'error', message: errorMessage(err) });
      }
    })();
    return () => ctrl.abort();
  }, [a.url, a.size]);

  if (state.status === 'loading') return <ViewerLoading text="Carregando o arquivo…" />;
  if (state.status === 'error') return <ViewerMessage a={a} text={state.message} />;
  if (state.status === 'binary') return <ViewerMessage a={a} text="Este arquivo não parece ser texto. Baixe para abrir no programa certo." />;

  const copy = () =>
    void navigator.clipboard.writeText(state.text).then(
      () => toast('Texto copiado.'),
      () => toast('Não foi possível copiar.'),
    );
  return (
    <div className="viewer-doc">
      <div className="viewer-doc-bar">
        <span className="dim small">
          {state.lines} {state.lines === 1 ? 'linha' : 'linhas'}
          {state.truncated ? ` · mostrando o primeiro ${formatBytes(TEXT_LIMIT)} de ${formatBytes(a.size)}` : ''}
        </span>
        <div className="spacer" />
        <button type="button" className={cls('btn ghost sm', wrap && 'pressed')} onClick={() => setWrap((w) => !w)} aria-pressed={wrap}>
          <WrapText size={14} /> Quebrar linhas
        </button>
        <button type="button" className="btn ghost sm" onClick={copy}>
          <Copy size={14} /> Copiar
        </button>
      </div>
      <pre className={cls('viewer-text', wrap && 'wrap')} tabIndex={0}>
        {state.text}
      </pre>
    </div>
  );
}

// ---------------------------------------------------------------------------
// PDF: pdf.js (carregado só quando alguém abre um PDF), página por página em <canvas>
// ---------------------------------------------------------------------------

type PdfJs = typeof import('pdfjs-dist');
let pdfjsLoad: Promise<PdfJs> | null = null;

function loadPdfjs(): Promise<PdfJs> {
  if (!pdfjsLoad) {
    pdfjsLoad = Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]).then(([lib, worker]) => {
      lib.GlobalWorkerOptions.workerSrc = worker.default;
      return lib;
    });
    // Se falhar (ex.: sem rede), a próxima tentativa carrega de novo.
    pdfjsLoad.catch(() => {
      pdfjsLoad = null;
    });
  }
  return pdfjsLoad;
}

/** Fontes, CMaps, wasm e perfis de cor do pdf.js (ver vite.config.ts). */
const PDFJS_ASSETS = `${import.meta.env.BASE_URL}pdfjs/`;
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
const FIT = ZOOMS.indexOf(1);

function pdfError(err: unknown): string {
  const name = (err as { name?: string } | null)?.name;
  const status = (err as { status?: number } | null)?.status;
  if (name === 'PasswordException') return 'Este PDF tem senha. Baixe para abrir.';
  if (name === 'InvalidPDFException') return 'O arquivo não é um PDF válido ou está corrompido.';
  if (status === 404) return 'O arquivo não foi encontrado (pode ter sido apagado).';
  return 'Não foi possível abrir o PDF.';
}

function PdfView({ a }: { a: Attachment }) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [ratio, setRatio] = useState(Math.SQRT2);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(FIT);
  const [width, setWidth] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    let task: PDFDocumentLoadingTask | null = null;
    void loadPdfjs()
      .then(async (pdfjs) => {
        if (!alive) return;
        task = pdfjs.getDocument({
          url: a.url,
          cMapUrl: `${PDFJS_ASSETS}cmaps/`,
          cMapPacked: true,
          standardFontDataUrl: `${PDFJS_ASSETS}standard_fonts/`,
          wasmUrl: `${PDFJS_ASSETS}wasm/`,
          iccUrl: `${PDFJS_ASSETS}iccs/`,
        });
        const d = await task.promise;
        // A 1ª página dá a proporção para reservar o espaço das outras antes de desenhar.
        const first = (await d.getPage(1)).getViewport({ scale: 1 });
        if (!alive) return;
        setRatio(first.height / first.width);
        setDoc(d);
      })
      .catch((err) => {
        if (alive) setError(pdfError(err));
      });
    return () => {
      alive = false;
      void task?.destroy();
    };
  }, [a.url]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 100% = largura da janela (até 960px); o zoom multiplica isso.
  const pageWidth = Math.round(Math.max(160, Math.min(width - 32, 960)) * ZOOMS[zoom]!);
  return (
    <div className="viewer-doc">
      <div className="viewer-doc-bar">
        <span className="dim small">
          {doc ? `${doc.numPages} ${doc.numPages === 1 ? 'página' : 'páginas'}` : error ? 'PDF' : 'Carregando PDF…'}
        </span>
        <div className="spacer" />
        <button type="button" className="icon-btn xs" onClick={() => setZoom((z) => Math.max(0, z - 1))} disabled={!doc || zoom === 0} title="Diminuir" aria-label="Diminuir o zoom">
          <Minus size={16} />
        </button>
        <button type="button" className="btn ghost sm viewer-zoom" onClick={() => setZoom(FIT)} disabled={!doc} title="Ajustar à largura">
          {Math.round(ZOOMS[zoom]! * 100)}%
        </button>
        <button
          type="button"
          className="icon-btn xs"
          onClick={() => setZoom((z) => Math.min(ZOOMS.length - 1, z + 1))}
          disabled={!doc || zoom === ZOOMS.length - 1}
          title="Aumentar"
          aria-label="Aumentar o zoom"
        >
          <Plus size={16} />
        </button>
      </div>
      <div className="viewer-pdf" ref={scroller} tabIndex={0}>
        {error ? (
          <ViewerMessage a={a} text={error} />
        ) : !doc || !width ? (
          <ViewerLoading text="Carregando PDF…" />
        ) : (
          Array.from({ length: doc.numPages }, (_, i) => (
            <PdfPage key={i} doc={doc} n={i + 1} width={pageWidth} ratio={ratio} root={scroller} />
          ))
        )}
      </div>
    </div>
  );
}

/** Uma página: só é desenhada perto da área visível (PDFs grandes não pesam). */
function PdfPage({
  doc,
  n,
  width,
  ratio: guess,
  root,
}: {
  doc: PDFDocumentProxy;
  n: number;
  width: number;
  ratio: number;
  root: RefObject<HTMLDivElement | null>;
}) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [near, setNear] = useState(n <= 2);
  const [ratio, setRatio] = useState(guess);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const io = new IntersectionObserver(([entry]) => setNear(!!entry?.isIntersecting), {
      root: root.current,
      rootMargin: '800px 0px',
    });
    io.observe(el);
    return () => io.disconnect();
  }, [root]);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    if (!near) {
      // Longe da tela: libera a memória do desenho.
      el.width = 0;
      el.height = 0;
      return;
    }
    let cancelled = false;
    let task: RenderTask | null = null;
    void doc
      .getPage(n)
      .then((page) => {
        if (cancelled) return;
        const base = page.getViewport({ scale: 1 });
        setRatio(base.height / base.width);
        const viewport = page.getViewport({ scale: width / base.width });
        // Nítido em telas de alta densidade e com a escala da interface (I4).
        const density = (window.devicePixelRatio || 1) * uiZoom();
        el.width = Math.floor(viewport.width * density);
        el.height = Math.floor(viewport.height * density);
        task = page.render({ canvas: el, viewport, transform: density === 1 ? undefined : [density, 0, 0, density, 0, 0] });
        return task.promise;
      })
      .catch((err: { name?: string }) => {
        if (err?.name !== 'RenderingCancelledException') console.warn('PDF: falha ao desenhar a página', n, err);
      });
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [doc, n, width, near]);

  return (
    <div ref={box} className="viewer-pdf-page" style={{ width, height: Math.round(width * ratio) }} aria-label={`Página ${n}`}>
      <canvas ref={canvas} />
    </div>
  );
}
