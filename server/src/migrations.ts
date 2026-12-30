/**
 * Migrações do banco, aplicadas em ordem na inicialização. Nunca edite uma
 * migração já publicada: crie uma nova com o próximo número.
 */
export const MIGRATIONS: { version: number; name: string; sql: string }[] = [
  {
    version: 1,
    name: 'schema inicial',
    sql: `
CREATE TABLE app_settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Imagens enviadas (foto de perfil, ícone de servidor).
CREATE TABLE media (
  id         TEXT PRIMARY KEY,
  owner_id   TEXT,
  mime       TEXT NOT NULL,
  size       INTEGER NOT NULL,
  data       BYTEA NOT NULL,
  created_at BIGINT NOT NULL
);

CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  username      TEXT NOT NULL,
  display_name  TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  avatar_color  TEXT NOT NULL,
  avatar_id     TEXT REFERENCES media(id) ON DELETE SET NULL,
  created_at    BIGINT NOT NULL
);
CREATE UNIQUE INDEX users_username_lower_idx ON users (lower(username));

CREATE TABLE servers (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  owner_id    TEXT NOT NULL REFERENCES users(id),
  invite_code TEXT NOT NULL UNIQUE,
  icon_id     TEXT REFERENCES media(id) ON DELETE SET NULL,
  created_at  BIGINT NOT NULL
);

CREATE TABLE members (
  server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  user_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  joined_at BIGINT NOT NULL,
  PRIMARY KEY (server_id, user_id)
);
CREATE INDEX members_user_idx ON members (user_id);

-- position: maior = mais alto na hierarquia. O @everyone (is_default) fica sempre em 0.
CREATE TABLE roles (
  id          TEXT PRIMARY KEY,
  server_id   TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  color       TEXT,
  position    INTEGER NOT NULL,
  permissions INTEGER NOT NULL DEFAULT 0,
  hoist       BOOLEAN NOT NULL DEFAULT FALSE,
  is_default  BOOLEAN NOT NULL DEFAULT FALSE,
  created_at  BIGINT NOT NULL
);
CREATE INDEX roles_server_idx ON roles (server_id);
CREATE UNIQUE INDEX roles_one_default_idx ON roles (server_id) WHERE is_default;

CREATE TABLE member_roles (
  server_id TEXT NOT NULL,
  user_id   TEXT NOT NULL,
  role_id   TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  PRIMARY KEY (server_id, user_id, role_id),
  FOREIGN KEY (server_id, user_id) REFERENCES members(server_id, user_id) ON DELETE CASCADE
);

CREATE TABLE bans (
  server_id  TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason     TEXT,
  banned_by  TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (server_id, user_id)
);

CREATE TABLE channels (
  id         TEXT PRIMARY KEY,
  server_id  TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  type       TEXT NOT NULL CHECK (type IN ('text', 'voice')),
  position   INTEGER NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL
);
CREATE INDEX channels_server_idx ON channels (server_id);

CREATE TABLE messages (
  id         BIGSERIAL PRIMARY KEY,
  channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  author_id  TEXT NOT NULL REFERENCES users(id),
  content    TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  edited_at  BIGINT
);
CREATE INDEX messages_channel_idx ON messages (channel_id, id);
`,
  },
  {
    version: 2,
    name: 'respostas a mensagens',
    sql: `
-- Sem chave estrangeira de propósito: se a original for apagada, a resposta
-- continua sabendo que era uma resposta e mostra "mensagem apagada".
ALTER TABLE messages ADD COLUMN reply_to_id BIGINT;
ALTER TABLE messages ADD COLUMN reply_mention BOOLEAN NOT NULL DEFAULT TRUE;
CREATE INDEX messages_reply_to_idx ON messages (reply_to_id) WHERE reply_to_id IS NOT NULL;
`,
  },
  {
    version: 3,
    name: 'reações',
    sql: `
CREATE TABLE reactions (
  message_id BIGINT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji      TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (message_id, emoji, user_id)
);
-- Adicionar reações (1 << 13) passa a valer para todos em todos os servidores.
UPDATE roles SET permissions = permissions | 8192 WHERE is_default;
`,
  },
  {
    version: 4,
    name: 'anexos',
    sql: `
-- O arquivo fica em disco (UPLOADS_DIR/<id>); aqui só os metadados.
-- message_id nulo = enviado mas ainda não publicado numa mensagem.
CREATE TABLE attachments (
  id          TEXT PRIMARY KEY,
  message_id  BIGINT REFERENCES messages(id) ON DELETE CASCADE,
  channel_id  TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  uploader_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  filename    TEXT NOT NULL,
  mime        TEXT NOT NULL,
  size        BIGINT NOT NULL,
  position    INTEGER NOT NULL DEFAULT 0,
  created_at  BIGINT NOT NULL
);
CREATE INDEX attachments_message_idx ON attachments (message_id);
CREATE INDEX attachments_pending_idx ON attachments (created_at) WHERE message_id IS NULL;
-- Anexar arquivos (1 << 14) passa a valer para todos em todos os servidores.
UPDATE roles SET permissions = permissions | 16384 WHERE is_default;
`,
  },
  {
    version: 5,
    name: 'apelidos',
    sql: `
ALTER TABLE members ADD COLUMN nickname TEXT;
-- Mudar o próprio apelido (1 << 15) passa a valer para todos em todos os servidores.
UPDATE roles SET permissions = permissions | 32768 WHERE is_default;
`,
  },
  {
    version: 6,
    name: 'tópico do canal',
    sql: `ALTER TABLE channels ADD COLUMN topic TEXT;`,
  },
  {
    version: 7,
    name: 'silenciar e ensurdecer no servidor',
    sql: `
ALTER TABLE members ADD COLUMN voice_muted BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE members ADD COLUMN voice_deafened BOOLEAN NOT NULL DEFAULT FALSE;
`,
  },
  {
    version: 8,
    name: 'categorias de canal',
    sql: `
ALTER TABLE channels DROP CONSTRAINT IF EXISTS channels_type_check;
ALTER TABLE channels ADD CONSTRAINT channels_type_check CHECK (type IN ('text', 'voice', 'category'));
ALTER TABLE channels ADD COLUMN parent_id TEXT REFERENCES channels(id) ON DELETE SET NULL;
CREATE INDEX channels_parent_idx ON channels (parent_id);
-- Servidores existentes mantêm a mesma cara: os canais vão para "Canais de texto" e "Canais de voz".
INSERT INTO channels (id, server_id, name, type, position, created_at)
  SELECT gen_random_uuid()::text, s.id, g.name, 'category', g.pos, (extract(epoch FROM now()) * 1000)::bigint
    FROM servers s
    CROSS JOIN (VALUES ('Canais de texto', 'text', 0), ('Canais de voz', 'voice', 1)) AS g(name, kind, pos)
   WHERE EXISTS (SELECT 1 FROM channels c WHERE c.server_id = s.id AND c.type = g.kind);
UPDATE channels c
   SET parent_id = cat.id
  FROM channels cat
 WHERE cat.server_id = c.server_id
   AND cat.type = 'category'
   AND c.type IN ('text', 'voice')
   AND cat.name = CASE c.type WHEN 'text' THEN 'Canais de texto' ELSE 'Canais de voz' END;
`,
  },
  {
    version: 9,
    name: 'ordem dos servidores por pessoa',
    sql: `ALTER TABLE members ADD COLUMN sort_position INTEGER;`,
  },
  {
    version: 10,
    name: 'permissões por canal',
    sql: `
CREATE TABLE channel_overwrites (
  channel_id  TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('role', 'member')),
  target_id   TEXT NOT NULL,
  allow       INTEGER NOT NULL DEFAULT 0,
  deny        INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (channel_id, target_type, target_id)
);
-- Ver canais (1 << 19) passa a valer para todos em todos os servidores.
UPDATE roles SET permissions = permissions | 524288 WHERE is_default;
`,
  },
  {
    version: 11,
    name: 'menções',
    sql: `
ALTER TABLE messages ADD COLUMN mention_users TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE messages ADD COLUMN mention_roles TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE messages ADD COLUMN mention_everyone BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE roles ADD COLUMN mentionable BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX messages_mention_users_idx ON messages USING GIN (mention_users);
`,
  },
  {
    version: 12,
    name: 'mensagens lidas',
    sql: `
CREATE TABLE read_states (
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel_id   TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  last_read_id BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, channel_id)
);
-- Quem já é membro começa com tudo lido.
INSERT INTO read_states (user_id, channel_id, last_read_id)
  SELECT m.user_id, c.id, COALESCE((SELECT max(id) FROM messages x WHERE x.channel_id = c.id), 0)
    FROM members m JOIN channels c ON c.server_id = m.server_id AND c.type = 'text';
`,
  },
  {
    version: 13,
    name: 'preferências de notificação',
    sql: `
CREATE TABLE notification_prefs (
  user_id           TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_type       TEXT NOT NULL CHECK (target_type IN ('server', 'channel')),
  target_id         TEXT NOT NULL,
  level             TEXT CHECK (level IN ('all', 'mentions', 'none')),
  muted_until       BIGINT,
  suppress_everyone BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (user_id, target_type, target_id)
);
`,
  },
  {
    version: 14,
    name: 'castigo temporário',
    sql: `ALTER TABLE members ADD COLUMN timeout_until BIGINT;`,
  },
  {
    version: 15,
    name: 'registro de auditoria',
    sql: `
      CREATE TABLE audit_log (
        id TEXT PRIMARY KEY,
        server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
        actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        action TEXT NOT NULL,
        target_type TEXT,
        target_id TEXT,
        target_name TEXT,
        changes JSONB,
        reason TEXT,
        created_at BIGINT NOT NULL
      );
      CREATE INDEX audit_log_server_idx ON audit_log (server_id, created_at DESC);
    `,
  },
  {
    version: 16,
    name: 'amigos e pedidos de amizade',
    // Uma linha por ponto de vista: amizade e pedido têm as duas pontas; bloqueio (D3) só a de quem bloqueou.
    sql: `
      CREATE TABLE relationships (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        target_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('friend', 'outgoing', 'incoming', 'blocked')),
        since BIGINT NOT NULL,
        PRIMARY KEY (user_id, target_id)
      );
      CREATE INDEX relationships_target_idx ON relationships (target_id);
    `,
  },
  {
    version: 17,
    name: 'mensagens diretas',
    // Conversa privada é um canal sem servidor (tipo 'dm'): reaproveita mensagens, anexos, reações e lidas.
    sql: `
      ALTER TABLE channels ALTER COLUMN server_id DROP NOT NULL;
      ALTER TABLE channels DROP CONSTRAINT channels_type_check;
      ALTER TABLE channels ADD CONSTRAINT channels_type_check CHECK (type IN ('text', 'voice', 'category', 'dm'));
      ALTER TABLE channels ADD CONSTRAINT channels_dm_no_server CHECK ((type = 'dm') = (server_id IS NULL));
      ALTER TABLE channels ADD COLUMN dm_key TEXT UNIQUE;
      CREATE TABLE dm_participants (
        channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        open BOOLEAN NOT NULL DEFAULT TRUE,
        PRIMARY KEY (channel_id, user_id)
      );
      CREATE INDEX dm_participants_user_idx ON dm_participants (user_id);
    `,
  },
  {
    version: 18,
    name: 'status escolhido pela pessoa',
    sql: `ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'online'
            CHECK (status IN ('online', 'idle', 'dnd', 'invisible'));`,
  },
  {
    version: 19,
    name: 'sessões e troca de senha',
    sql: `
      CREATE TABLE sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at BIGINT NOT NULL,
        last_seen_at BIGINT NOT NULL,
        user_agent TEXT,
        ip TEXT
      );
      CREATE INDEX sessions_user_idx ON sessions (user_id);
      -- Tokens antigos (sem sessão) emitidos antes disto deixam de valer quando a pessoa
      -- troca a senha ou encerra as outras sessões.
      ALTER TABLE users ADD COLUMN sessions_reset_at BIGINT NOT NULL DEFAULT 0;
    `,
  },
  {
    version: 20,
    name: 'e-mail e recuperação de senha',
    sql: `
      ALTER TABLE users ADD COLUMN email TEXT;
      ALTER TABLE users ADD COLUMN email_verified BOOLEAN NOT NULL DEFAULT FALSE;
      CREATE UNIQUE INDEX users_email_lower_idx ON users (lower(email)) WHERE email IS NOT NULL;
      -- Só o hash do token fica guardado: quem lê o banco não consegue usar os links.
      CREATE TABLE email_tokens (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('verify', 'reset')),
        email TEXT NOT NULL,
        expires_at BIGINT NOT NULL
      );
      CREATE INDEX email_tokens_user_idx ON email_tokens (user_id);
    `,
  },
  {
    version: 21,
    name: 'prévia de links',
    sql: `
      ALTER TABLE messages ADD COLUMN embeds JSONB NOT NULL DEFAULT '[]';
      ALTER TABLE messages ADD COLUMN embeds_suppressed BOOLEAN NOT NULL DEFAULT FALSE;
      -- Cache por endereço (data NULL = a página não tem prévia), para não buscar de novo a cada mensagem.
      CREATE TABLE link_previews (
        url TEXT PRIMARY KEY,
        data JSONB,
        fetched_at BIGINT NOT NULL
      );
    `,
  },
  {
    version: 22,
    name: 'mensagens fixadas e mensagens de sistema',
    sql: `
      -- 'default' = mensagem comum; os outros tipos são avisos automáticos (M8, M12).
      ALTER TABLE messages ADD COLUMN type TEXT NOT NULL DEFAULT 'default';
      ALTER TABLE messages ADD COLUMN pinned_at BIGINT;
      ALTER TABLE messages ADD COLUMN pinned_by TEXT REFERENCES users(id) ON DELETE SET NULL;
      CREATE INDEX messages_pinned_idx ON messages (channel_id, pinned_at DESC) WHERE pinned_at IS NOT NULL;
    `,
  },
  {
    version: 23,
    name: 'busca de mensagens',
    sql: `
      -- Tira acentos (sem depender da extensão unaccent): "função" e "funcao" acham o mesmo.
      CREATE FUNCTION od_unaccent(t TEXT) RETURNS TEXT LANGUAGE sql IMMUTABLE PARALLEL SAFE AS 'SELECT translate(lower(t),
          ''áàâãäåāăąçćčďéèêëēėęěíìîïīįñńňóòôõöøōőřśšşťúùûüūůűųýÿžźż'',
          ''aaaaaaaaacccdeeeeeeeeiiiiiinnnoooooooorsssttuuuuuuuuyyzzz'')';
      CREATE INDEX messages_search_idx ON messages USING GIN (to_tsvector('simple', od_unaccent(content)));
    `,
  },
  {
    version: 24,
    name: 'avisos do sistema',
    sql: `
      ALTER TABLE servers ADD COLUMN system_channel_id TEXT REFERENCES channels(id) ON DELETE SET NULL;
      ALTER TABLE servers ADD COLUMN system_join BOOLEAN NOT NULL DEFAULT TRUE;
      UPDATE servers s SET system_channel_id = (
        SELECT c.id FROM channels c WHERE c.server_id = s.id AND c.type = 'text' ORDER BY c.position, c.created_at LIMIT 1
      );
    `,
  },
  {
    version: 25,
    name: 'emojis personalizados',
    sql: `
      -- O id do emoji é o id da imagem em media: o texto <:nome:id> já aponta para /api/media/id.
      CREATE TABLE emojis (
        id         TEXT PRIMARY KEY REFERENCES media(id) ON DELETE CASCADE,
        server_id  TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
        name       TEXT NOT NULL,
        animated   BOOLEAN NOT NULL DEFAULT FALSE,
        created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at BIGINT NOT NULL
      );
      CREATE UNIQUE INDEX emojis_name_idx ON emojis (server_id, lower(name));
      -- Gerenciar emojis (1 << 24) vai para quem já gerencia o servidor.
      UPDATE roles SET permissions = permissions | 16777216 WHERE permissions & 2 <> 0;
    `,
  },
  {
    version: 26,
    name: 'caixa de menções',
    sql: `
      -- Menções que a pessoa tirou da caixa (a mensagem continua no canal).
      CREATE TABLE mention_dismissals (
        user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        message_id BIGINT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        PRIMARY KEY (user_id, message_id)
      );
      CREATE INDEX messages_mention_roles_idx ON messages USING GIN (mention_roles);
      CREATE INDEX messages_mention_everyone_idx ON messages (channel_id, id) WHERE mention_everyone;
    `,
  },
  {
    version: 27,
    name: 'grupos privados',
    sql: `
      -- Grupo privado (D4): conversa 'dm' com até 10 pessoas, nome e ícone opcionais e um dono.
      ALTER TABLE channels ADD COLUMN dm_group BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE channels ADD COLUMN dm_owner_id TEXT REFERENCES users(id) ON DELETE SET NULL;
      ALTER TABLE channels ADD COLUMN icon_id TEXT;
      ALTER TABLE dm_participants ADD COLUMN joined_at BIGINT NOT NULL DEFAULT 0;
    `,
  },
  {
    version: 28,
    name: 'privacidade de contato',
    sql: `
      -- D6: quem pode mandar mensagem direta e pedido de amizade.
      ALTER TABLE users ADD COLUMN dm_policy TEXT NOT NULL DEFAULT 'servers' CHECK (dm_policy IN ('servers', 'friends'));
      ALTER TABLE users ADD COLUMN dm_requests BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE users ADD COLUMN fr_everyone BOOLEAN NOT NULL DEFAULT TRUE;
      ALTER TABLE users ADD COLUMN fr_fof BOOLEAN NOT NULL DEFAULT TRUE;
      ALTER TABLE users ADD COLUMN fr_servers BOOLEAN NOT NULL DEFAULT TRUE;
      -- Solicitação de mensagem: NULL = conversa normal, TRUE = esperando aceitar, FALSE = aceita.
      ALTER TABLE dm_participants ADD COLUMN request BOOLEAN;
    `,
  },
  {
    version: 29,
    name: 'cartão de perfil',
    sql: `
      -- U3/U5: "sobre mim", pronomes e banner (cor ou imagem).
      ALTER TABLE users ADD COLUMN bio TEXT NOT NULL DEFAULT '';
      ALTER TABLE users ADD COLUMN pronouns TEXT NOT NULL DEFAULT '';
      ALTER TABLE users ADD COLUMN banner_color TEXT;
      ALTER TABLE users ADD COLUMN banner_id TEXT REFERENCES media(id) ON DELETE SET NULL;
    `,
  },
  {
    version: 30,
    name: 'status personalizado',
    sql: `
      -- U4: texto curto com emoji opcional e prazo para sumir (NULL = não some).
      ALTER TABLE users ADD COLUMN cs_text TEXT;
      ALTER TABLE users ADD COLUMN cs_emoji TEXT;
      ALTER TABLE users ADD COLUMN cs_expires BIGINT;
    `,
  },
  {
    version: 31,
    name: 'trocas de nome de usuário',
    sql: `
      -- A3: histórico das trocas, para limitar quantas cabem num período.
      CREATE TABLE username_changes (
        user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        old_name   TEXT NOT NULL,
        changed_at BIGINT NOT NULL
      );
      CREATE INDEX username_changes_user_idx ON username_changes (user_id, changed_at);
    `,
  },
  {
    version: 32,
    name: 'modo lento',
    sql: `
      -- MD4: intervalo mínimo (segundos) entre mensagens de cada pessoa no canal; 0 = desligado.
      ALTER TABLE channels ADD COLUMN slowmode INTEGER NOT NULL DEFAULT 0;
      -- Última mensagem de cada pessoa em canais com modo lento.
      CREATE TABLE slowmode_last (
        channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
        user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        sent_at    BIGINT NOT NULL,
        PRIMARY KEY (channel_id, user_id)
      );
    `,
  },
  {
    version: 33,
    name: 'filtro automático',
    sql: `
      -- MD6: regras de moderação automática por servidor.
      CREATE TABLE automod_rules (
        id               TEXT PRIMARY KEY,
        server_id        TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
        name             TEXT NOT NULL,
        kind             TEXT NOT NULL CHECK (kind IN ('keyword', 'mentions', 'links', 'spam')),
        enabled          BOOLEAN NOT NULL DEFAULT TRUE,
        config           JSONB NOT NULL DEFAULT '{}',
        block            BOOLEAN NOT NULL DEFAULT TRUE,
        alert_channel_id TEXT REFERENCES channels(id) ON DELETE SET NULL,
        timeout_seconds  INTEGER NOT NULL DEFAULT 0,
        exempt_roles     TEXT[] NOT NULL DEFAULT '{}',
        exempt_channels  TEXT[] NOT NULL DEFAULT '{}',
        created_by       TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at       BIGINT NOT NULL
      );
      CREATE INDEX automod_rules_server_idx ON automod_rules (server_id);
    `,
  },
  {
    version: 34,
    name: 'convites avançados',
    sql: `
      -- S5: vários convites por servidor, com validade, limite de usos e acesso temporário.
      CREATE TABLE invites (
        code       TEXT PRIMARY KEY,
        server_id  TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
        creator_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at BIGINT NOT NULL,
        expires_at BIGINT,
        max_uses   INTEGER NOT NULL DEFAULT 0,
        uses       INTEGER NOT NULL DEFAULT 0,
        temporary  BOOLEAN NOT NULL DEFAULT FALSE
      );
      CREATE INDEX invites_server_idx ON invites (server_id, created_at DESC);
      -- O convite que já existia vira o convite padrão (sem prazo, sem limite), criado pelo dono.
      INSERT INTO invites (code, server_id, creator_id, created_at)
        SELECT invite_code, id, owner_id, created_at FROM servers;
      -- Quem entrou por convite temporário sai ao ficar offline (a não ser que ganhe um cargo).
      ALTER TABLE members ADD COLUMN temporary BOOLEAN NOT NULL DEFAULT FALSE;
    `,
  },
  {
    version: 35,
    name: 'ajustes do canal de voz',
    sql: `
      -- S6: limite de pessoas (0 = só o limite geral) e qualidade do áudio (bits/s) por canal de voz.
      ALTER TABLE channels ADD COLUMN user_limit INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE channels ADD COLUMN bitrate INTEGER NOT NULL DEFAULT 64000;
      -- Canal de ausentes: quem fica sem falar por afk_timeout segundos vai para ele.
      ALTER TABLE servers ADD COLUMN afk_channel_id TEXT REFERENCES channels(id) ON DELETE SET NULL;
      ALTER TABLE servers ADD COLUMN afk_timeout INTEGER NOT NULL DEFAULT 300;
    `,
  },
  {
    version: 36,
    name: 'pastas de servidores',
    sql: `
      -- S7: pastas na barra de servidores (de cada pessoa).
      CREATE TABLE server_folders (
        id         TEXT PRIMARY KEY,
        user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name       TEXT NOT NULL DEFAULT '',
        color      TEXT,
        created_at BIGINT NOT NULL
      );
      CREATE INDEX server_folders_user_idx ON server_folders (user_id);
      ALTER TABLE members ADD COLUMN folder_id TEXT REFERENCES server_folders(id) ON DELETE SET NULL;
    `,
  },
  {
    version: 37,
    name: 'desativar e excluir conta',
    sql: `
      -- A5: conta desativada (volta ao entrar de novo) e conta excluída (anônima, sem volta).
      ALTER TABLE users ADD COLUMN disabled_at BIGINT;
      ALTER TABLE users ADD COLUMN deleted_at BIGINT;
    `,
  },
  {
    version: 38,
    name: 'sons do painel por servidor e canal',
    sql: `
      -- Sons enviados para o painel de sons. O id é o da mídia (o áudio fica em media).
      -- channel_id NULL = vale no servidor todo; senão, só naquele canal de voz.
      CREATE TABLE sounds (
        id          TEXT PRIMARY KEY REFERENCES media(id) ON DELETE CASCADE,
        server_id   TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
        channel_id  TEXT REFERENCES channels(id) ON DELETE CASCADE,
        name        TEXT NOT NULL,
        emoji       TEXT,
        volume      REAL NOT NULL DEFAULT 1,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        created_by  TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at  BIGINT NOT NULL
      );
      CREATE INDEX sounds_server_idx ON sounds (server_id, created_at);
      -- Gerenciar sons (1 << 25) vai para quem já gerencia o servidor.
      UPDATE roles SET permissions = permissions | 33554432 WHERE permissions & 2 <> 0;
    `,
  },
  {
    version: 39,
    name: 'duração máxima dos sons por servidor',
    sql: `
      -- Até quantos milissegundos cada som enviado pode ter (ajuste do servidor, 1 a 30 s).
      ALTER TABLE servers ADD COLUMN sound_max_ms INTEGER NOT NULL DEFAULT 10000;
    `,
  },
  {
    version: 40,
    name: 'webhooks de entrada',
    sql: `
      CREATE TABLE webhooks (
        id TEXT PRIMARY KEY,
        channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        avatar_url TEXT,
        token_hash TEXT NOT NULL,
        created_at BIGINT NOT NULL,
        window_at BIGINT NOT NULL DEFAULT 0,
        window_count INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX webhooks_channel_idx ON webhooks (channel_id);
      ALTER TABLE messages ALTER COLUMN author_id DROP NOT NULL;
      ALTER TABLE messages ADD COLUMN webhook_id TEXT;
      ALTER TABLE messages ADD COLUMN webhook_name TEXT;
      ALTER TABLE messages ADD COLUMN webhook_avatar_url TEXT;
      ALTER TABLE messages ADD CONSTRAINT message_author_check CHECK (
        author_id IS NOT NULL OR (webhook_id IS NOT NULL AND webhook_name IS NOT NULL)
      );
    `,
  },
  {
    version: 41,
    name: 'jogos detectados pelo app desktop',
    sql: `
      -- Executáveis que o app para Windows viu em tela cheia. Só aparecem como "Jogando ..."
      -- depois que um admin aprova (status 'approved').
      CREATE TABLE games (
        exe           TEXT PRIMARY KEY,
        name          TEXT NOT NULL,
        status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
        first_seen    BIGINT NOT NULL,
        last_seen     BIGINT NOT NULL,
        seen_count    INTEGER NOT NULL DEFAULT 1,
        last_title    TEXT,
        first_user_id TEXT REFERENCES users(id) ON DELETE SET NULL
      );
    `,
  },
  {
    version: 42,
    name: 'superadmins',
    sql: `
      -- Contas do dono do Concord: todas as permissões em todos os servidores e o painel de admin.
      -- Só o script "npm run admin -w server" liga isto.
      ALTER TABLE users ADD COLUMN is_superadmin BOOLEAN NOT NULL DEFAULT FALSE;
    `,
  },
  {
    version: 43,
    name: 'ícone dos jogos e lista inicial',
    sql: `
      -- Imagem do jogo: a do executável (o app manda) ou uma enviada pelo admin (icon_custom).
      ALTER TABLE games ADD COLUMN icon_id TEXT REFERENCES media(id) ON DELETE SET NULL;
      ALTER TABLE games ADD COLUMN icon_custom BOOLEAN NOT NULL DEFAULT FALSE;
      -- Base inicial: jogos de PC populares, já aprovados (o admin corrige ou exclui no painel).
      INSERT INTO games (exe, name, status, first_seen, last_seen, seen_count) VALUES
        ('cs2.exe', 'Counter-Strike 2', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('valorant-win64-shipping.exe', 'VALORANT', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('league of legends.exe', 'League of Legends', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('dota2.exe', 'Dota 2', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('fortniteclient-win64-shipping.exe', 'Fortnite', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('minecraft.windows.exe', 'Minecraft', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('gta5.exe', 'Grand Theft Auto V', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('gta5_enhanced.exe', 'Grand Theft Auto V', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('r5apex.exe', 'Apex Legends', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('r5apex_dx12.exe', 'Apex Legends', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('tslgame.exe', 'PUBG: Battlegrounds', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('rocketleague.exe', 'Rocket League', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('rainbowsix.exe', 'Rainbow Six Siege', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('rainbowsix_vulkan.exe', 'Rainbow Six Siege', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('overwatch.exe', 'Overwatch 2', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('cod.exe', 'Call of Duty', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('robloxplayerbeta.exe', 'Roblox', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('eldenring.exe', 'ELDEN RING', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('rdr2.exe', 'Red Dead Redemption 2', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('cyberpunk2077.exe', 'Cyberpunk 2077', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('witcher3.exe', 'The Witcher 3: Wild Hunt', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('bg3.exe', 'Baldur''s Gate 3', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('bg3_dx11.exe', 'Baldur''s Gate 3', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('rustclient.exe', 'Rust', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('deadbydaylight-win64-shipping.exe', 'Dead by Daylight', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('destiny2.exe', 'Destiny 2', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('warframe.x64.exe', 'Warframe', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('pathofexile_x64.exe', 'Path of Exile', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('tf_win64.exe', 'Team Fortress 2', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('lostark.exe', 'Lost Ark', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('wow.exe', 'World of Warcraft', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('hearthstone.exe', 'Hearthstone', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('diablo iv.exe', 'Diablo IV', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('monsterhunterwilds.exe', 'Monster Hunter Wilds', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('monsterhunterworld.exe', 'Monster Hunter: World', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('helldivers2.exe', 'HELLDIVERS 2', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('palworld-win64-shipping.exe', 'Palworld', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('marvel-win64-shipping.exe', 'Marvel Rivals', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('escapefromtarkov.exe', 'Escape from Tarkov', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('sotgame.exe', 'Sea of Thieves', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('terraria.exe', 'Terraria', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('stardew valley.exe', 'Stardew Valley', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('valheim.exe', 'Valheim', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('ts4_x64.exe', 'The Sims 4', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('fc25.exe', 'EA SPORTS FC 25', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('bf2042.exe', 'Battlefield 2042', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('genshinimpact.exe', 'Genshin Impact', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('starrail.exe', 'Honkai: Star Rail', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('eurotrucks2.exe', 'Euro Truck Simulator 2', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('forzahorizon5.exe', 'Forza Horizon 5', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('hollow_knight.exe', 'Hollow Knight', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('aces.exe', 'War Thunder', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('brawlhalla.exe', 'Brawlhalla', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('phasmophobia.exe', 'Phasmophobia', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('lethal company.exe', 'Lethal Company', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('b1-win64-shipping.exe', 'Black Myth: Wukong', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('fallguys_client_game.exe', 'Fall Guys', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('discovery.exe', 'THE FINALS', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('albion-online.exe', 'Albion Online', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0),
        ('aoe2de_s.exe', 'Age of Empires II: Definitive Edition', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0)
      ON CONFLICT (exe) DO NOTHING;
    `,
  },
  {
    version: 44,
    name: 'cor dos jogos',
    sql: `
      -- Cor predominante da imagem do jogo (#rrggbb), para o degradê do card de quem está jogando.
      ALTER TABLE games ADD COLUMN color TEXT;
    `,
  },
  {
    version: 45,
    name: 'histórico de jogos',
    sql: `
      -- Cada vez que alguém jogou algo (o app desktop avisa quando começa e quando para).
      CREATE TABLE game_sessions (
        id         TEXT PRIMARY KEY,
        user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        exe        TEXT NOT NULL REFERENCES games(exe) ON DELETE CASCADE ON UPDATE CASCADE,
        started_at BIGINT NOT NULL,
        ended_at   BIGINT
      );
      CREATE INDEX game_sessions_user_idx ON game_sessions (user_id, started_at DESC);
    `,
  },
  {
    version: 46,
    name: 'anexos guardados no banco',
    sql: `
      -- Conteúdo dos anexos do chat (antes ficava em disco, UPLOADS_DIR/<id>). Tabela separada
      -- para as consultas de mensagens nunca carregarem os bytes. EXTERNAL = sem compressão,
      -- então ler um pedaço (Range de vídeo/áudio) não precisa descompactar o arquivo inteiro.
      CREATE TABLE attachment_data (
        id   TEXT PRIMARY KEY REFERENCES attachments(id) ON DELETE CASCADE,
        data BYTEA NOT NULL
      );
      ALTER TABLE attachment_data ALTER COLUMN data SET STORAGE EXTERNAL;
    `,
  },
  {
    version: 47,
    name: 'estatísticas do servidor',
    sql: `
      -- Painel do servidor: a cada 5 min, quantos estavam online e em chamada (90 dias).
      CREATE TABLE server_stats (
        server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
        at        BIGINT NOT NULL,
        online    INT NOT NULL,
        in_voice  INT NOT NULL,
        PRIMARY KEY (server_id, at)
      );
      CREATE INDEX audit_log_server_action_idx ON audit_log (server_id, action, created_at DESC);
    `,
  },
  {
    version: 48,
    name: 'reconhecimento automático dos jogos',
    sql: `
      -- Jogo na base externa (Steam/IGDB), ex. "steam:730" ou "igdb:1942". Executáveis com o mesmo id são o mesmo jogo.
      ALTER TABLE games ADD COLUMN external_id TEXT;
      -- O admin escreveu o nome: a busca automática não troca mais.
      ALTER TABLE games ADD COLUMN name_custom BOOLEAN NOT NULL DEFAULT FALSE;
      -- Melhores resultados da busca ([{id, name, image, score, source}]) e quando foi feita.
      ALTER TABLE games ADD COLUMN suggestions JSONB;
      ALTER TABLE games ADD COLUMN looked_up_at BIGINT;
      ALTER TABLE games ADD COLUMN match_score REAL;
      CREATE INDEX games_external_idx ON games (external_id);
      -- Palavras-chave: pedaço do executável/título → nome do jogo para buscar (o admin edita no painel).
      CREATE TABLE game_aliases (
        keyword     TEXT PRIMARY KEY,
        name        TEXT NOT NULL,
        external_id TEXT,
        created_at  BIGINT NOT NULL
      );
      INSERT INTO game_aliases (keyword, name, created_at) VALUES
        ('aoe2de', 'Age of Empires II: Definitive Edition', 0),
        ('aoe4', 'Age of Empires IV', 0),
        ('tslgame', 'PUBG: BATTLEGROUNDS', 0),
        ('r5apex', 'Apex Legends', 0),
        ('fortniteclient', 'Fortnite', 0),
        ('gta5', 'Grand Theft Auto V', 0),
        ('rdr2', 'Red Dead Redemption 2', 0),
        ('cs2', 'Counter-Strike 2', 0),
        ('valorant', 'VALORANT', 0),
        ('league of legends', 'League of Legends', 0),
        ('rocketleague', 'Rocket League', 0),
        ('dota2', 'Dota 2', 0),
        ('overwatch', 'Overwatch 2', 0),
        ('eldenring', 'ELDEN RING', 0),
        ('bg3', 'Baldur''s Gate 3', 0),
        ('witcher3', 'The Witcher 3: Wild Hunt', 0),
        ('cyberpunk2077', 'Cyberpunk 2077', 0),
        ('deadbydaylight', 'Dead by Daylight', 0),
        ('rainbowsix', 'Tom Clancy''s Rainbow Six Siege', 0)
      ON CONFLICT DO NOTHING;
    `,
  },
  {
    version: 49,
    name: 'origem dos jogos',
    sql: `
      -- De onde veio o cadastro: NULL = detectado pelo app/lista inicial; 'discord' = importado
      -- (npm run import:games -w server). Importados só aparecem no painel depois que alguém joga.
      ALTER TABLE games ADD COLUMN source TEXT;
    `,
  },
  {
    version: 50,
    name: 'entrar com Google e GitHub',
    sql: `
      -- Conta do Google/GitHub ligada a um usuário. Uma por provedor em cada usuário.
      CREATE TABLE oauth_accounts (
        provider         TEXT NOT NULL,
        provider_user_id TEXT NOT NULL,
        user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        -- O que aparece em Conta e segurança: e-mail (Google) ou @login (GitHub).
        label            TEXT NOT NULL,
        created_at       BIGINT NOT NULL,
        PRIMARY KEY (provider, provider_user_id)
      );
      CREATE UNIQUE INDEX oauth_accounts_user_provider_idx ON oauth_accounts (user_id, provider);
      -- Entradas em andamento (10 min). O estado, o segredo da página e o código ficam só como hash:
      -- quem lê o banco não consegue terminar nenhuma.
      CREATE TABLE oauth_flows (
        state_hash        TEXT PRIMARY KEY,
        provider          TEXT NOT NULL,
        intent            TEXT NOT NULL CHECK (intent IN ('login', 'link')),
        client            TEXT NOT NULL CHECK (client IN ('web', 'desktop')),
        -- Quem pediu para conectar (intent = link).
        user_id           TEXT REFERENCES users(id) ON DELETE CASCADE,
        -- sha256 do segredo que ficou com a página que começou: só ela termina a entrada.
        challenge         TEXT NOT NULL,
        -- PKCE com o Google/GitHub.
        provider_verifier TEXT NOT NULL,
        -- Depois da volta do provedor: quem é a pessoa lá, e o código de uso único entregue à página.
        identity          JSONB,
        code_hash         TEXT UNIQUE,
        expires_at        BIGINT NOT NULL
      );
    `,
  },
  {
    version: 51,
    name: 'insígnias e personalização do perfil',
    sql: `
      -- U8: tempo acumulado de cada pessoa com o app aberto e em uso (sem estar ausente) e em chamada.
      -- O que ainda não foi gravado fica em memória e entra a cada minuto.
      CREATE TABLE user_stats (
        user_id   TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        online_ms BIGINT NOT NULL DEFAULT 0,
        voice_ms  BIGINT NOT NULL DEFAULT 0
      );
      -- U8: insígnias. Nas de nível, tier = maior nível alcançado (1..8) e granted_at = quando chegou nele.
      -- tier 0 = tirada pela administração (as automáticas, como a do beta, não voltam sozinhas).
      CREATE TABLE user_badges (
        user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        badge      TEXT NOT NULL,
        tier       INT NOT NULL DEFAULT 1,
        granted_at BIGINT NOT NULL,
        granted_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        note       TEXT,
        PRIMARY KEY (user_id, badge)
      );
      CREATE INDEX user_badges_badge_idx ON user_badges (badge) WHERE tier > 0;
      -- U9: personalização do perfil (tema, decoração da foto, efeito, estilo do nome, insígnias ocultas).
      ALTER TABLE users ADD COLUMN profile_style JSONB NOT NULL DEFAULT '{}'::jsonb;
    `,
  },
  {
    version: 52,
    name: 'jogos marcados à mão',
    sql: `
      -- "Selecionar processo" no app desktop: o executável conta como jogo mesmo em janela.
      ALTER TABLE games ADD COLUMN forced BOOLEAN NOT NULL DEFAULT FALSE;
      -- Minecraft Java (o app manda "minecraft.exe" no lugar de javaw.exe).
      INSERT INTO games (exe, name, status, first_seen, last_seen, seen_count, forced)
      VALUES ('minecraft.exe', 'Minecraft', 'approved', EXTRACT(EPOCH FROM now())::BIGINT * 1000, EXTRACT(EPOCH FROM now())::BIGINT * 1000, 0, TRUE)
      ON CONFLICT (exe) DO UPDATE SET forced = TRUE;
    `,
  },
  {
    version: 53,
    name: 'bots (aplicações)',
    sql: `
      -- B2: o usuário-bot é uma conta sem senha nem e-mail; entra nos servidores como membro.
      ALTER TABLE users ADD COLUMN is_bot BOOLEAN NOT NULL DEFAULT FALSE;
      -- A aplicação tem o mesmo id do seu usuário-bot. O token só existe como hash.
      CREATE TABLE applications (
        id          TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        owner_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name        TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        token_hash  TEXT NOT NULL,
        public      BOOLEAN NOT NULL DEFAULT TRUE,
        created_at  BIGINT NOT NULL
      );
      CREATE INDEX applications_owner_idx ON applications (owner_id);
      -- Cargo criado ao adicionar o bot, com as permissões pedidas; sai junto com o bot.
      ALTER TABLE roles ADD COLUMN bot_id TEXT REFERENCES users(id) ON DELETE CASCADE;
    `,
  },
  {
    version: 54,
    name: 'atividades (jogos web na chamada)',
    sql: `
      -- Jogos enviados pelos membros de um servidor (.zip ou .html). Os de fábrica ficam no disco.
      CREATE TABLE activity_games (
        id          TEXT PRIMARY KEY,
        server_id   TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
        name        TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        entry       TEXT NOT NULL,
        icon        TEXT,
        size        BIGINT NOT NULL,
        file_count  INTEGER NOT NULL,
        created_by  TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at  BIGINT NOT NULL
      );
      CREATE INDEX activity_games_server_idx ON activity_games (server_id, created_at);
      -- Cada arquivo do jogo (o caminho dentro do .zip, já sem a pasta de fora).
      CREATE TABLE activity_files (
        game_id TEXT NOT NULL REFERENCES activity_games(id) ON DELETE CASCADE,
        path    TEXT NOT NULL,
        mime    TEXT NOT NULL,
        data    BYTEA NOT NULL,
        PRIMARY KEY (game_id, path)
      );
    `,
  },
  {
    version: 55,
    name: 'itens de personalização do perfil',
    sql: `
      -- U9: fontes, temas, degradês, decorações e efeitos cadastrados pelo superadmin.
      -- Arquivo (fonte ou imagem) em media; o perfil guarda "c:<id>".
      CREATE TABLE profile_items (
        id         TEXT PRIMARY KEY,
        kind       TEXT NOT NULL CHECK (kind IN ('font', 'theme', 'gradient', 'decoration', 'effect')),
        label      TEXT NOT NULL,
        data       JSONB NOT NULL DEFAULT '{}'::jsonb,
        media_id   TEXT REFERENCES media(id) ON DELETE SET NULL,
        position   INT NOT NULL DEFAULT 0,
        enabled    BOOLEAN NOT NULL DEFAULT TRUE,
        created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at BIGINT NOT NULL
      );
      CREATE INDEX profile_items_kind_idx ON profile_items (kind, position);
    `,
  },
  {
    version: 56,
    name: 'atividades por link',
    sql: `
      -- Jogo que é um site (o link), sem arquivos. embed = false quando o site não deixa ser
      -- aberto dentro de outro (X-Frame-Options / frame-ancestors): abre numa janela à parte.
      ALTER TABLE activity_games ADD COLUMN IF NOT EXISTS url TEXT;
      ALTER TABLE activity_games ADD COLUMN IF NOT EXISTS embed BOOLEAN NOT NULL DEFAULT TRUE;
    `,
  },
  {
    version: 57,
    name: 'Lorito, o bot padrão',
    sql: `
      -- O bot que vem em todo servidor é do próprio Concord: aplicação sem dono, marcada "builtin"
      -- (só pode haver uma).
      ALTER TABLE applications ALTER COLUMN owner_id DROP NOT NULL;
      ALTER TABLE applications ADD COLUMN IF NOT EXISTS builtin BOOLEAN NOT NULL DEFAULT FALSE;
      CREATE UNIQUE INDEX IF NOT EXISTS applications_builtin_idx ON applications (builtin) WHERE builtin;
      -- Dados que um bot guarda no servidor (o Lorito: sementes, níveis e configurações), em JSON.
      CREATE TABLE IF NOT EXISTS bot_storage (
        bot_id     TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        data       TEXT NOT NULL,
        updated_at BIGINT NOT NULL
      );
    `,
  },
  {
    version: 58,
    name: 'pedido para criar bots',
    sql: `
      -- Para criar bots, a pessoa pede autorização e a administração libera (painel de admin).
      CREATE TABLE IF NOT EXISTS bot_access (
        user_id    TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        reason     TEXT NOT NULL,
        status     TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'denied')),
        created_at BIGINT NOT NULL,
        decided_at BIGINT,
        decided_by TEXT REFERENCES users(id) ON DELETE SET NULL
      );
      CREATE INDEX IF NOT EXISTS bot_access_status_idx ON bot_access (status, created_at);
      -- Quem já tinha bot continua podendo criar.
      INSERT INTO bot_access (user_id, reason, status, created_at, decided_at)
      SELECT DISTINCT a.owner_id, 'Já tinha bots antes do pedido de autorização.', 'approved',
             (extract(epoch FROM now()) * 1000)::bigint, (extract(epoch FROM now()) * 1000)::bigint
        FROM applications a JOIN users u ON u.id = a.owner_id
       WHERE a.owner_id IS NOT NULL AND u.deleted_at IS NULL AND NOT u.is_bot
      ON CONFLICT (user_id) DO NOTHING;
    `,
  },
  // 59 a 64: conector do Claude, Turbo e insígnias. Na branch desenv foram 56 a 61 e depois 58 a 63,
  // e bateram com as 56, 57 e 58 do master (atividades por link, Lorito e pedido para criar bots).
  // De 56 a 63, migrate() em db.ts confere também o nome: gravada com outro nome, a migração roda de
  // novo. Por isso todas dessa faixa podem rodar mais de uma vez sem erro.
  {
    version: 59,
    name: 'conector do Claude local e insígnias criadas pelo superadmin',
    sql: `
      -- Token do script que liga o painel ao Claude local do superadmin (o banco guarda só o hash).
      CREATE TABLE IF NOT EXISTS claude_tokens (
        id           TEXT PRIMARY KEY,
        user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name         TEXT NOT NULL,
        token_hash   TEXT NOT NULL UNIQUE,
        last4        TEXT NOT NULL,
        created_at   BIGINT NOT NULL,
        last_used_at BIGINT,
        revoked_at   BIGINT
      );
      CREATE INDEX IF NOT EXISTS claude_tokens_user_idx ON claude_tokens (user_id);
      -- Pedidos feitos no painel. O script pega (running), manda a saída do Claude (output) e fecha.
      -- thread_id junta os pedidos de uma conversa (o primeiro é o próprio id); session_id é a
      -- sessão do Claude Code, para continuar a conversa com --resume.
      CREATE TABLE IF NOT EXISTS claude_jobs (
        id          TEXT PRIMARY KEY,
        user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        thread_id   TEXT NOT NULL,
        prompt      TEXT NOT NULL,
        files       JSONB NOT NULL DEFAULT '[]'::jsonb,
        status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'done', 'error', 'canceled')),
        token_id    TEXT REFERENCES claude_tokens(id) ON DELETE SET NULL,
        session_id  TEXT,
        output      JSONB NOT NULL DEFAULT '[]'::jsonb,
        error       TEXT,
        created_at  BIGINT NOT NULL,
        started_at  BIGINT,
        seen_at     BIGINT,
        finished_at BIGINT
      );
      CREATE INDEX IF NOT EXISTS claude_jobs_user_idx ON claude_jobs (user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS claude_jobs_pending_idx ON claude_jobs (user_id, created_at) WHERE status = 'pending';
      -- Arquivos anexados ao pedido (fonte ou imagem); as ferramentas copiam para media ao usar.
      CREATE TABLE IF NOT EXISTS claude_files (
        id         TEXT PRIMARY KEY,
        user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name       TEXT NOT NULL,
        mime       TEXT NOT NULL,
        size       INT NOT NULL,
        data       BYTEA NOT NULL,
        created_at BIGINT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS claude_files_user_idx ON claude_files (user_id, created_at DESC);
      -- Insígnias criadas pelo superadmin (dadas à mão). id "c_<nome>"; o ícone é uma imagem
      -- (media_id) ou um símbolo da lista fixa do app (glyph) com duas cores.
      CREATE TABLE IF NOT EXISTS custom_badges (
        id          TEXT PRIMARY KEY,
        name        TEXT NOT NULL,
        description TEXT NOT NULL,
        how         TEXT NOT NULL,
        glyph       TEXT,
        color1      TEXT NOT NULL,
        color2      TEXT NOT NULL,
        media_id    TEXT REFERENCES media(id) ON DELETE SET NULL,
        enabled     BOOLEAN NOT NULL DEFAULT TRUE,
        position    INT NOT NULL DEFAULT 0,
        created_by  TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at  BIGINT NOT NULL
      );
    `,
  },
  {
    version: 60,
    name: 'níveis dos itens de personalização e Turbo',
    sql: `
      -- Nível de cada item: normal (todo mundo), turbo (só quem tem Turbo usa; os outros veem bloqueado)
      -- e superadmin (só a administração vê e usa).
      ALTER TABLE profile_items ADD COLUMN IF NOT EXISTS tier TEXT NOT NULL DEFAULT 'normal' CHECK (tier IN ('normal', 'turbo', 'superadmin'));
      -- Turbo: a assinatura ainda não abriu; por enquanto só a administração dá.
      CREATE TABLE IF NOT EXISTS turbo_members (
        user_id    TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        granted_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        note       TEXT,
        granted_at BIGINT NOT NULL
      );
    `,
  },
  {
    version: 61,
    name: 'período de resgate automático das insígnias criadas',
    sql: `
      -- Dentro do período (fim exclusivo), quem entra no Concord ganha a insígnia sozinho.
      ALTER TABLE custom_badges ADD COLUMN IF NOT EXISTS claim_start BIGINT;
      ALTER TABLE custom_badges ADD COLUMN IF NOT EXISTS claim_end BIGINT;
      DO $$ BEGIN
        ALTER TABLE custom_badges ADD CONSTRAINT custom_badges_claim CHECK (
          (claim_start IS NULL AND claim_end IS NULL) OR (claim_start IS NOT NULL AND claim_end IS NOT NULL AND claim_end > claim_start)
        );
      EXCEPTION WHEN duplicate_object THEN NULL;
      END $$;
    `,
  },
  {
    version: 62,
    name: 'símbolo em SVG e crédito do ícone nas insígnias criadas',
    sql: `
      -- Símbolo em SVG (do catálogo de ícones ou desenhado): o app pinta de branco por cima das duas cores.
      ALTER TABLE custom_badges ADD COLUMN IF NOT EXISTS symbol_media_id TEXT REFERENCES media(id) ON DELETE SET NULL;
      -- De onde veio ("game-icons:dragon-head"), se veio do catálogo.
      ALTER TABLE custom_badges ADD COLUMN IF NOT EXISTS symbol_ref TEXT;
      -- Crédito que a licença do ícone pede (aparece na tela da insígnia).
      ALTER TABLE custom_badges ADD COLUMN IF NOT EXISTS credit TEXT;
    `,
  },
  {
    version: 63,
    name: 'som de entrada na chamada de quem tem Turbo',
    sql: `
      -- Som próprio (WAV de até 2 s) que toca para a sala quando a pessoa com Turbo entra na
      -- chamada; vazio = o espirro do turbo padrão. Fica guardado se o Turbo acabar.
      ALTER TABLE users ADD COLUMN IF NOT EXISTS turbo_sound_media_id TEXT REFERENCES media(id) ON DELETE SET NULL;
    `,
  },
  {
    version: 64,
    name: 'prazo do Turbo dado pela administração',
    sql: `
      -- Até quando vale o Turbo (null: sem prazo). Vencido, o laço de cada minuto tira sozinho.
      ALTER TABLE turbo_members ADD COLUMN IF NOT EXISTS expires_at BIGINT;
    `,
  },
  {
    version: 65,
    name: 'conquistas da Steam',
    sql: `
      -- Conta da Steam ligada (pelo login da Steam, que só devolve o SteamID). Uma por usuário.
      CREATE TABLE steam_accounts (
        user_id      TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        steam_id     TEXT NOT NULL UNIQUE,
        persona      TEXT NOT NULL DEFAULT '',
        avatar_url   TEXT,
        profile_url  TEXT,
        level        INT,
        linked_at    BIGINT NOT NULL,
        synced_at    BIGINT,
        -- pending: ainda não sincronizou; ok; private: "Detalhes de jogo" fechados na Steam; error: a Steam falhou
        sync_status  TEXT NOT NULL DEFAULT 'pending' CHECK (sync_status IN ('pending', 'ok', 'private', 'error')),
        show_profile BOOLEAN NOT NULL DEFAULT TRUE,
        show_badge   BOOLEAN NOT NULL DEFAULT FALSE
      );
      -- Jogos da biblioteca com o progresso de conquistas. Platina = todas as conquistas (total > 0).
      CREATE TABLE steam_games (
        user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        appid          INT NOT NULL,
        name           TEXT NOT NULL,
        playtime_min   INT NOT NULL DEFAULT 0,
        last_played    BIGINT,
        achieved       INT NOT NULL DEFAULT 0,
        total          INT NOT NULL DEFAULT 0,
        -- quando fez 100% (a conquista mais recente)
        completed_at   BIGINT,
        -- conquista mais rara do jogo e quantos % dos jogadores têm (só nas platinas)
        rarest_name    TEXT,
        rarest_percent REAL,
        -- última vez que as conquistas deste jogo foram buscadas
        fetched_at     BIGINT,
        PRIMARY KEY (user_id, appid)
      );
      CREATE INDEX steam_games_completed_idx ON steam_games (user_id, completed_at) WHERE completed_at IS NOT NULL;
    `,
  },
  {
    version: 66,
    name: 'foto do tema do perfil e GitHub liberando os bots',
    sql: `
      -- Foto do tema do perfil (Turbo): fica no fundo do cartão, por baixo das cores do tema.
      ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_bg_id TEXT REFERENCES media(id) ON DELETE SET NULL;
      -- Liberado sozinho por ter o GitHub conectado (via = 'github'): desconectar tira a liberação.
      -- Uma decisão da administração (aprovar ou recusar) apaga o via e passa a valer por cima.
      ALTER TABLE bot_access ADD COLUMN IF NOT EXISTS via TEXT CHECK (via IN ('github'));
      -- Quem já tem o GitHub conectado entra liberado; quem a administração recusou continua recusado.
      INSERT INTO bot_access (user_id, reason, status, created_at, decided_at, via)
      SELECT DISTINCT o.user_id, 'Conta conectada ao GitHub.', 'approved',
             (extract(epoch FROM now()) * 1000)::bigint, (extract(epoch FROM now()) * 1000)::bigint, 'github'
        FROM oauth_accounts o JOIN users u ON u.id = o.user_id
       WHERE o.provider = 'github' AND u.deleted_at IS NULL AND NOT u.is_bot
      ON CONFLICT (user_id) DO UPDATE SET status = 'approved', decided_at = EXCLUDED.decided_at, decided_by = NULL, via = 'github'
       WHERE bot_access.status = 'pending';
    `,
  },
  {
    version: 67,
    name: 'painel geral do superadmin',
    sql: `
      -- Início › Comunidades › Admin: tempo de uso (app aberto e em uso) e em chamada de cada pessoa,
      -- por hora cheia (UTC, ms). Gravado junto com user_stats, a cada minuto. Bots não entram.
      CREATE TABLE IF NOT EXISTS user_usage (
        user_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        hour      BIGINT NOT NULL,
        online_ms BIGINT NOT NULL DEFAULT 0,
        voice_ms  BIGINT NOT NULL DEFAULT 0,
        PRIMARY KEY (user_id, hour)
      );
      CREATE INDEX IF NOT EXISTS user_usage_hour_idx ON user_usage (hour);
      -- A cada 5 min, quantas pessoas diferentes estavam com o app aberto e em chamada no Concord
      -- todo (sem bots). Somar server_stats contaria várias vezes quem está em vários servidores.
      CREATE TABLE IF NOT EXISTS app_stats (
        at       BIGINT PRIMARY KEY,
        online   INT NOT NULL,
        in_voice INT NOT NULL
      );
      -- Mensagens e ranking de servidores por período no painel geral.
      CREATE INDEX IF NOT EXISTS messages_created_idx ON messages (created_at);
      CREATE INDEX IF NOT EXISTS server_stats_at_idx ON server_stats (at);
    `,
  },
  {
    version: 68,
    name: 'notificações push (PWA)',
    sql: `
      -- Um aparelho/navegador que ligou as notificações. O endereço (endpoint) é do serviço de
      -- push do navegador (Google, Mozilla, Apple); p256dh e auth cifram o conteúdo.
      -- messages / voice: o que este aparelho quer receber (mensagens / amigo entrou na call).
      -- Presa à sessão: sair ou encerrar a sessão em outro aparelho para de mandar.
      CREATE TABLE IF NOT EXISTS push_subscriptions (
        endpoint     TEXT PRIMARY KEY,
        user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        session_id   TEXT REFERENCES sessions(id) ON DELETE CASCADE,
        p256dh       TEXT NOT NULL,
        auth         TEXT NOT NULL,
        messages     BOOLEAN NOT NULL DEFAULT TRUE,
        voice        BOOLEAN NOT NULL DEFAULT TRUE,
        user_agent   TEXT,
        created_at   BIGINT NOT NULL,
        last_used_at BIGINT
      );
      CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx ON push_subscriptions (user_id);
    `,
  },
  {
    version: 69,
    name: 'modo TV',
    sql: `
      -- Tipo da sessão: 'app' (o app normal) ou 'tv' (uma TV conectada pelo código ou QR).
      -- A sessão de TV só assiste às transmissões: a API do app recusa o token dela.
      ALTER TABLE sessions ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'app';
    `,
  },
  {
    version: 70,
    name: 'meus games',
    sql: `
      -- Início › Meus games: além dos jogos detectados pelo app (game_sessions) e dos da Steam
      -- (steam_games), a pessoa pode pôr um jogo do catálogo à mão ou tirar um da lista (hidden).
      -- game_key: 'steam:730', 'igdb:1942' (games.external_id) ou 'exe:cs2.exe' (jogo sem base externa).
      CREATE TABLE IF NOT EXISTS user_games (
        user_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        game_key TEXT NOT NULL,
        name     TEXT NOT NULL,
        hidden   BOOLEAN NOT NULL DEFAULT FALSE,
        added_at BIGINT NOT NULL,
        PRIMARY KEY (user_id, game_key)
      );
      CREATE INDEX IF NOT EXISTS user_games_key_idx ON user_games (game_key);
      -- Achar os executáveis de um jogo pela base externa (Meus games e Chamar pra jogar).
      CREATE INDEX IF NOT EXISTS games_external_idx ON games (external_id) WHERE external_id IS NOT NULL;
    `,
  },
  {
    version: 71,
    name: 'ideias da comunidade',
    sql: `
      -- Ideias de melhoria (estrela no topo do app). A administração marca como feita (done_at).
      CREATE TABLE IF NOT EXISTS ideas (
        id         TEXT PRIMARY KEY,
        user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        text       TEXT NOT NULL,
        created_at BIGINT NOT NULL,
        done_at    BIGINT,
        done_by    TEXT REFERENCES users(id) ON DELETE SET NULL,
        -- anônima: ninguém vê quem mandou (aparece @anônimo), nem a administração.
        anonymous  BOOLEAN NOT NULL DEFAULT FALSE
      );
      ALTER TABLE ideas ADD COLUMN IF NOT EXISTS anonymous BOOLEAN NOT NULL DEFAULT FALSE;
      CREATE INDEX IF NOT EXISTS ideas_created_idx ON ideas (created_at DESC);
      CREATE INDEX IF NOT EXISTS ideas_user_idx ON ideas (user_id, created_at DESC);
    `,
  },
  {
    version: 72,
    name: 'ideias anônimas',
    sql: `
      -- A 71 rodou em produção antes de ganhar a coluna anonymous (e não roda de novo): ela entra aqui.
      ALTER TABLE ideas ADD COLUMN IF NOT EXISTS anonymous BOOLEAN NOT NULL DEFAULT FALSE;
    `,
  },
  {
    version: 73,
    name: 'claude: versões pelo painel de ideias',
    sql: `
      -- kind: 'admin' (pedido do painel, como antes), 'code' (implementar ideias numa branch) ou
      -- 'publish' (merge da branch na master e push). Os dois novos só vão para um script que
      -- recebeu na máquina a permissão de mexer no código (--repo).
      ALTER TABLE claude_jobs ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'admin';
      -- meta: ideias do pedido, branch, commits, resumo das mudanças, verificação e publicação.
      ALTER TABLE claude_jobs ADD COLUMN IF NOT EXISTS meta JSONB NOT NULL DEFAULT '{}'::jsonb;
    `,
  },
  {
    // 75 (e não 74): a 74 (jogos privados na Steam) veio em outro commit da desenv.
    version: 75,
    name: 'ideias com imagens',
    sql: `
      -- Imagens que a pessoa anexou à ideia (ids da tabela media, servidas em /api/media/<id>).
      ALTER TABLE ideas ADD COLUMN IF NOT EXISTS image_ids TEXT[] NOT NULL DEFAULT '{}';
    `,
  },
  {
    version: 76,
    name: 'escritório virtual',
    sql: `
      -- Tipo do servidor: 'voice' (canais de texto e de voz, como sempre) ou 'office' (escritório
      -- virtual: um mapa em pixel art onde cada pessoa anda com um boneco).
      ALTER TABLE servers ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'voice';
      -- O mapa do escritório (office.ts): tamanho, piso, parede, áreas e móveis, tudo num JSON.
      -- version sobe a cada edição, para o app saber se o mapa que tem é o mais novo.
      CREATE TABLE IF NOT EXISTS office_maps (
        server_id  TEXT PRIMARY KEY REFERENCES servers(id) ON DELETE CASCADE,
        data       JSONB NOT NULL,
        version    INTEGER NOT NULL DEFAULT 1,
        updated_at BIGINT NOT NULL,
        updated_by TEXT REFERENCES users(id) ON DELETE SET NULL
      );
      -- O boneco de cada pessoa no escritório (vale em todos): as opções escolhidas (cabelo, cores,
      -- roupa) e, se a pessoa enviou, a skin (PNG de 40 × 36 no molde) que passa na frente delas.
      CREATE TABLE IF NOT EXISTS office_looks (
        user_id    TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        look       JSONB,
        skin_id    TEXT REFERENCES media(id) ON DELETE SET NULL,
        updated_at BIGINT NOT NULL
      );
    `,
  },
  {
    version: 77,
    name: 'cadastro por indicação',
    sql: `
      -- Indicações: quem já tem conta gera um código (ou link) para outra pessoa se cadastrar.
      -- invite_quota = total de indicações que a pessoa pode ter em uso; quem entra por indicação
      -- recebe o total de quem indicou menos 1 (o funil). invited_by forma a árvore.
      ALTER TABLE users ADD COLUMN IF NOT EXISTS invite_quota INT NOT NULL DEFAULT 5;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS invited_by TEXT REFERENCES users(id) ON DELETE SET NULL;
      CREATE TABLE IF NOT EXISTS signup_invites (
        id          TEXT PRIMARY KEY,
        code        TEXT NOT NULL UNIQUE,
        created_by  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        email       TEXT,
        created_at  BIGINT NOT NULL,
        expires_at  BIGINT NOT NULL,
        used_by     TEXT REFERENCES users(id) ON DELETE SET NULL,
        used_at     BIGINT,
        canceled_at BIGINT
      );
      CREATE INDEX IF NOT EXISTS signup_invites_creator_idx ON signup_invites (created_by, created_at DESC);
      CREATE INDEX IF NOT EXISTS signup_invites_email_idx ON signup_invites (lower(email)) WHERE email IS NOT NULL AND used_at IS NULL;
    `,
  },
  {
    version: 78,
    name: 'voz no escritório',
    sql: `
      -- Voz no mapa do escritório: cada escritório tem um canal de voz escondido (não aparece na
      -- lista de canais). A chamada passa por ele; quem ouve quem sai das posições no mapa.
      ALTER TABLE office_maps ADD COLUMN IF NOT EXISTS voice_channel_id TEXT REFERENCES channels(id) ON DELETE SET NULL;
    `,
  },
  {
    version: 79,
    name: 'canal de promoções de jogos',
    sql: `
      CREATE TABLE IF NOT EXISTS game_deal_feeds (
        server_id TEXT PRIMARY KEY REFERENCES servers(id) ON DELETE CASCADE,
        channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
        enabled BOOLEAN NOT NULL DEFAULT TRUE,
        min_cut INTEGER NOT NULL DEFAULT 50 CHECK (min_cut BETWEEN 0 AND 100),
        revision INTEGER NOT NULL DEFAULT 1,
        next_check_at BIGINT NOT NULL DEFAULT 0,
        last_attempt_at BIGINT,
        last_check_at BIGINT,
        last_error TEXT
      );
      CREATE TABLE IF NOT EXISTS game_deal_posts (
        server_id TEXT NOT NULL REFERENCES game_deal_feeds(server_id) ON DELETE CASCADE,
        fingerprint TEXT NOT NULL,
        posted_at BIGINT NOT NULL,
        PRIMARY KEY (server_id, fingerprint)
      );
    `,
  },
  {
    version: 80,
    name: 'cofre de integrações criptografado',
    sql: `
      CREATE TABLE IF NOT EXISTS integration_secrets (
        provider TEXT PRIMARY KEY CHECK (provider IN ('itad')),
        ciphertext TEXT, iv TEXT, tag TEXT, key_id TEXT,
        revision TEXT NOT NULL,
        updated_at BIGINT NOT NULL,
        updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        validated_at BIGINT,
        CHECK ((ciphertext IS NULL AND iv IS NULL AND tag IS NULL AND key_id IS NULL) OR
               (ciphertext IS NOT NULL AND iv IS NOT NULL AND tag IS NOT NULL AND key_id IS NOT NULL))
      );
      CREATE TABLE IF NOT EXISTS integration_secret_events (
        id BIGSERIAL PRIMARY KEY,
        provider TEXT NOT NULL,
        actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        action TEXT NOT NULL CHECK (action IN ('save','remove','import','test','test-failed','rotate-encryption')),
        created_at BIGINT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS integration_secret_limits (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        window_at BIGINT NOT NULL,
        attempts INTEGER NOT NULL
      );
    `,
  },
  {
    version: 81,
    name: 'mais de um bot padrão (Lorito e Groove)',
    sql: `
      -- Cada bot que vem com todo servidor tem a sua chave (builtinBots.ts). O Lorito já existia.
      ALTER TABLE applications ADD COLUMN IF NOT EXISTS builtin_key TEXT;
      UPDATE applications SET builtin_key = 'lorito' WHERE builtin AND builtin_key IS NULL;
      DROP INDEX IF EXISTS applications_builtin_idx;
      CREATE UNIQUE INDEX IF NOT EXISTS applications_builtin_key_idx ON applications (builtin_key) WHERE builtin_key IS NOT NULL;
    `,
  },
  {
    // A 74 fica no fim da lista: as 75 a 80 já tinham reservado o número para ela.
    version: 74,
    name: 'jogos privados na Steam',
    sql: `
      -- Jogo marcado como privado na Steam: as conquistas dele não aparecem nem contam platina.
      ALTER TABLE steam_games ADD COLUMN IF NOT EXISTS private_game BOOLEAN NOT NULL DEFAULT FALSE;
      -- Força uma nova busca de tudo: a sincronização antiga pulava jogos (ver steam.ts).
      UPDATE steam_games SET fetched_at = NULL;
    `,
  },
  {
    version: 82,
    name: 'resultado das partidas (insígnias Triunfo e Resiliência)',
    sql: `
      -- Uma linha por partida terminada em vitória ou derrota, como o app desktop mandou (gameResults.ts).
      CREATE TABLE IF NOT EXISTS game_results (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        game TEXT NOT NULL CHECK (game IN ('valorant', 'lol', 'cs2', 'deadlock')),
        ended_at BIGINT NOT NULL,
        won BOOLEAN NOT NULL,
        recorded_at BIGINT NOT NULL,
        PRIMARY KEY (user_id, game, ended_at)
      );
    `,
  },
  {
    version: 83,
    name: 'jogo favorito e música do perfil',
    sql: `
      -- A escolha do jogo favorito: {"source":"steam","appid":N} ou {"source":"app","exe":"..."} (profileFavorites.ts).
      ALTER TABLE users ADD COLUMN IF NOT EXISTS favorite_game JSONB;
      -- Música do perfil (Turbo): o vídeo do YouTube que toca, de onde veio o link e onde o trecho começa.
      ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_music JSONB;
    `,
  },
  {
    version: 84,
    name: 'temas de presente (Natal de 2026)',
    sql: `
      -- A resposta da pessoa ao tema que ganhou: ficou (é dela) ou não (natalTheme.ts).
      CREATE TABLE IF NOT EXISTS theme_claims (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        theme TEXT NOT NULL,
        kept BOOLEAN NOT NULL,
        decided_at BIGINT NOT NULL,
        PRIMARY KEY (user_id, theme)
      );
    `,
  },
  {
    version: 85,
    name: 'mesa de RPG',
    sql: `
      -- Servidor do tipo 'table' (table.ts): mapa, grade, fichinhas e turnos, tudo num JSON.
      CREATE TABLE IF NOT EXISTS table_rooms (
        server_id  TEXT PRIMARY KEY REFERENCES servers(id) ON DELETE CASCADE,
        data       JSONB NOT NULL,
        updated_at BIGINT NOT NULL
      );
      -- Chat da mesa e dados rolados. secret: só o mestre vê o resultado.
      CREATE TABLE IF NOT EXISTS table_log (
        id        TEXT PRIMARY KEY,
        server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
        user_id   TEXT REFERENCES users(id) ON DELETE SET NULL,
        at        BIGINT NOT NULL,
        text      TEXT,
        roll      JSONB,
        secret    BOOLEAN NOT NULL DEFAULT FALSE
      );
      CREATE INDEX IF NOT EXISTS table_log_server ON table_log (server_id, at DESC);
    `,
  },
  {
    version: 86,
    name: 'mesa de RPG: cenas e notas',
    sql: `
      -- Cada cena é um mapa inteiro (fichinhas, névoa, clima, música). table_rooms.data passa a guardar só
      -- qual cena está aberta para os jogadores.
      CREATE TABLE IF NOT EXISTS table_scenes (
        id         TEXT PRIMARY KEY,
        server_id  TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
        created_at BIGINT NOT NULL,
        data       JSONB NOT NULL
      );
      CREATE INDEX IF NOT EXISTS table_scenes_server ON table_scenes (server_id, created_at);
      INSERT INTO table_scenes (id, server_id, created_at, data)
        SELECT md5('cena:' || server_id), server_id, updated_at, data FROM table_rooms WHERE data->'map' IS NOT NULL
        ON CONFLICT DO NOTHING;
      UPDATE table_rooms SET data = jsonb_build_object('active', md5('cena:' || server_id)) WHERE data->'map' IS NOT NULL;
      -- Notas do mestre. shared: "none" (só o mestre), "all" (a mesa toda) ou a lista de quem recebeu.
      CREATE TABLE IF NOT EXISTS table_notes (
        id         TEXT PRIMARY KEY,
        server_id  TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
        title      TEXT NOT NULL,
        body       TEXT NOT NULL,
        image_id   TEXT,
        shared     JSONB NOT NULL DEFAULT '"none"',
        created_at BIGINT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS table_notes_server ON table_notes (server_id, created_at);
    `,
  },
  {
    version: 87,
    name: 'cartas do Concord',
    sql: `
      -- Quem já recebeu cada carta do perfil oficial (concordLetters.ts).
      CREATE TABLE IF NOT EXISTS concord_letters (
        letter  TEXT NOT NULL,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        sent_at BIGINT NOT NULL,
        PRIMARY KEY (letter, user_id)
      );
      -- Anexo cujo conteúdo está em media (o mesmo arquivo em muitas conversas), e não em attachment_data.
      ALTER TABLE attachments ADD COLUMN IF NOT EXISTS media_id TEXT REFERENCES media(id) ON DELETE SET NULL;
    `,
  },
  {
    version: 88,
    name: 'cartão das mensagens dos bots',
    sql: `
      -- Visual da resposta de um bot (messageCard.ts); o texto continua em content.
      ALTER TABLE messages ADD COLUMN IF NOT EXISTS card JSONB;
    `,
  },
  {
    version: 89,
    name: 'auditoria de erros das chamadas',
    sql: `
      -- O que falhou em chamadas e lives, contado pelo app de cada pessoa (voiceErrors.ts). 30 dias.
      -- client_id: o mesmo aviso reenviado pelo app não repete. count: vezes seguidas do mesmo erro.
      CREATE TABLE IF NOT EXISTS voice_errors (
        id         TEXT PRIMARY KEY,
        user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        client_id  TEXT NOT NULL,
        at         BIGINT NOT NULL,
        kind       TEXT NOT NULL,
        level      TEXT NOT NULL,
        channel_id TEXT,
        server_id  TEXT,
        message    TEXT NOT NULL,
        transport  TEXT,
        platform   TEXT NOT NULL,
        version    TEXT NOT NULL,
        count      INTEGER NOT NULL DEFAULT 1,
        UNIQUE (user_id, client_id)
      );
      CREATE INDEX IF NOT EXISTS voice_errors_at ON voice_errors (at DESC, id DESC);
    `,
  },
  {
    version: 90,
    name: 'convite direto para servidor',
    sql: `
      -- Convite mandado a uma pessoa (routes/serverInvites.ts); ela entra só quando aceita.
      -- message_id: o cartão na conversa. Mensagem apagada = convite sem efeito, mas ainda conta nos limites.
      CREATE TABLE IF NOT EXISTS server_invites (
        id          BIGSERIAL PRIMARY KEY,
        message_id  BIGINT UNIQUE REFERENCES messages(id) ON DELETE SET NULL,
        server_id   TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
        from_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        to_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        status      TEXT NOT NULL,
        created_at  BIGINT NOT NULL,
        answered_at BIGINT
      );
      CREATE INDEX IF NOT EXISTS server_invites_from ON server_invites (from_id, server_id);
      CREATE INDEX IF NOT EXISTS server_invites_to ON server_invites (to_id) WHERE status = 'pending';
    `,
  },
  {
    version: 91,
    name: 'promoções numa tabela central',
    sql: `
      -- Uma consulta para o app todo (gameDeals.ts). Cada servidor ligado lê daqui, sem virar mensagem.
      -- provider + shop_id: de onde veio a oferta.
      CREATE TABLE IF NOT EXISTS game_deals (
        id            BIGSERIAL PRIMARY KEY,
        fingerprint   TEXT NOT NULL UNIQUE,
        provider      TEXT NOT NULL,
        shop_id       INTEGER NOT NULL,
        game_id       TEXT NOT NULL,
        title         TEXT NOT NULL,
        price_cents   INTEGER NOT NULL,
        regular_cents INTEGER NOT NULL,
        cut           INTEGER NOT NULL,
        voucher       TEXT,
        expires_at    BIGINT,
        url           TEXT NOT NULL,
        image         TEXT,
        first_seen_at BIGINT NOT NULL,
        last_seen_at  BIGINT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS game_deals_seen ON game_deals (provider, last_seen_at);
      -- O andamento da consulta, que antes era de cada servidor (colunas antigas de game_deal_feeds e
      -- a tabela game_deal_posts não são mais usadas).
      CREATE TABLE IF NOT EXISTS game_deal_sources (
        provider        TEXT PRIMARY KEY,
        next_check_at   BIGINT NOT NULL DEFAULT 0,
        last_attempt_at BIGINT,
        last_check_at   BIGINT,
        last_min_cut    INTEGER,
        last_error      TEXT
      );
      INSERT INTO game_deal_sources (provider) VALUES ('itad') ON CONFLICT DO NOTHING;
      -- Canal que mostra as promoções no lugar das mensagens. Acompanha game_deal_feeds.
      ALTER TABLE channels ADD COLUMN IF NOT EXISTS game_deals BOOLEAN NOT NULL DEFAULT FALSE;
      UPDATE channels SET game_deals = TRUE WHERE id IN (SELECT channel_id FROM game_deal_feeds WHERE enabled);
    `,
  },
  {
    version: 92,
    name: 'avisos, cobranças e cápsula do Concord',
    sql: `
      -- A mensagem que a carta virou, para contar quem já leu.
      ALTER TABLE concord_letters ADD COLUMN IF NOT EXISTS message_id BIGINT;
      -- Mensagens do perfil oficial escritas no painel de admin (concordNotices.ts). audience NULL = todo mundo.
      CREATE TABLE IF NOT EXISTS concord_notices (
        id         TEXT PRIMARY KEY,
        author_id  TEXT REFERENCES users(id) ON DELETE SET NULL,
        content    TEXT NOT NULL,
        audience   TEXT[],
        nag        BOOLEAN NOT NULL DEFAULT TRUE,
        created_at BIGINT NOT NULL,
        done_at    BIGINT
      );
      -- Quem ainda não leu a última mensagem do Concord (concordNag.ts).
      CREATE TABLE IF NOT EXISTS concord_nags (
        user_id    TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
        message_id BIGINT NOT NULL,
        sent_at    BIGINT NOT NULL,
        step       INTEGER NOT NULL DEFAULT 0
      );
      -- Cápsula do tempo de fim de ano (concordCapsule.ts).
      CREATE TABLE IF NOT EXISTS concord_capsules (
        user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        year       INTEGER NOT NULL,
        answer     TEXT NOT NULL,
        created_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL,
        opens_at   BIGINT NOT NULL,
        opened_at  BIGINT,
        PRIMARY KEY (user_id, year)
      );
      CREATE INDEX IF NOT EXISTS concord_capsules_due ON concord_capsules (opens_at) WHERE opened_at IS NULL;
    `,
  },
];
