# M9 · Busca

## Onde fica

Caixa **Buscar em <servidor>** no cabeçalho dos canais de texto (atalho <kbd>Ctrl</kbd>+<kbd>F</kbd> /
<kbd>⌘</kbd>+<kbd>F</kbd>). Os resultados abrem num painel à direita, no lugar da lista de membros; no
celular, em tela cheia. <kbd>Esc</kbd> na caixa limpa e fecha.

## O que procura

- Palavras do texto das mensagens, **sem diferenciar acentos nem maiúsculas** ("funcao" acha "Função").
  Cada palavra também vale como começo de palavra ("cenou" acha "cenoura"). Todas as palavras precisam estar
  na mensagem.
- Filtros (botão ao lado da caixa), que podem ser usados com ou sem palavras:
  - **De**: autor.
  - **Em**: um canal.
  - **Menciona**: mensagens que mencionam a pessoa.
  - **Contém**: arquivo, imagem (anexo ou link de imagem) ou link.
  - **Depois de / Antes de**: datas (dias inteiros, no fuso de quem busca).
  - **Ordem**: mais novas ou mais antigas primeiro.
- Avisos automáticos (ex.: "fixou uma mensagem") não entram.

## Permissões

Só entram mensagens dos canais que a pessoa **pode ver agora**, já com as exceções de permissão por canal
(S2). Quem não vê um canal não descobre nem a contagem de mensagens dele.

## Resultados

- Total no topo ("Mais de 1000" quando passa disso) e páginas de 25.
- Cada resultado mostra o canal, a mensagem anterior e a seguinte do mesmo canal (contexto, em cinza), o
  autor, a data e o texto com as palavras buscadas destacadas. Anexos aparecem pelo nome.
- Clicar leva até a mensagem e a destaca (M10), carregando o histórico antigo se for preciso. No computador
  o painel continua aberto para ver outros resultados.

## Técnica

Índice de texto do PostgreSQL (`to_tsvector('simple', od_unaccent(content))`), sem extensões extras; a função
`od_unaccent` tira os acentos mais comuns. Migração 23.

## API

`GET /api/servers/:id/search?q=&authorId=&channelId=&mentions=&has=file|image|link&before=&after=&sort=new|old&page=`
→ `{ total, capped, pageSize, results: [{ message, before, after }] }`. Sem palavras nem filtros: 400.
