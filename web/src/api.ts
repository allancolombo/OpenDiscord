const TOKEN_KEY = 'opendiscord.token';

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string | null) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* armazenamento indisponível: a sessão vale só nesta aba */
  }
}

export class ApiError extends Error {
  readonly status: number;
  /** Corpo da resposta de erro (ex.: `retryAfter` do modo lento). */
  readonly data?: unknown;
  constructor(status: number, message: string, data?: unknown) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

let unauthorizedHandler: (() => void) | null = null;
export function onUnauthorized(handler: () => void) {
  unauthorizedHandler = handler;
}

/** Envia um arquivo cru com progresso (fetch não informa progresso de envio). */
export function uploadFile<T>(path: string, file: File, onProgress: (loaded: number) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api${path}`);
    const token = getToken();
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    // Tipo real à parte: com application/octet-stream o servidor nunca tenta ler o corpo como JSON.
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.setRequestHeader('X-File-Type', file.type || 'application/octet-stream');
    xhr.setRequestHeader('X-Filename', encodeURIComponent(file.name || 'arquivo'));
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onerror = () => reject(new ApiError(0, 'Não foi possível falar com o servidor.'));
    xhr.onload = () => {
      let data: unknown = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        /* sem corpo */
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data as T);
      else {
        if (xhr.status === 401 && token) unauthorizedHandler?.();
        reject(new ApiError(xhr.status, (data as { error?: string } | null)?.error ?? `Erro ${xhr.status}`, data));
      }
    };
    xhr.send(file);
  });
}

export async function api<T>(
  path: string,
  options: { method?: string; body?: unknown; file?: Blob } = {},
): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {};
  let body: BodyInit | undefined;
  if (options.file) {
    // Envio de imagem: os bytes crus no corpo.
    headers['Content-Type'] = options.file.type || 'application/octet-stream';
    body = options.file;
  } else if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }
  if (token) headers.Authorization = `Bearer ${token}`;

  let res: Response;
  try {
    res = await fetch(`/api${path}`, { method: options.method ?? 'GET', headers, body });
  } catch {
    throw new ApiError(0, 'Não foi possível falar com o servidor.');
  }

  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => null)) as { error?: string } | null;
  if (!res.ok) {
    if (res.status === 401 && token && !path.startsWith('/auth/')) unauthorizedHandler?.();
    throw new ApiError(res.status, data?.error ?? `Erro ${res.status}`, data);
  }
  return data as T;
}
