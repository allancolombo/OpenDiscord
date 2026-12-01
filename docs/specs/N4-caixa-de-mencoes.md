# N4 · Caixa de menções

Um painel com as mensagens que mencionam você em **todos** os seus servidores, para não perder nada que
aconteceu em outro lugar.

## Onde

- Botão de bandeja no canto direito do cabeçalho do canal (também nas conversas privadas), ou
  <kbd>Ctrl</kbd>+<kbd>I</kbd>.
- Mostra as mais novas primeiro, de 25 em 25 (**Carregar mais**), agrupadas por canal com o nome do servidor.

## O que entra

- Menção direta a você (`@nome`).
- Resposta a uma mensagem sua com a menção ligada.
- Menção a um cargo seu (filtro **Cargos**).
- `@everyone` e `@here` (filtro **@everyone e @here**).
- Só mensagens comuns de outras pessoas, e só nos canais que você pode ver **agora**: se perder acesso ao
  canal, a menção some da caixa.
- **Só este servidor** limita ao servidor aberto. Os filtros ficam salvos no navegador.

## Ações

- **Ir para** abre o servidor e o canal e pisca a mensagem (usa o mesmo caminho do link de mensagem, M10).
- **×** tira a menção da caixa só para você; a mensagem continua no canal.

## API

- `GET /api/me/mentions?before=<id>&serverId=&everyone=0|1&roles=0|1` → `{ messages, hasMore }`.
- `DELETE /api/me/mentions/:messageId` → 204. Fica guardado em `mention_dismissals` (migração 26, que também
  cria índices para menções a cargos e `@everyone`).

## Teste

`tests/ui-n4.mjs`: menção, resposta e `@everyone` em dois servidores, filtros pela API e pela tela, tirar da
caixa, ir para a mensagem em outro servidor e o atalho Ctrl+I.
