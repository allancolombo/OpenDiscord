# M4 · Menções de pessoa, cargo e canal

## O que a pessoa consegue fazer

- Digitar **@** na caixa de mensagem e escolher numa lista: pessoas do servidor (por nome, apelido ou @usuário),
  cargos mencionáveis e, para quem pode, **@everyone** e **@here**. Setas, Enter/Tab e Esc funcionam como nas
  sugestões de emoji.
- Digitar **#** e escolher um canal de texto.
- Digitar `@usuario` ou `#nome-do-canal` à mão também vira menção ao enviar.
- Na mensagem, a menção aparece com o nome atual, destacada:
  - pessoa: abre o cartão do membro ao clicar;
  - cargo: com a cor do cargo;
  - canal: abre o canal ao clicar (quem não tem acesso vê "#sem-acesso").
- Quem foi mencionado vê a mensagem com fundo e barra amarelos, a sua menção mais forte, e ouve o som de mensagem
  mesmo estando no canal.
- Ao editar, a caixa mostra os nomes (não os códigos) e as menções continuam valendo ao salvar.

## Quem conta como mencionado

- Pessoa: só quem é membro e vê o canal.
- Cargo: só cargos marcados como "Qualquer pessoa pode mencionar este cargo" (nova opção no editor de cargos),
  ou qualquer cargo para quem tem a permissão nova **Mencionar @everyone, @here e todos os cargos**.
- @everyone e @here: só com essa permissão. Sem ela, o texto aparece, mas ninguém é avisado.
- Texto dentro de `código` ou blocos de código não menciona ninguém.
- O servidor confere tudo isso ao enviar e ao editar; o app só mostra.

## Formato guardado

O texto guarda marcadores com o id (`<@id>`, `<@&id>`, `<#id>`), então renomear pessoas, cargos e canais atualiza
as mensagens antigas.
