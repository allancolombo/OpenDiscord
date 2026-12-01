# U1 · Status

## Os quatro status

Clicando na própria foto (canto inferior esquerdo), um menu deixa escolher:

| Status | Como os outros veem | Efeito |
|---|---|---|
| Online | bolinha verde | normal |
| Ausente | lua amarela | também liga sozinho depois de 5 minutos sem usar o app (mouse, teclado, rolagem ou foco) e volta ao mexer |
| Não perturbe | círculo vermelho com traço | silencia sons e notificações do sistema para mensagens (chamadas e avisos da voz continuam) |
| Invisível | offline (cinza) | a pessoa usa tudo normalmente, mas aparece offline para todos; para ela, a bolinha mostra um anel |

O mesmo menu tem **Editar perfil** (o que o clique na foto fazia antes).

## Regras

- O status escolhido fica salvo na conta e vale em todos os aparelhos e abas; mudar num atualiza os outros.
- Ausente automático é por aparelho: a pessoa só aparece ausente quando **todos** os aparelhos abertos estão sem uso.
- Invisível também esconde a pessoa da aba Online dos amigos e coloca no grupo Offline da lista de membros.
- O indicador aparece em todos os lugares com foto e status: lista de membros, cartão, lista de amigos,
  conversas privadas e painel do usuário.

## API

- `PATCH /api/me/status` `{ status: 'online' | 'idle' | 'dnd' | 'invisible' }`
- `GET /api/auth/me` e o login trazem `status` (o escolhido).
- Membros, amigos e conversas trazem `status: 'online' | 'idle' | 'dnd' | 'offline'` (o que os outros veem) além de `online`.
- Socket: o cliente manda `presence:idle { idle }`; o servidor manda `presence { userId, online, status }` e
  `status:self { status }` para as outras abas da pessoa.
- Migração 18: coluna `users.status`.
