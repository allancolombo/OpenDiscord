# M13 · Emojis personalizados

Cada servidor pode ter até **50** emojis próprios: imagens pequenas com um nome, usadas nas mensagens e nas
reações daquele servidor.

## Gerenciar

- Nova permissão **Gerenciar emojis** (`1 << 24`). A migração 25 dá essa permissão a todo cargo que já tinha
  *Gerenciar servidor*.
- **Configurações do servidor › Emojis**:
  - **Enviar emoji** abre o seletor de arquivos (PNG, JPG, WEBP ou GIF).
    - Um GIF de até 256 KB vai como está e continua animado.
    - Qualquer outra imagem é recortada no navegador num quadrado de 128 px.
  - O nome vem do arquivo ("Festa Legal.png" vira `Festa_Legal`). Se já existir, ganha um número no fim.
  - Para renomear, edite o campo e confirme com Enter ou saindo dele. Esc desfaz.
  - A lixeira apaga o emoji.
  - O contador mostra quantos emojis o servidor tem, de 50.
- Nomes:
  - De 2 a 32 caracteres, só letras sem acento, números e `_`.
  - Únicos no servidor, sem diferenciar maiúsculas.
- Tudo fica no registro de auditoria (`emoji.create`, `emoji.update`, `emoji.delete`), com o filtro "Emojis".

## Usar

- **Mensagem.**
  - Na caixa de texto aparece `:nome:`.
  - Ao enviar, o texto vira o marcador `<:nome:id>`, ou `<a:nome:id>` quando é animado.
  - A sugestão que surge ao digitar `:fes` lista primeiro os emojis do servidor.
  - O seletor de emoji tem a seção **Deste servidor**, que também aparece na busca.
  - Um `:nome:` de emoji do servidor não é trocado por um emoji Unicode de mesmo código.
  - Ao editar uma mensagem, os marcadores voltam a ser `:nome:`.
- **Exibição.**
  - O emoji aparece como imagem do tamanho do texto.
  - Uma mensagem só de emojis (até 27) mostra todos grandes, inclusive os Unicode.
- **Reação.**
  - Pelo mesmo seletor. A chave da reação é `c:<id>`, então renomear não separa as reações.
  - Só vale em mensagens do próprio servidor. Em conversa privada ou em outro servidor, a resposta é 400.
- **Emoji apagado.**
  - A imagem é apagada junto.
  - Mensagens e reações antigas mostram o `:nome:` em texto.
  - Um marcador de outro servidor também aparece como texto.

## API

| Método e rota | O que faz |
| --- | --- |
| `GET /api/servers/:id/emojis` | Lista os emojis. Também vêm em `GET /api/servers/:id`, no campo `emojis`. |
| `POST /api/servers/:id/emojis?name=x` | Cria um emoji. O corpo é a imagem crua, de até 256 KB. Responde 201. Erros: 409 para nome repetido, 400 para nome inválido ou limite atingido. |
| `PATCH /api/emojis/:id` `{ name }` | Renomeia. |
| `DELETE /api/emojis/:id` | Apaga. Responde 204. |

- Cada mudança emite `emojis:update` com `{ serverId, emojis }` para o servidor todo.
- O id do emoji é o id da imagem: `/api/media/:id` serve a imagem, sem nenhuma consulta extra.
- Excluir o servidor apaga as imagens dos emojis.

## Teste

`tests/ui-m13.mjs` cobre:

- permissão, nome repetido e nome inválido;
- envio pela tela e nome sugerido pelo arquivo;
- renomear;
- sugestão ao digitar e conversão de `:nome:` ao enviar;
- exibição para outra pessoa e o caso "só emoji";
- reação pela API e pelo seletor;
- bloqueio fora do servidor;
- apagar, com a imagem e o `:nome:` de volta;
- auditoria.
