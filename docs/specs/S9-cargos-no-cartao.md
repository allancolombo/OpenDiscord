# S9 — Cargos no cartão do membro

Pedido do Allan: reformular o lugar onde se dão os cargos. A lista de caixinhas quebrava nomes longos no meio
("Rei da Cocad a") e ocupava o cartão inteiro.

## O que faz

No cartão do membro (clicar numa pessoa na lista de membros ou numa mensagem), a seção **Cargos** mostra:

- os cargos da pessoa como etiquetas com a cor do cargo. Para quem pode gerenciar aquele cargo, o ponto colorido
  vira um **×** ao passar o mouse e tira o cargo;
- um botão **+** (ou **Adicionar cargo**, quando a pessoa não tem nenhum) que abre uma lista com busca dos cargos
  que ela ainda não tem. Clicar dá o cargo e a lista continua aberta para dar outro. **Enter** dá o primeiro da
  busca; **Esc** fecha só a lista, não o cartão;
- cargos no mesmo nível ou acima do seu aparecem com cadeado e não podem ser dados nem tirados.

Quem não tem **Gerenciar cargos** vê só as etiquetas (ou "Sem cargos"). Nada mudou nas regras: o servidor continua
validando tudo (`PUT /api/servers/:id/members/:userId/roles`).

O cartão também mostra as insígnias (U8) e o estilo do perfil (U9) da pessoa.

## Teste

Conferido no navegador: dar, tirar, busca, Esc fechando só a lista e nomes longos sem quebra.
