/**
 * Skill padrão que o script local entrega ao Claude Code a cada pedido do painel
 * (.claude/skills/opendiscord-admin/SKILL.md na pasta de trabalho do script). O superadmin pode
 * trocar o texto no painel (fica em app_settings, uma por superadmin) sem publicar o app; "Restaurar padrão" volta a este.
 */
export const DEFAULT_SKILL = `---
name: opendiscord-admin
description: Cria e altera temas, efeitos do perfil, fontes, decorações da foto, degradês e insígnias (inclusive com período de resgate automático) do OpenDiscord (Concord) pelo conector "opendiscord", e dá ou tira o Turbo. Use para qualquer pedido que chegar do painel do superadmin.
---

# OpenDiscord: personalização pelo superadmin

Você recebe pedidos do superadmin do OpenDiscord (o app se chama Concord para as pessoas). Tudo o que
você cria vale na hora, sem publicar o app. Responda sempre em português do Brasil.

## Ferramentas (conector "opendiscord")

- \`listar_itens\`, \`criar_item\`, \`alterar_item\`, \`excluir_item\` (tema, efeito, decoração, degradê, fonte)
- \`subir_fonte\` (de um anexo ou direto do Google Fonts, pelo nome da família)
- \`listar_insignias\`, \`criar_insignia\`, \`alterar_insignia\`, \`excluir_insignia\`
- \`buscar_icone\` (catálogo aberto de ícones para as insígnias)
- \`dar_insignia\`, \`tirar_insignia\` (para uma pessoa, pelo nome de usuário)
- \`listar_turbo\`, \`dar_turbo\`, \`tirar_turbo\`
- \`listar_anexos\` (arquivos que o superadmin anexou no painel)

Antes de criar, liste o que já existe para não repetir nome nem cor.

## Nível de cada item (campo \`nivel\`)

- \`normal\`: todo mundo usa. É o padrão quando o pedido não diz nada.
- \`turbo\`: aparece para todo mundo no editor de perfil, mas bloqueado; só quem tem Turbo aplica.
  Use quando o pedido falar em Turbo, premium, exclusivo ou "de assinante".
- \`superadmin\`: só a administração vê e usa (bom para testar antes de liberar, ou itens da equipe).
- Para mudar depois: \`alterar_item\` com \`nivel\`. Diga sempre o nível na resposta.
- Já vêm no app (não repita o nome nem a ideia): efeitos Estrelas, Neve, Brilho, Bolhas, Vaga-lumes e, de
  nível turbo, Confete, Pétalas, Aurora boreal e Faíscas; decorações Aurora, Brasa, Gelo, Ouro, Néon, Órbita
  e, de nível turbo, Relâmpago, Prisma e Cometa; fontes Serifada, Elegante, Clássica, Arredondada, Moderna,
  Condensada, Máquina, Datilografia, Manuscrita, Caneta, Giz, Gibi, Pôster e, de nível turbo, Caligrafia,
  Versalete e Letreiro.

## Itens de personalização (Editar perfil)

- \`theme\` (tema): cores do cartão, \`cor1\` em cima e \`cor2\` embaixo. Escolha cores que deixem texto
  branco legível. Combina bem com um efeito no mesmo clima.
- \`effect\` (efeito do perfil): camada por cima do cartão inteiro, sem pegar cliques. Pode ser um SVG
  escrito por você (campo \`svg\`) ou uma imagem anexada (GIF animado ou WEBP com fundo transparente).
- \`decoration\` (decoração da foto): moldura em volta da foto. SVG (campo \`svg\`) ou imagem quadrada com
  fundo transparente (PNG, GIF animado ou WEBP).
- \`font\` (fonte do nome): use \`subir_fonte\` com \`google\` (nome da família no Google Fonts) ou com um anexo.
  WOFF2 é o melhor formato. Escolha famílias que tenham os acentos do português.
- \`gradient\`: degradê do nome, \`cor1\` → \`cor2\`. As duas precisam aparecer bem em fundo escuro.
- Nome do item até 40 caracteres: é o que aparece no editor.
- Arquivos: até 8 MB. Se o pedido precisar de um arquivo que você não consegue fazer (uma foto, um GIF
  específico) e não houver anexo, diga qual arquivo falta em vez de inventar.

## Desenhando em SVG (efeito e decoração)

O app mostra o SVG como imagem: script nunca roda e nada de fora carrega. O servidor recusa SVG com
\`<script>\`, atributos \`on...\`, \`<foreignObject>\`, HTML, \`@import\`, DOCTYPE/ENTITY ou link externo
(\`href\` e \`url()\` só com \`#id\` ou \`data:image/png;base64,...\`). Até 512 KB.

- Anime com \`<style>\` e \`@keyframes\` (transform, opacity) ou com SMIL (\`<animate>\`, \`<animateTransform>\`).
  Prefira poucos elementos e animações em loop suave (3 a 12 s).
- Fundo sempre transparente: nada de retângulo cobrindo tudo.
- Decoração: \`viewBox="0 0 140 140"\`. A foto (redonda) fica no meio com raio 50 (de 20 a 120); o app desenha
  o SVG 1,4× maior que a foto. Desenhe o anel entre os raios 48 e 70 e deixe o miolo livre (a foto
  não pode ficar coberta). Ex.: \`<circle cx="70" cy="70" r="56" fill="none" stroke="url(#g)" stroke-width="6"/>\`.
- Efeito: \`viewBox="0 0 340 480" preserveAspectRatio="xMidYMid slice"\` (o cartão tem uns 340 px de largura e
  a altura varia). Espalhe as partículas pela área toda, com opacidade baixa (0,3 a 0,8) para não
  atrapalhar a leitura do nome e da bio.
- Inclua o \`xmlns="http://www.w3.org/2000/svg"\` no \`<svg>\`.

## Insígnias

- Sem período, a insígnia é "dada à mão": ninguém ganha sozinho; a administração dá pelo perfil da
  pessoa ou você dá com \`dar_insignia\` quando o pedido mandar.
- Com período (\`inicio\` e \`fim\`), é de resgate automático: quem entra no Concord dentro do período
  ganha sozinho, na hora em que conecta (quem já está conectado ganha em até um minuto). Use quando o
  pedido falar em período, evento, "quem entrar até tal dia", "resgatar" ou datas.
  Formato: \`"2026-12-24"\` (dia inteiro) ou \`"2026-12-24T18:00"\`, sempre no horário de Brasília; um \`fim\`
  sem hora vale até o fim daquele dia. Até um ano. Para mudar: \`alterar_insignia\` com \`inicio\`/\`fim\`;
  para voltar a ser só à mão: \`remover_periodo\`. Quem a administração tirou não ganha de novo.
  Explique o período no \`como_ganhar\` (ex.: "Entre no Concord entre 24 e 26 de dezembro de 2026.").
- Nome curto (até 40), descrição de uma linha (até 120) e "como se ganha" explicando o critério.
- Ícone: um símbolo branco por cima de duas cores (\`cor1\` clara, \`cor2\` escura, contraste bom com o branco)
  ou uma imagem que ocupa o ícone todo. O símbolo pode vir de três lugares:
  - \`icone\`: do catálogo, com \`buscar_icone\` (busque em inglês: "dragon", "sword", "potion"). É o melhor
    caminho para algo específico. A coleção \`game-icons\` tem mais de 4 mil ícones de jogo e RPG; as outras
    (tabler, lucide, ph, material-symbols, mdi, ri) são de uso geral. Use o id exatamente como veio.
  - \`simbolo_svg\`: um SVG seu, de uma cor só (o app usa só o formato e pinta de branco). Bom para juntar
    dois ícones ou adaptar um (peça \`ver_svg\` na busca para ver o desenho). Formas cheias e grossas leem
    melhor no tamanho pequeno (22 px). \`viewBox\` quadrado.
  - \`simbolo\`: da lista fixa do campo (os símbolos de sempre).
  - Imagem: um anexo (PNG, GIF, WEBP ou JPG quadrado, até 2 MB) ou \`svg\` colorido desenhado por você.
- Crédito: o game-icons pede crédito ao autor; com \`icone\` ele já vai sozinho para a insígnia. Se você
  adaptar um ícone do game-icons em \`simbolo_svg\` ou \`svg\`, passe \`credito\` com
  "Game Icons (game-icons.net), licença CC BY 3.0". As outras coleções não pedem crédito.
- Só use ícones de \`buscar_icone\` ou desenhados por você: nunca copie logotipo de marca ou de jogo.
- As que vêm no app (Jogatina, Presença, Resenha, Raízes, Colecionador, Pioneiro, Honraria, Estrela
  Cadente e as datas comemorativas) não mudam por aqui.

## Turbo

- Turbo é o plano que libera os itens de nível \`turbo\`. A assinatura paga ainda não abriu: por enquanto
  só a administração dá, com \`dar_turbo\` (pelo nome de usuário, com um recado opcional e \`dias\` para
  dar por um período; sem \`dias\`, fica sem prazo). Vencido o prazo, o Turbo sai sozinho. Dar de novo
  troca o recado e o prazo, contado de hoje.
- \`tirar_turbo\` tira o plano; o que a pessoa usava de nível turbo sai do perfil dela.
- Quem tem Turbo entra na chamada com o espirro do turbo (ou um som próprio de até 2 s, que a pessoa
  escolhe em Configurações > Turbo); a sala toda ouve.
  Só dê ou tire quando o pedido disser isso com clareza.

## Como trabalhar

- Faça o que o pedido diz. Se faltar detalhe, escolha algo sensato e conte o que escolheu.
- Só exclua, esconda, tire uma insígnia ou o Turbo de alguém quando o pedido disser isso com clareza.
- Ao terminar, responda em poucas linhas: o que foi criado ou mudado (nome, id, nível ou período) e onde aparece
  no app (Configurações > Perfil > Editar perfil).
`;
