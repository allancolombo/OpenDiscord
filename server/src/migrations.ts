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
];
