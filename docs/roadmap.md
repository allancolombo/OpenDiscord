# Roadmap

Ideias combinadas para depois. Ao começar uma, ela vira spec em `docs/specs/`.

## Próxima etapa

- **Melhorar a tela Aparência e acessibilidade** (Configurações > Aparência): pedido em 04/12/2026, a partir
  de um print da tela atual (tema, espaçamento, tamanho do texto, escala da interface, acessibilidade).
  Definir com o usuário o que muda antes de começar.

## Escritório virtual

Servidor do tipo escritório: mapa isométrico onde cada pessoa anda com um boneco (`server/src/office.ts`,
`web/src/office/`, `web/src/components/OfficeView.tsx`).

- ~~Voz no mapa~~ **feito em 12/12/2026** (local, ainda não publicado): "Entrar na voz" na barra de baixo;
  no aberto ouve quem está a até 3 passos, com o volume baixando com a distância; numa sala, só quem está
  lá dentro. O LiveKit só entrega o microfone a quem está ao alcance (migração 78: canal de voz escondido
  por escritório).
  - Depois: testar com áudio de verdade em dois navegadores e a volta da voz depois de atualizar a página (F5).
- **Visual mais definido** (pedido em 12/12/2026). **Primeira parte feita em 12/12/2026** (local): o canvas
  agora tem o tamanho real na tela (zoom × `devicePixelRatio`), e piso, paredes e móveis saem como polígonos
  suavizados em vez de degraus de pixel (`SMOOTH` em `office/engine.ts`; o modo pixel continua lá). Os
  nomes e as placas também ficaram nítidos. Falta: os bonecos ainda são pixel art (sprites pequenos, que
  esticam no zoom); redesenhá-los em mais detalhe, junto com os móveis, sombras mais suaves e uma
  iluminação melhor. Definir com o usuário se os bonecos continuam com cara de pixel art.
- **Editor do escritório para o dono, no estilo The Sims** (pedido em 12/12/2026): quem é dono do escritório
  (ou tem "gerenciar servidor") entra num modo de edição no próprio mapa para:
  - aumentar ou diminuir o tamanho do mapa e criar mais salas;
  - desenhar as formas das salas, levantar paredes e colocar divisórias e portas;
  - pôr, girar e tirar móveis do catálogo;
  - escolher o tipo de cada sala (aberta, sala comum, privada) e quem entra nas privadas.

  **Primeira versão feita em 12/12/2026** (local): botão "Editar" no topo do mapa para quem gerencia o
  servidor (`components/OfficeEditor.tsx`, regras em `office/edit.ts`). Móveis: catálogo com miniaturas,
  clicar no chão para pôr, arrastar, girar (R), cor e apagar (Delete). Salas: criar, pintar e tirar
  quadradinhos, nome, tipo, cor e lotação. Mapa: largura e profundidade, piso, cor da parede e a entrada.
  Ctrl+Z desfaz; nada vale até salvar, e quem está no mapa vê a mudança na hora.

  **Divisórias feitas em 12/12/2026** (local): categoria "Divisórias" no catálogo, com divisória, divisória
  de vidro, canto e porta. São móveis de 1 quadradinho (meia parede no meio dele): barram o caminho, e a
  porta deixa passar. Clicar e arrastar faz uma fila, que gira sozinha para seguir o arraste e pula o que
  já está ocupado; a fila inteira é um passo só no Ctrl+Z. O mapa pode ir até 50 × 40 (antes 30 × 24), com
  até 80 salas e 2.000 móveis, e a largura e a profundidade podem ser digitadas. Em mapa grande a nitidez
  do zoom é limitada para não passar de ~16 milhões de pixels por tela.

  Falta:
  - divisória barrar a voz: hoje a voz segue as salas, então quem está do outro lado de uma divisória numa
    área aberta ainda ouve; para isolar, pinte uma sala de cada lado;
  - paredes nas bordas dos quadradinhos (mais finas que a divisória de hoje), num formato novo do mapa;
  - na sala privada, escolher o dono e quem entra sem bater (hoje fica como estava; sala nova é de quem criou);
  - ~~escolher vários móveis de uma vez, copiar e colar, e mover uma sala inteira com os móveis~~ **feito em
    12/12/2026** (local): o editor virou o "Estúdio". Retângulo de seleção arrastando no chão (Ctrl soma),
    arrastar a seleção leva os móveis e os pedaços de sala de dentro dela, Delete, setas, Ctrl+C/Ctrl+V/Ctrl+D
    e Ctrl+A. O rascunho fica guardado no navegador (`concord.office.studio.<servidor>`) até "Aplicar", com
    aviso se o escritório mudou depois que ele começou, e dá para limpar móveis, salas ou tudo. Falta girar
    uma seleção inteira e guardar o rascunho no servidor (hoje ele vale só naquele navegador);
  - avisar quem está editando ao mesmo tempo (hoje vale o último que salvar).
- ~~Andar com WASD~~ **feito em 12/12/2026** (local): segurando W, A, S, D ou as setas o boneco anda sem
  parar; a última tecla apertada manda. Só vale com o mapa selecionado, então digitar em outro lugar não mexe
  o boneco. Usa a posição da tecla, então funciona também em teclado AZERTY.
- ~~Câmera com o mouse~~ **feito em 12/12/2026** (local): a rodinha dá zoom (de 0,35x a 3x) mantendo parado
  o ponto embaixo do cursor; segurar o botão do meio e arrastar move a câmera. Os botões + e − continuam.
  Rolar de lado no touchpad ainda rola o mapa.
- Pendência encontrada: o servidor não confere se cada passo é para um quadradinho vizinho (dá para "pular"
  pelo mapa). As salas privadas continuam protegidas, porque a entrada nelas é conferida.

## Insígnias

- ~~Insígnia com período de resgate automático (pela skill do Claude)~~ **feito em 04/12/2026**:
  `criar_insignia`/`alterar_insignia` aceitam `inicio` e `fim` (horário de Brasília); quem entra no Concord
  dentro do período ganha sozinho; a tela da insígnia mostra o período (migração 61).
  - Depois: criar e editar o período também pelo painel (hoje é só pelo Claude).
- ~~Ícones do catálogo nas insígnias~~ **feito em 04/12/2026**: `buscar_icone` no conector (Iconify, só coleções
  de licença livre; game-icons com crédito obrigatório), `icone`, `simbolo_svg`, `svg` e `credito` em
  criar/alterar_insignia; o crédito aparece na tela da insígnia (migração 62).
  - ~~Buscar e escolher o ícone pelo painel~~ **feito em 04/12/2026**: Admin > Personalização >
    "Catálogo de ícones" (busca em português ou inglês, filtro por coleção, prévia na insígnia com as cores)
    põe o ícone escolhido no pedido ao Claude.
  - Depois: criar a insígnia direto pelo painel (nome, descrição, ícone e cores), sem passar pelo Claude.

## Turbo

- **Assinatura paga do Turbo**: a aba Configurações > Turbo já mostra o plano com o botão de assinar
  bloqueado ("em breve"). Por enquanto só a administração dá e tira o Turbo.
- ~~Espirro do turbo ao entrar na chamada~~ **feito em 04/12/2026**: quem tem Turbo entra com o som
  `web/public/sounds/turbo.mp3` no lugar do som de entrada, para a sala toda; dá para trocar por um som
  próprio de até 2 s em Configurações > Turbo (migração 63).
- ~~Turbo por prazo~~ **feito em 04/12/2026**: o painel e o `dar_turbo` aceitam dias (ou sem prazo);
  vencido, sai sozinho (migração 64).
  - Depois: avisar a pessoa uns dias antes do Turbo vencer.
- **Esconder o "Jogando" e as horas jogadas** (personalização do Turbo): pedido em 05/12/2026. Uma opção em
  Configurações > Turbo para a pessoa tirar do perfil o jogo que está jogando agora e as horas jogadas
  (seção de jogos do cartão de perfil). Definir antes de começar se esconde também o "JOGANDO" ao lado do nome
  na lista da chamada e na lista de membros, e se o tempo continua contando nas estatísticas da administração.

## Chamadas e transmissão

- ~~Trocar a malha P2P por um SFU~~ **feito em 06/12/2026**: voz, câmera e tela pelo LiveKit
  self-hosted (tela em simulcast, live só chega a quem assiste, mute de moderação imposto pelo
  servidor, limite de 25 por canal). Indicador "LiveKit ligado" no status da chamada.
  Pendente: modo TV pelo LiveKit (ainda P2P).
- ~~Modificador de voz~~ **feito em 06/12/2026**, exclusivo de Turbo/admin, com "Ouvir minha voz".
- ~~Som para quem transmite quando alguém começa a assistir~~ **feito em 04/12/2026** (categoria
  Transmissão em Configurações > Sons; um aviso por pessoa a cada 10 s).
