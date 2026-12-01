# MD6 — Filtro automático

## O que faz
Em **Configurações do servidor → Filtro automático**, quem gerencia o servidor cria até 10 regras que conferem cada mensagem antes de ela aparecer (e cada edição).

## Tipos de regra
- **Palavras proibidas**: lista de palavras; maiúsculas e acentos não importam. Sem curinga conta só a palavra inteira; `spam*` começa com, `*spam` termina com, `*spam*` contém. Lista "Permitir mesmo assim" para exceções (ex.: proibir `abac*` mas permitir `abacaxi`).
- **Excesso de menções**: mais de N menções diferentes (pessoas, cargos, @everyone/@here) numa mensagem.
- **Links**: qualquer link, menos os dos domínios liberados (subdomínios contam junto).
- **Mensagem repetida**: a mesma mensagem (sem diferenciar maiúsculas, acentos e espaços) N vezes em S segundos, em qualquer canal do servidor. Não vale para edições.

## Ações (pelo menos uma)
- **Bloquear**: a mensagem não é publicada; a pessoa vê "bloqueada pelo filtro automático deste servidor (regra X)" e o texto volta para a caixa.
- **Avisar a moderação** num canal de texto: aviso com quem, onde, o texto e o motivo.
- **Castigo**: 1 min a 1 semana (usa o castigo de moderação existente; nunca encurta um castigo maior).

## Exceções
- Por cargo e por canal ou categoria.
- Dono, administradores e quem tem **Gerenciar servidor** nunca são filtrados.

## Regras de funcionamento
- Cada regra pode ser ligada e desligada sem perder a configuração.
- Regras ativas ficam em memória por até 30 s; criar, editar ou excluir limpa na hora.
- Uma mensagem bloqueada não gasta a vez do modo lento.
- Auditoria: `automod.create`, `automod.update`, `automod.delete` e `automod.trigger` (com quem, canal, motivo, se bloqueou e castigo).

## API
- `GET/POST /api/servers/:id/automod`, `PUT/DELETE /api/servers/:id/automod/:ruleId` (Gerenciar servidor).
- Aviso no canal: mensagem de sistema `type: 'automod'` com JSON `{ ruleName, reason, channelId, channelName, content, blocked, timeoutUntil }`.

## Banco
- Migração 33: tabela `automod_rules`.

## Teste
`ui-md6.mjs` (25 verificações): permissões, validação, criar pela tela, maiúsculas e acentos, palavra inteira, curinga, exceção de palavra, canal de exceção, dona isenta, edição, aviso no canal, menções, links e subdomínio, repetição com castigo, desligar, excluir, auditoria.
