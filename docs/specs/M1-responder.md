# M1 · Responder a uma mensagem

## O que a pessoa consegue fazer

- Em qualquer mensagem de um canal de texto, escolher **Responder**.
- A caixa de mensagem mostra uma faixa "Respondendo a *Nome*", com:
  - um botão para cancelar a resposta (também com `Esc`);
  - uma opção **mencionar** (ligada por padrão) que decide se o autor original é avisado.
- Ao enviar, a nova mensagem aparece com uma linha acima do texto mostrando o avatar, o nome do autor
  original e um trecho de até 100 caracteres da mensagem original, em uma linha só.
- Clicar nessa linha leva até a mensagem original, que fica destacada por alguns segundos. Se ela não estiver
  carregada (muito antiga), o app avisa.

## Regras

- Só é possível responder a uma mensagem do **mesmo canal**. Caso contrário o servidor recusa com erro 400.
- Responder exige a mesma permissão de enviar mensagens.
- Se a mensagem original for apagada, a linha passa a dizer "A mensagem original foi apagada." e deixa de ser
  clicável. Se ela for editada, o trecho acompanha a edição.
- Com **mencionar** ligado, a resposta aparece destacada para o autor original e ele ouve o som de mensagem
  nova mesmo que esteja com o canal aberto. Com a opção desligada, a resposta é tratada como uma mensagem
  comum. Responder a si mesmo nunca gera aviso.
- Editar a resposta não muda a mensagem a que ela responde.

## Fora do escopo

- Responder a mensagens de outros canais ou encaminhar (ver M16).
