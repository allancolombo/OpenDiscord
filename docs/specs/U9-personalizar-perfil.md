# U9 — Personalizar o perfil

Pedido do Allan: personalização de perfil no estilo das redes de chat de jogos, com nomes, textos e cores próprios
do Concord.

## O que faz

**Meu perfil** (menu do painel do usuário → Editar perfil) virou uma janela larga com o formulário à esquerda e a
**Prévia** do cartão à direita, que muda na hora. As escolhas de estilo são salvas sozinhas meio segundo depois da
última mudança (o título mostra "Salvando…" / "Salvo"); nome, pronomes e bio continuam salvando como antes.

- **Foto e decoração**: enviar/trocar/remover a foto (U7) e escolher uma **decoração**, uma moldura animada em
  volta da foto: Aurora, Brasa, Gelo, Ouro, Neon ou Órbita (um ponto de luz girando em volta).
- **Nome de exibição**: o nome, a **fonte do nome** (Padrão, Serifada, Elegante, Arredondada, Máquina,
  Manuscrita, Pôster; todas fontes do sistema, nada é baixado) e a **cor do nome**: uma cor ou um degradê de duas
  cores, com seis degradês prontos.
- **Banner**: cor ou imagem (como antes). A imagem vale sempre. Sem imagem e com tema, o banner acompanha o
  tema: usa a cor de cima dele (as bolinhas de cor mudam essa cor) ou, com a foto do tema, fica transparente e
  a foto aparece ali também. A cor própria do banner fica guardada e volta quando o tema sai.
- **Tema do perfil**: duas cores (em cima e embaixo) que pintam o cartão inteiro. Oito combinações prontas e as
  duas cores livres. Com cores claras o texto do cartão fica escuro; com escuras, claro.
- **Foto no fundo do tema** (Turbo): uma foto (ou GIF animado de até 8 MB) que cobre o cartão inteiro. As cores
  do tema viram um véu por cima, leve em cima e mais forte embaixo, para o texto continuar legível. Sem Turbo a
  foto fica guardada e escondida (a própria pessoa vê o aviso e pode tirá-la); volta quando o Turbo volta.
- **Efeito do perfil**: uma animação leve por cima do cartão: Estrelas, Neve, Brilho, Bolhas ou Vaga-lumes. Não
  pega cliques. Quem pede menos movimento no sistema vê tudo parado (decoração e efeito).
- **Sobre você**: pronomes e bio.
- **Insígnias** (U8): mostrar ou esconder cada uma no perfil e o atalho para a janela de insígnias.
- Rodapé: **Conta e segurança**, **Sair da conta** e **Pronto**.

O estilo aparece para todo mundo no cartão de membro (servidor e conversas) e na prévia. O "Meu perfil" antigo
dentro de Configurações saiu (estava duplicado).

## Como funciona

- O estilo fica em `users.profile_style` (JSON) e vem em `style` no perfil público:
  `{ theme: {primary, accent} | null, decoration, effect, nameFont, nameColor: {from, to?} | null, hiddenBadges }`.
- O servidor só aceita as opções conhecidas (as listas ficam em `server/src/profileStyle.ts` e
  `web/src/components/ProfileCard.tsx`; mude as duas juntas) e cores `#rrggbb`, guardadas em minúsculas. Um
  estilo antigo ou estragado no banco volta para o padrão sem quebrar o perfil.

## API

- `PUT /api/me/profile-style` com o estilo completo → 200 com o estilo salvo; 400 para opção ou cor inválida.
- `PUT /api/me/profile-background` (a imagem no corpo) → 200 com `themeImageUrl`; 403 sem Turbo; 413 acima de
  2 MB (GIF até 8 MB). A imagem anterior é apagada. `DELETE` no mesmo caminho tira a foto (funciona sem Turbo).
- O perfil público traz `themeImageUrl` (só com Turbo) e, para a própria pessoa, `themeImageHidden: true` quando
  a foto está guardada mas escondida. A foto fica em `users.profile_bg_id` (migração 66), só gravado por essa rota.

## Teste

`tests/api-u8.mjs`: salvar e ler o estilo, cores normalizadas, opções inválidas recusadas, insígnias ocultas fora do
perfil público. A tela foi conferida no navegador (prévia, salvar sozinho, cartão visto por outra pessoa).

`tests/api-perfil-github.mjs`: foto do tema só com Turbo (403 sem), PNG e GIF, a anterior apagada, escondida dos
outros quando o Turbo sai, tirar sem Turbo. No navegador: banner vermelho com tema Grafite ficou cinza (a cor do
tema), a foto na prévia e no cartão, e a linha do Turbo embaixo do banner some sobre a foto.
