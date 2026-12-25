/**
 * A conta do próprio Concord: um perfil oficial que manda mensagem privada para cada pessoa quando há
 * algo importante a dizer (concordLetters.ts). Não é de ninguém, não tem senha nem token e não entra em
 * servidores. Não recebe respostas: a conversa é só de aviso.
 */
import { randomUUID } from 'node:crypto';
import { NO_PASSWORD } from './auth.js';
import { AVATAR_FRAME_MS, concordAvatarFrames, concordBackground, concordBanner } from './botArt/concordArt.js';
import { ensureBotProfile, svgFramesToGif, svgToWebp, type BotProfileSpec } from './botProfile.js';
import { rememberBot, rememberOfficial } from './bots.js';
import { q, tx } from './db.js';
import { allowBuiltinBot } from './turbo.js';

/** Em app_settings: o id da conta. É por ele que se acha, nunca pelo nome (que poderia ser de alguém). */
const SETTING = 'concord_account';
const COLOR = '#ff3d7f';

const PROFILE: BotProfileSpec = {
  version: '1',
  avatar: () => svgFramesToGif(concordAvatarFrames(), 320, AVATAR_FRAME_MS),
  banner: () => svgToWebp(concordBanner()),
  background: () => svgToWebp(concordBackground()),
  bio: 'Oi, sou o Concord. Apareço por aqui quando tenho novidade. Nunca peço senha nem código.',
  style: {
    theme: { primary: '#ff3d7f', accent: '#1b0a30' },
    nameFont: 'arredondada',
    nameColor: { from: '#ff3d7f', to: '#c6ff2e' },
  },
};

const find = () =>
  q.one<{ id: string }>('SELECT u.id FROM app_settings s JOIN users u ON u.id = s.value WHERE s.key = $1 AND u.deleted_at IS NULL', SETTING);

async function create(): Promise<string> {
  const id = randomUUID();
  for (let attempt = 0; ; attempt++) {
    // O nome pode já ser de alguém: aí o do perfil ganha um complemento.
    const username = attempt === 0 ? 'concord' : attempt === 1 ? 'concord_oficial' : `concord_${Math.floor(1000 + Math.random() * 9000)}`;
    try {
      await tx(async (t) => {
        await t.run(
          `INSERT INTO users (id, username, display_name, password_hash, avatar_color, created_at, is_bot)
           VALUES ($1, $2, 'Concord', $3, $4, $5, TRUE)`,
          id,
          username,
          NO_PASSWORD,
          COLOR,
          Date.now(),
        );
        // Outra cópia do servidor criou antes: a chave repetida desfaz esta.
        await t.run('INSERT INTO app_settings (key, value) VALUES ($1, $2)', SETTING, id);
      });
      console.log(`[concord] perfil oficial criado: @${username}`);
      return id;
    } catch (err) {
      if ((err as { code?: string }).code !== '23505') throw err;
      const other = await find();
      if (other) return other.id;
      if (attempt >= 6) throw err;
    }
  }
}

/** Ao subir o servidor: acha (ou cria) a conta e põe a foto. Devolve o id. */
export async function ensureConcord(): Promise<string> {
  const id = (await find())?.id ?? (await create());
  rememberBot(id);
  rememberOfficial(id);
  allowBuiltinBot(id);
  await ensureBotProfile(id, 'concord', PROFILE, COLOR).catch((err: Error) =>
    console.error(`[concord] não consegui colocar a foto do perfil: ${err.message}`),
  );
  return id;
}
