# U4 · Status personalizado

Um texto curto, com um emoji opcional, que aparece embaixo do nome:

- na lista de membros;
- no cartão de perfil;
- no seu painel, no canto inferior esquerdo.

## Definir

1. Abra o menu do seu avatar.
2. Escolha **Definir status personalizado** (ou **Editar**, se já houver um).
3. Preencha:
   - **Texto:** até 128 caracteres.
   - **Emoji:** opcional, escolhido no seletor.
   - **Apagar depois de:** 30 minutos, 1 hora, 4 horas, Hoje ou Não apagar.
     "Hoje" acaba à meia-noite no fuso de quem escolheu.
4. **Tirar status** apaga na hora.

A mudança chega em tempo real para:

- os membros dos seus servidores;
- seus amigos;
- suas outras abas.

Quando o prazo vence, o status some. O servidor para de enviá-lo, e a tela também o esconde se já estiver aberta.

## API

- `PUT /api/me/custom-status` com `{ text, emoji?, expiresAt? }`.
  - `expiresAt` é um horário absoluto em ms; `null` significa que o status não some.
- `DELETE /api/me/custom-status`.
- Os usuários passam a trazer `customStatus: { text, emoji, expiresAt } | null`.
  - Isso vale nas listas de membros, amigos e conversas, e no evento `user:update`.
- Migração 30: `users.cs_text`, `cs_emoji`, `cs_expires`.

## Teste

`tests/ui-u4.mjs` cobre:

- validação;
- status em tempo real na lista e na API;
- status vencido somindo;
- definir pela tela com prazo de 1 h;
- status no painel;
- tirar o status.
