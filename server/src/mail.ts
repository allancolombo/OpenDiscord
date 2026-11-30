/**
 * Envio de e-mail (A1). Com SMTP_URL configurado, manda pelo servidor SMTP;
 * sem ele, escreve o e-mail no log (assim dá para testar a recuperação de senha
 * localmente sem servidor de e-mail).
 */
import nodemailer, { type Transporter } from 'nodemailer';
import { MAIL_FROM, SMTP_URL } from './config.js';

let transport: Transporter | null = null;

export const emailConfigured = () => !!SMTP_URL;

export async function sendMail(to: string, subject: string, text: string) {
  if (!SMTP_URL) {
    console.log(`[e-mail] (SMTP_URL não configurado; o e-mail não foi enviado)\n  para: ${to}\n  assunto: ${subject}\n  ${text.replace(/\n/g, '\n  ')}`);
    return;
  }
  transport ??= nodemailer.createTransport(SMTP_URL);
  await transport.sendMail({ from: MAIL_FROM, to, subject, text });
}
