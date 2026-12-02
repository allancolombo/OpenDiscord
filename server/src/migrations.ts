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
];
