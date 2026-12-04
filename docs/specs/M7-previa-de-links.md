# M7 · Prévia de links

## Comportamento

- Ao enviar (ou editar) uma mensagem com links, o servidor busca cada página em segundo plano e mostra um
  cartão abaixo da mensagem com: nome do site, título (que é o link), descrição (até 4 linhas) e imagem. A
  mensagem aparece na hora; o cartão chega alguns instantes depois, em tempo real.
- No máximo **3 prévias** por mensagem, na ordem em que os links aparecem.
- Não geram prévia: links dentro de código, links dentro de spoiler, links entre `<` `>` e links diretos para
  imagens (esses já aparecem como imagem). Conta como imagem o link que termina em `.png`, `.jpg`,
  `.gif`, `.webp` ou `.avif` e o de uma imagem guardada no Concord (`/api/media/<id>`, como o que o
  `l!avatar` do Lorito manda).
- A imagem fica ao lado (miniatura) ou embaixo, grande, quando a página pede (`twitter:card` =
  `summary_large_image`) ou não tem descrição. A cor da borda vem do `theme-color` da página, se houver.
- Fontes lidas: Open Graph (`og:*`), Twitter (`twitter:*`), `<title>` e `meta description`.
- **Remover**: o X no canto do primeiro cartão tira todas as prévias da mensagem. Pode o autor ou quem tem
  "Gerenciar mensagens". A prévia removida não volta, nem se a mensagem for editada.
- Editar a mensagem refaz as prévias (tirar o link tira o cartão).

## Segurança (SSRF)

O servidor faz pedidos para endereços escolhidos por qualquer pessoa, então:

- só `http`/`https`, portas 80, 443, 8080 e 8443, sem usuário/senha na URL;
- o nome é resolvido pelo servidor e **todos** os IPs precisam ser públicos (bloqueia loopback, redes
  privadas, link-local, incluindo o endereço de metadados de nuvem 169.254.169.254, CGNAT, multicast,
  reservados e IPv6 equivalentes, inclusive IPv4 embutido em IPv6); nomes `localhost`, `.local` e `.internal`
  são recusados;
- a conexão usa o IP já verificado (sem segunda resolução de DNS, evitando *DNS rebinding*). No Node 20+
  a conexão pede a lista de endereços (`all: true`); devolver um só quebrava a busca de todo site com
  nome (`tests/link-fetch.mjs` cobre isso);
- cada redirecionamento passa pela mesma verificação, até 4;
- 6 s no total, no máximo 1 MB lido e só respostas HTML;
- no máximo 4 buscas simultâneas no servidor.

## Cache

Cada endereço fica guardado por 24 h (página sem prévia: 1 h), então o mesmo link em várias mensagens é
buscado uma vez só.

## Configuração

- `LINK_PREVIEWS=off` desliga a função.
- `LINK_PREVIEW_ALLOW_PRIVATE=1` libera endereços internos. **Só para testes locais**; nunca em produção.

A imagem do cartão é carregada pelo navegador de quem lê, direto do site (sem enviar a página de origem),
como já acontece com links diretos de imagem.

## API

- As mensagens ganham `embeds` (lista de `{ url, siteName, title, description, image, largeImage, color }`) e
  `embedsSuppressed`.
- `DELETE /api/messages/:id/embeds` remove as prévias (204).
- Migração 21: colunas `messages.embeds` e `messages.embeds_suppressed`, tabela `link_previews`.
