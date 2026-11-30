import type { ErrorRequestHandler, Request } from 'express';
import type { z } from 'zod';

export class HttpError extends Error {
  readonly status: number;
  /** Campos extras no corpo da resposta (ex.: `retryAfter` do modo lento). */
  readonly extra?: Record<string, unknown>;
  constructor(status: number, message: string, extra?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

/** Valida o corpo com zod e devolve a primeira mensagem de erro em português. */
export function parse<S extends z.ZodType>(schema: S, data: unknown): z.output<S> {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new HttpError(400, result.error.issues[0]?.message ?? 'Dados inválidos');
  }
  return result.data;
}

export function currentUserId(req: Request): string {
  if (!req.userId) throw new HttpError(401, 'Não autenticado');
  return req.userId;
}

/** Parâmetro de rota sempre como string (Express 5 tipa como string | string[]). */
export const param = (req: Request, name: string): string => String(req.params[name] ?? '');

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message, ...err.extra });
    return;
  }
  if (err?.type === 'entity.too.large') {
    const mb = typeof err.limit === 'number' ? Math.round(err.limit / (1024 * 1024)) : 2;
    res.status(413).json({ error: `Arquivo grande demais (máximo de ${mb} MB).` });
    return;
  }
  const status = typeof err?.status === 'number' ? err.status : 500;
  if (status >= 500) console.error(err);
  res.status(status).json({
    error: status >= 500 ? 'Erro interno do servidor' : 'Requisição inválida',
  });
};
