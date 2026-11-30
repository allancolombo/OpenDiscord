# A2 · Trocar senha e sessões

## Onde fica

**Conta e segurança**, no menu da própria foto (canto inferior esquerdo) e no modal **Meu perfil**.

## Trocar senha

Pede a senha atual, a nova (mínimo de 6 caracteres) e a confirmação. Ao trocar, **todas as outras sessões são
encerradas** e a atual continua conectada. O aviso diz quantas sessões caíram.

## Aparelhos conectados

Cada login cria uma sessão (um navegador ou aparelho). A lista mostra, para cada uma: navegador e sistema
(ex.: "Chrome no Windows", tirado do User-Agent), IP, quando entrou e o último uso. A sessão atual aparece
primeiro, marcada como "Este aparelho".

- **Encerrar** derruba uma sessão; **Encerrar todas as outras sessões** derruba todas menos a atual.
- O aparelho encerrado sai na hora (se estiver aberto) com o aviso "Esta sessão foi encerrada em outro aparelho".
- **Sair da conta** agora encerra a sessão no servidor, não só apaga o token do navegador.

O inventário pedia "local aproximado". Isso exigiria uma base de geolocalização por IP, que a instância não
tem por padrão, então a lista mostra o IP.

## Compatibilidade

Tokens emitidos antes desta versão (sem sessão) continuam valendo até a pessoa trocar a senha ou encerrar as
outras sessões. Nesse momento eles deixam de valer, e o aparelho que pediu a troca recebe um token novo.

## API

- `GET /api/auth/sessions` → `[{ id, current, device, ip, createdAt, lastSeenAt }]`
- `DELETE /api/auth/sessions/:id` e `DELETE /api/auth/sessions` (todas as outras)
- `POST /api/auth/logout`
- `POST /api/auth/password` `{ current, next }` → `{ ok, endedSessions, token? }`
- Evento `session:revoked` para o aparelho encerrado.
- Migração 19: tabela `sessions` e coluna `users.sessions_reset_at`.
