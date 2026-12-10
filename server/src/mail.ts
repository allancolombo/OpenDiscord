/**
 * Envio de e-mail (A1). A configuração de SMTP pode vir de duas fontes, nesta ordem:
 *   1. O banco (app_settings.mail_config), editável pelo painel de superadmin. Vence quando tem host.
 *   2. As variáveis de ambiente SMTP_URL e MAIL_FROM (o jeito antigo; continua valendo).
 * Sem nenhuma das duas, os e-mails não saem: o conteúdo vai para o log do servidor (bom para
 * desenvolvimento). Os e-mails saem com a cara do app (template HTML, logo embutida) e um texto
 * simples junto, para quem abre num cliente antigo.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import nodemailer, { type Transporter } from 'nodemailer';
import { MAIL_FROM, PUBLIC_URL, SERVER_ROOT, SMTP_URL, WEB_DIST } from './config.js';
import { q } from './db.js';

/** Configuração de SMTP guardada no banco (editável no painel). A senha fica aqui em claro. */
export interface MailConfig {
  host: string;
  port: number;
  /** true = TLS direto (porta 465); false = STARTTLS (porta 587). */
  secure: boolean;
  user: string;
  pass: string;
  /** Remetente, ex.: `Concord <no-reply@seudominio.com>`. */
  from: string;
}

const SETTING_KEY = 'mail_config';

let stored: MailConfig | null = null;
let transport: Transporter | null = null;

/** Lê a config do banco para a memória (chamado uma vez no start). */
export async function loadMailConfig() {
  const row = await q.one<{ value: string }>('SELECT value FROM app_settings WHERE key = $1', SETTING_KEY);
  stored = row ? (safeParse(row.value) ?? null) : null;
  transport = null;
}

function safeParse(value: string): MailConfig | null {
  try {
    const o = JSON.parse(value) as Partial<MailConfig>;
    if (!o || typeof o.host !== 'string' || !o.host.trim()) return null;
    return {
      host: o.host.trim(),
      port: Number(o.port) || 587,
      secure: !!o.secure,
      user: typeof o.user === 'string' ? o.user : '',
      pass: typeof o.pass === 'string' ? o.pass : '',
      from: typeof o.from === 'string' && o.from.trim() ? o.from.trim() : MAIL_FROM,
    };
  } catch {
    return null;
  }
}

/** Troca a config no banco (ou apaga, com null) e zera o transporte em cache. */
export async function saveMailConfig(config: MailConfig | null) {
  if (config) {
    await q.run(
      `INSERT INTO app_settings (key, value) VALUES ($1, $2)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      SETTING_KEY,
      JSON.stringify(config),
    );
    stored = config;
  } else {
    await q.run('DELETE FROM app_settings WHERE key = $1', SETTING_KEY);
    stored = null;
  }
  transport = null;
}

/** A config atual guardada no banco (com a senha), ou null. Para o painel reusar a senha salva. */
export const getMailConfig = (): MailConfig | null => stored;

/** De onde sai o e-mail agora: do banco, do ambiente (SMTP_URL) ou de lugar nenhum. */
export type MailSource = 'db' | 'env' | 'none';

export function mailSource(): MailSource {
  if (stored?.host) return 'db';
  if (SMTP_URL) return 'env';
  return 'none';
}

export const emailConfigured = () => mailSource() !== 'none';

/** Remetente efetivo (o do banco, senão o do ambiente). */
export function mailFrom(): string {
  return stored?.from || MAIL_FROM;
}

/**
 * O que o painel mostra: a config atual, sem revelar a senha (só se existe). `envSmtpUrl` diz se o
 * ambiente tem SMTP_URL, para a tela explicar quando o banco está vazio mas o ambiente não.
 */
export function mailStatus() {
  return {
    source: mailSource(),
    from: mailFrom(),
    publicUrl: PUBLIC_URL,
    envSmtpConfigured: !!SMTP_URL,
    config: stored
      ? { host: stored.host, port: stored.port, secure: stored.secure, user: stored.user, from: stored.from, hasPassword: !!stored.pass }
      : null,
  };
}

function getTransport(): Transporter | null {
  if (transport) return transport;
  if (stored?.host) {
    transport = nodemailer.createTransport({
      host: stored.host,
      port: stored.port,
      secure: stored.secure,
      auth: stored.user ? { user: stored.user, pass: stored.pass } : undefined,
    });
  } else if (SMTP_URL) {
    transport = nodemailer.createTransport(SMTP_URL);
  }
  return transport;
}

/** A logo do Concord embutida no e-mail (sem depender de URL hospedada). Null se não achar o arquivo. */
function logoAttachment(): { filename: string; path: string; cid: string } | null {
  const candidates = [
    path.join(WEB_DIST, 'icon-192.png'),
    path.resolve(SERVER_ROOT, '../web/public/icon-192.png'),
    path.resolve(SERVER_ROOT, '../web/src/assets/logo.png'),
  ];
  const file = candidates.find((p) => existsSync(p));
  return file ? { filename: 'concord.png', path: file, cid: 'concord-logo' } : null;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

interface EmailParts {
  heading: string;
  /** Parágrafos (texto puro); no HTML cada um vira um <p>. */
  paragraphs: string[];
  button?: { label: string; href: string };
  /** Link mostrado por extenso, para colar no navegador (acompanha o botão). */
  rawLink?: string;
  footer?: string;
}

/** Monta o e-mail com a cara do app: devolve o texto puro e o HTML (com a logo embutida). */
function renderEmail(parts: EmailParts, hasLogo: boolean): { text: string; html: string } {
  const text = [
    parts.heading,
    '',
    ...parts.paragraphs,
    ...(parts.button ? ['', parts.rawLink ?? parts.button.href] : []),
    ...(parts.footer ? ['', parts.footer] : []),
  ].join('\n');

  const logo = hasLogo
    ? `<img src="cid:concord-logo" width="36" height="36" alt="" style="display:block;border-radius:9px;" />`
    : `<div style="width:36px;height:36px;background:#10b4af;border-radius:9px;text-align:center;line-height:36px;color:#04342c;font-size:20px;font-weight:600;">C</div>`;
  const paragraphs = parts.paragraphs
    .map((p) => `<p style="margin:0 0 14px;color:#b7bfcf;font-size:15px;line-height:1.7;">${esc(p)}</p>`)
    .join('');
  const button = parts.button
    ? `<p style="margin:20px 0 8px;"><a href="${esc(parts.button.href)}" style="display:inline-block;background:#10b4af;color:#04342c;font-size:15px;font-weight:600;text-decoration:none;padding:12px 22px;border-radius:9px;">${esc(parts.button.label)}</a></p>`
    : '';
  const rawLink =
    parts.button && parts.rawLink
      ? `<p style="margin:8px 0 0;color:#7d8799;font-size:13px;line-height:1.6;">Ou cole este endereço no navegador:<br><span style="color:#b7bfcf;word-break:break-all;">${esc(parts.rawLink)}</span></p>`
      : '';
  const footer = parts.footer
    ? `<div style="border-top:1px solid rgba(255,255,255,0.08);margin-top:20px;padding-top:16px;color:#7d8799;font-size:13px;line-height:1.6;">${esc(parts.footer)}</div>`
    : '';

  const html = `<!doctype html><html><body style="margin:0;padding:0;background:#0b0d12;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0b0d12;padding:24px 0;">
    <tr><td align="center">
      <table role="presentation" cellpadding="0" cellspacing="0" style="width:480px;max-width:92%;border-collapse:collapse;background:#181c25;border:1px solid rgba(255,255,255,0.08);border-radius:14px;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
        <tr><td style="padding:28px 32px 0;">
          <table role="presentation" cellpadding="0" cellspacing="0"><tr>
            <td style="vertical-align:middle;">${logo}</td>
            <td style="padding-left:10px;color:#eef1f7;font-size:17px;font-weight:600;vertical-align:middle;">Concord</td>
          </tr></table>
        </td></tr>
        <tr><td style="padding:22px 32px 6px;color:#eef1f7;font-size:20px;font-weight:600;">${esc(parts.heading)}</td></tr>
        <tr><td style="padding:0 32px 24px;">${paragraphs}${button}${rawLink}${footer}</td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;
  return { text, html };
}

/** Envio cru: usa o transporte efetivo; sem transporte, escreve no log (desenvolvimento). */
export async function sendMail(to: string, subject: string, parts: EmailParts) {
  const t = getTransport();
  const logo = logoAttachment();
  const { text, html } = renderEmail(parts, !!logo);
  if (!t) {
    console.log(`[e-mail] (SMTP não configurado; o e-mail não foi enviado)\n  para: ${to}\n  assunto: ${subject}\n  ${text.replace(/\n/g, '\n  ')}`);
    return;
  }
  await t.sendMail({ from: mailFrom(), to, subject, text, html, attachments: logo ? [{ ...logo, cid: logo.cid }] : [] });
}

/**
 * Manda um e-mail de teste para `to`. Diferente de sendMail, estoura o erro em vez de só logar,
 * para o painel mostrar o que deu errado. Exige um transporte configurado.
 */
export async function sendTestMail(to: string) {
  const t = getTransport();
  if (!t) throw new Error('Configure o SMTP antes de enviar o teste.');
  const logo = logoAttachment();
  const { text, html } = renderEmail(
    {
      heading: 'E-mail de teste',
      paragraphs: [
        'Se você está lendo isto, o envio de e-mail do Concord está funcionando. 🎉',
        `Remetente: ${mailFrom()}`,
      ],
      footer: 'Mensagem enviada pelo painel de administração do Concord.',
    },
    !!logo,
  );
  await t.sendMail({ from: mailFrom(), to, subject: 'Teste de e-mail do Concord', text, html, attachments: logo ? [{ ...logo, cid: logo.cid }] : [] });
}
