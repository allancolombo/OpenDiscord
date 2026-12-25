/**
 * Novidades de cada versão, mostradas uma vez para cada pessoa quando a versão chega ao app
 * (components/WhatsNew.tsx).
 *
 * Para anunciar uma versão nova, ponha a entrada NO COMEÇO da lista com um `id` novo (a data,
 * por exemplo). Quem ainda não viu esse `id` vê a janela uma vez, no próximo carregamento.
 * O número da versão do app muda a cada commit, por isso o aviso segue o `id`, não o número.
 *
 * Regra do projeto (docs/adr/0001-novidades-na-janela-de-atualizacao.md): toda funcionalidade nova e
 * toda correção de bug visível para quem usa entra aqui, no mesmo commit da mudança.
 */
export interface ReleaseItem {
  emoji: string;
  title: string;
  text: string;
}

export interface Release {
  id: string;
  /** dia da versão (AAAA-MM-DD) */
  date: string;
  title: string;
  /** vazio: a janela mostra só o nome */
  items: ReleaseItem[];
}

export const RELEASES: Release[] = [
  {
    id: '2026-12-25-ideias-da-comunidade',
    date: '2026-12-25',
    title: 'Três ideias da comunidade',
    items: [
      { emoji: '🎮', title: 'Chamar pro time', text: 'Clique no controle, ao lado do campo de mensagem de um servidor. O Concord vê qual jogo está aberto, mostra quem também tem e está disponível, e marca essas pessoas num cartão com as vagas do time. Ideia de @zDodoo.' },
      { emoji: '📺', title: 'Assistir pelo canal de voz', text: 'No computador, passe o mouse em cima de quem está ao vivo na lista do canal de voz: aparecem a prévia da tela e o botão “Assistir transmissão”. Ideia de @Arkylz.' },
      { emoji: '🗂️', title: 'Caixinha de novidades', text: 'Clique no brilho da barra de servidores (no app para Windows, na barra de cima) para ver tudo o que já mudou no Concord, com busca. Ideia de @anorakbzg.' },
      { emoji: '🐛', title: 'Menções no tema claro', text: 'O nome de quem é marcado com @ voltou a dar para ler no tema claro.' },
    ],
  },
  {
    id: '2026-12-25-correcoes',
    date: '2026-12-25',
    title: 'Correção de bugs',
    items: [{ emoji: '🛠️', title: 'Correção de bugs', text: 'Pequenos ajustes para o Concord funcionar melhor.' }],
  },
  // Só o nome, de propósito: quem conta as novidades é o próprio Concord, por mensagem (concordLetters.ts).
  {
    id: '2026-12-24-concord',
    date: '2026-12-24',
    title: 'CONCORD?',
    items: [],
  },
  {
    id: '2026-12-24-atualiza-sozinho',
    date: '2026-12-24',
    title: 'Presente de Natal e atualização automática',
    items: [
      { emoji: '🎁', title: '6, 7! Turbo de presente', text: 'Abra o Concord no dia 25 de dezembro e ganhe 6+7 dias de Turbo: 13 dias, de graça. Quem já tem Turbo com prazo ganha esses dias a mais.' },
      { emoji: '🔄', title: 'O Concord atualiza sozinho', text: 'Quando sai uma versão nova, o app recarrega no mesmo canal e guarda o que você estava escrevendo. Numa chamada, ele espera você sair.' },
      { emoji: '✨', title: 'Tudo ganhou movimento', text: 'Janelas, mensagens, reações e chamadas entram e saem com animação, e o logo pisca, pula e dança. Para desligar, use “Reduzir animações” em Aparência e acessibilidade.' },
      { emoji: '🎉', title: 'Mensagens com festa', text: 'Escreva “parabéns”, “feliz natal”, “feliz ano novo” ou “feliz aniversário” e veja o que acontece na conversa.' },
      { emoji: '👆', title: 'Celular: puxe com o dedo', text: 'Os canais e a lista de membros acompanham o dedo. Puxe uma mensagem para a esquerda para responder a ela.' },
      { emoji: '🔧', title: 'Aviso falso ao reconectar', text: 'Quando a conexão voltava, às vezes aparecia “Servidor não encontrado” sem nada estar errado. Corrigido.' },
    ],
  },
  {
    id: '2026-12-24-animacoes',
    date: '2026-12-24',
    title: 'O Concord ganhou movimento',
    items: [
      { emoji: '🎁', title: '6, 7! Turbo de presente no Natal', text: 'Abra o Concord no dia 25 de dezembro e ganhe 6+7 dias de Turbo: 13 dias, de graça. Quem já tem Turbo com prazo ganha esses dias a mais.' },
      { emoji: '✨', title: 'Tudo responde ao toque', text: 'Janelas, menus e avisos abrem e fecham com movimento, os botões afundam ao clicar e a marca do canal escolhido desliza até o próximo. Na chamada, os quadros se arrumam sozinhos quando alguém entra, sai ou ganha destaque.' },
      { emoji: '⚡', title: 'Sua mensagem aparece na hora', text: 'O texto que você envia já entra na conversa, mais claro até o servidor confirmar. Se o envio falhar, ele volta para a caixa de texto.' },
      { emoji: '🔥', title: 'Reações que estouram', text: 'Ao reagir, o emoji salta para fora da mensagem. Contagens de reações, menções e pessoas rolam até o número novo.' },
      { emoji: '🕹️', title: 'O logo ganhou vida', text: 'O “C” do Concord pisca, pula quando chega um aviso no início e, com o mouse em cima, mexe o controle na direção do ponteiro. Na tela de entrada, ele se desenha sozinho.' },
      { emoji: '🎉', title: 'Mensagens com festa', text: 'Escreva “parabéns” e cai confete na conversa. “Feliz aniversário” traz balões, “feliz natal” faz nevar e “feliz ano novo” acende fogos.' },
      { emoji: '🏅', title: 'Insígnia nova gira e solta confete', text: 'Ao ganhar uma insígnia, ela gira e brilha. Se subiu de nível, começa no desenho antigo e para no novo.' },
      { emoji: '🖼️', title: 'Imagem que cresce da miniatura', text: 'Clique numa imagem do chat e ela se abre a partir do lugar onde estava. Ao fechar, volta para lá.' },
      { emoji: '🎨', title: 'Tema novo em círculo', text: 'Ao trocar o tema ou a cor da interface, o visual novo se abre a partir do seu clique.' },
      { emoji: '🗣️', title: 'Chamada e pessoas mais vivas', text: 'A chamada se abre a partir do canal clicado, um anel pulsa em volta de quem fala e o logo dança junto. A foto de quem está digitando aparece embaixo da conversa. Na lista de membros, quem fica online desliza até o lugar certo.' },
      { emoji: '🎚️', title: 'Interruptores nas configurações', text: 'As caixinhas de marcar das opções viraram interruptores. Canais e mensagens também mostram um contorno enquanto carregam.' },
      { emoji: '↕️', title: 'Arrastar ficou mais claro', text: 'Ao arrastar um canal, os outros abrem espaço e mostram onde ele vai cair. Na barra de servidores também.' },
      { emoji: '👆', title: 'Celular: puxe com o dedo', text: 'Os canais e a lista de membros acompanham o dedo. Puxe uma mensagem para a esquerda para responder a ela.' },
      { emoji: '📱', title: 'Conversa abre no fim, no celular', text: 'Ao abrir um canal no celular, a conversa podia começar lá no alto. Agora ela abre na última mensagem.' },
      { emoji: '♿', title: 'Prefere tudo parado?', text: 'Ligue "Reduzir animações" em Aparência e acessibilidade. Quem já usa essa opção no sistema não precisa mexer em nada.' },
    ],
  },
  {
    id: '2026-12-24-mesa-etapa-3',
    date: '2026-12-24',
    title: 'Mesa de RPG: vozes, live e Sombras do Deserto',
    items: [
      { emoji: '👂', title: 'Voz por distância no mapa', text: 'O mestre liga em Ajustes da mesa e escolhe o alcance. Na chamada, quem está longe no mapa fala mais baixo, e paredes e portas fechadas abafam. Quem fala acende na própria fichinha.' },
      { emoji: '👹', title: 'Voz de monstro para o mestre', text: 'O mestre dá uma voz a cada fichinha (monstro, gigante, demônio, goblin, fantasma, máquina ou rádio) e fala por ela, do lugar dela no mapa. Não precisa de Turbo.' },
      { emoji: '🎥', title: 'Overlay da mesa para a live', text: 'Em Ajustes da mesa, o mestre cria um link para o OBS que mostra o grupo, os dados e de quem é a vez. O que está escondido não aparece.' },
      { emoji: '🏜️', title: 'Sombras do Deserto pronto para jogar', text: 'Nas regras da mesa, o mestre escolhe Sombras do Deserto: ficha com Teste, Aposta e Dado das Sombras, Olhos de Teracek, turnos por lado, sete ameaças prontas e o mapa Deserto.' },
    ],
  },
  {
    id: '2026-12-24-mesa-etapa-2',
    date: '2026-12-24',
    title: 'Mesa de RPG: névoa, cenas, fichas e pistas',
    items: [
      { emoji: '🌫️', title: 'Névoa no mapa', text: 'O mestre cobre o mapa e revela aos poucos com o pincel, ou deixa os personagens revelarem ao andar. A névoa respeita paredes e portas, e os inimigos no escuro não aparecem para os jogadores.' },
      { emoji: '🎬', title: 'Cenas com luz, clima e música', text: 'O mestre prepara o próximo mapa sem ninguém ver e leva todos de uma vez. Cada cena tem dia, entardecer ou noite, chuva, neve, neblina, areia ou brasas, e uma música do YouTube com volume só seu.' },
      { emoji: '📜', title: 'Ficha que rola os dados', text: 'Cada personagem tem uma ficha: clique em Força, por exemplo, e o teste sai no chat com o bônus somado. Só o dono e o mestre veem. Dá para começar de um modelo de D&D 5e, de um simples ou do zero.' },
      { emoji: '🗝️', title: 'Notas do mestre e pistas', text: 'O mestre guarda notas só dele e entrega as que quiser, com texto e imagem, para a mesa toda ou só para uma pessoa.' },
      { emoji: '🗺️', title: 'Mapas do Dungeondraft', text: 'Em Mapa e grade, arquivos .dd2vtt entram com a grade no lugar, as paredes, as portas e as luzes.' },
    ],
  },
  {
    id: '2026-12-24-mesa-rpg',
    date: '2026-12-24',
    title: 'Mesa de RPG, em teste',
    items: [
      { emoji: '🎲', title: 'Um servidor que é uma mesa de RPG', text: 'O mestre põe o mapa dele com grade, cria as fichinhas com foto e vida, e cada jogador move a sua, com todo mundo vendo na hora. Tem régua, iniciativa e ordem dos turnos, além dos canais de texto e de voz de sempre. Por enquanto só a administração do Concord cria mesas; em breve abre para todos.' },
      { emoji: '🎯', title: 'Dados na mesa', text: 'Toque num dado ou escreva /r 2d6+3 no chat da mesa. O sorteio é feito no servidor, e o mestre pode rolar escondido.' },
    ],
  },
  {
    id: '2026-12-24-natal-animado',
    date: '2026-12-24',
    title: 'O tema de Natal ganhou vida',
    items: [
      { emoji: '🎶', title: 'Deixe o mouse no ícone do Concord', text: 'Com o tema de Natal ligado, o "C" de gorro dança e toca uma música natalina, só para você ouvir. Tire o mouse e ela para. Para deixar sem música: Configurações > Sons > Música de Natal.' },
      { emoji: '🛷', title: 'Trenó e luzinhas piscando', text: 'De vez em quando um trenó cruza o céu atrás das mensagens, e as luzes do pinheiro e do topo do canal piscam. Com a opção de menos movimento, tudo fica parado.' },
    ],
  },
  {
    id: '2026-12-24-tema-natal',
    date: '2026-12-24',
    title: 'Feliz Natal! Tema de presente para todos',
    items: [
      { emoji: '🎄', title: 'Tema de Natal', text: 'Todo mundo ganhou um tema novo, com ou sem Turbo: neve caindo, luzinhas, fitas e o logo do Concord de gorro. Ele já vem ligado na primeira vez, e você escolhe se fica com ele ou volta ao seu.' },
      { emoji: '🎁', title: 'Resgate até 31 de dezembro', text: 'Quem ficar com o tema até o dia 31 guarda para sempre na conta. Para ligar ou desligar quando quiser: Aparência e acessibilidade > Cores da interface. Com a opção de menos movimento, a neve fica parada.' },
    ],
  },
  {
    id: '2026-12-21-tema-deadlock',
    date: '2026-12-21',
    title: 'Tema Deadlock para quem tem Turbo',
    items: [
      { emoji: '🎩', title: 'O Concord com cara de Deadlock (Turbo)', text: 'Em Aparência e acessibilidade > Cores da interface tem uma opção nova, só para quem tem Turbo: o app inteiro vira colagem punk, com papel rasgado, tinta preta e vermelho-sangue. Funciona no tema escuro e no claro e vale só no seu aparelho.' },
      { emoji: '🕵️', title: 'O ícone entra no clima', text: 'Com o tema Deadlock ligado, o ícone do Concord ganha chapéu e recorte de papel dentro do app e na aba do navegador. No app do Windows, muda também na barra de tarefas e na bandeja, depois de atualizar o app.' },
    ],
  },
  {
    id: '2026-12-19-insignias-ideias-devs',
    date: '2026-12-19',
    title: 'Insígnias para quem melhora o Concord',
    items: [
      { emoji: '💡', title: 'Mente Brilhante', text: 'Insígnia nova para quem manda ideias pela estrela no topo do app. Cada ideia sua que a administração marca como feita conta uma, e ela sobe de Novato (1 ideia) até Imortal (60): a lâmpada acende, ganha raios, moldura, folhas e vira um sol. As ideias que já foram feitas contam. As anônimas ficam de fora, para ninguém descobrir de quem são.' },
      { emoji: '🛠️', title: 'Desenvolvedor do Concord', text: 'Insígnia animada, só de quem faz o Concord. O perfil de quem tem ela abre torto e em construção, e uns segundos depois tudo volta para o lugar. Com a opção de menos movimento ligada no sistema, ele abre normal.' },
      { emoji: '👁️', title: 'Esconder Triunfo e Resiliência', text: 'Ocultar uma dessas duas insígnias do perfil dava erro. Agora funciona como nas outras.' },
    ],
  },
  {
    id: '2026-12-18-perfil-jogo-musica',
    date: '2026-12-18',
    title: 'Jogo favorito e música no perfil',
    items: [
      { emoji: '🎮', title: 'Jogo favorito', text: 'Escolha o seu jogo favorito em Meu perfil: vale qualquer jogo da sua Steam conectada ou um dos que você jogou com o app do Windows aberto. Ele aparece no seu perfil com a capa e o tempo jogado.' },
      { emoji: '🎨', title: 'Favorito com a cara do Concord', text: 'Se o favorito for CS2, Valorant, League of Legends ou Deadlock, o cartão ganha o visual do placar do Concord para o jogo (muro pichado, cartaz, Hextech ou colagem punk) e mostra as vitórias, as derrotas e o aproveitamento contados pelo app.' },
      { emoji: '🎵', title: 'Música do perfil (Turbo)', text: 'Quem tem Turbo pode colar o link de uma música do YouTube, do YouTube Music ou do Spotify e escolher o trecho. Quando alguém abre o seu perfil, toca 30 segundos desse trecho, pelo player do YouTube, como no Groove.' },
      { emoji: '🔇', title: 'Você decide o som', text: 'Na música de um perfil dá para pausar, tirar o som ou desligar a música tocando sozinha ao abrir perfis. Ela não toca sozinha enquanto você está numa chamada.' },
    ],
  },
  {
    id: '2026-12-18-insignias-arte',
    date: '2026-12-18',
    title: 'Cada insígnia com a sua arte',
    items: [
      { emoji: '🎨', title: 'Um estilo para cada insígnia', text: 'As insígnias deixaram de ser todas hexágonos com um ícone: cada uma ganhou um desenho próprio, num estilo artístico diferente das outras.' },
      { emoji: '📈', title: 'Insígnias de nível', text: 'Jogatina virou um controle em pixel art, Presença um letreiro de neon, Resenha um fone em quadrinho pop art, Raízes uma planta de papel recortado (que vira árvore e espalha raízes com o tempo) e Colecionador de Datas um selo postal (a coleção de selos cresce). Cada nível mantém a sua cor e ganha mais detalhes.' },
      { emoji: '✨', title: 'Especiais', text: 'Pioneiro do Beta em planta técnica, Honraria em brasão, Estrela Cadente em aquarela, Turbo em synthwave anos 80 e Dev num terminal antigo de fósforo verde.' },
      { emoji: '📅', title: 'Datas comemorativas', text: 'Cada data tem o seu estilo: Natal em ponto-cruz, Ceia na Call em vitral, Virada em art déco, Virada na Call num relógio de plaquinhas, Carnaval em Memphis anos 80, Páscoa em arte popular, Orgulho Nerd em low poly, Namorados em tatuagem old school, Arraiá em xilogravura de cordel, Fim do Beta em patch bordado, Dia do Gamer em isométrico, Dia das Crianças em giz de cera, Dia das Bruxas em silhueta e o aniversário do Concord em 3D inflado. A primeira edição continua com o contorno dourado.' },
    ],
  },
  {
    id: '2026-12-18-insignias-vitorias',
    date: '2026-12-18',
    title: 'Insígnias de vitória e de derrota',
    items: [
      { emoji: '🏆', title: 'Triunfo', text: 'Insígnia nova que sobe de nível com as suas vitórias no Valorant, League of Legends, CS2 e Deadlock, somando todos os jogos: de Novato (10 vitórias) até Imortal (5.000). O desenho é uma mão fazendo o sinal do rock num grafite punk, com tinta escorrendo e munhequeira de tachas; cada nível tem uma cor de spray e ganha mais detalhes, até a coroa. Na janela da insígnia aparece quantas vitórias vieram de cada jogo.' },
      { emoji: '🛡️', title: 'Resiliência', text: 'A irmã do Triunfo: sobe de nível com as derrotas nesses mesmos jogos. É a mesma mão do rock, com curativo em X no dedo: perdeu, voltou para a fila, ganhou ponto na Resiliência.' },
      { emoji: '🎮', title: 'Como conta', text: 'Conta toda partida terminada com o app para Windows aberto, a partir de agora (as partidas de antes não entram). Empates, treinos, partidas personalizadas e a Arena do LoL ficam de fora. No LoL, a contagem precisa da versão nova do app.' },
    ],
  },
  {
    id: '2026-12-17-cs2-graffiti',
    date: '2026-12-17',
    title: 'CS2 na chamada, em estilo graffiti',
    items: [
      { emoji: '🧨', title: 'Placar do CS2 na chamada', text: 'Quem joga CS2 pelo app para Windows agora mostra o placar no quadro da chamada: os pontos do seu lado e do adversário (azul do CT, amarelo do TR) e o mapa pichado no meio, em pedaços de muro velho. Embaixo, um risco por rodada na cor de quem venceu, o seu K/D/A e a bomba plantada. Depois da partida, no menu, aparece o resultado.' },
      { emoji: '🎨', title: 'Cartão do CS2 como muro pichado', text: 'Ao passar o mouse em quem está jogando CS2: um muro velho, manchado e descascado, com cartazes rasgados e o mapa pichado em letras grandes com escorrido, uma etiqueta "Olá, eu sou" com o seu nome no jogo, o placar em adesivos, a placa da rodada, adesivos com K/D/A, MVPs, dinheiro, vida e arma, e a fita zebrada com as horas no rodapé.' },
      { emoji: '🔌', title: 'Como o app lê o CS2', text: 'O app usa a integração oficial do CS2 (a mesma de overlays de transmissão): grava um arquivo na pasta do jogo e recebe o placar no próprio PC, sem mexer no jogo. Se o CS2 já estava aberto quando o app atualizou, feche e abra o jogo uma vez. O CS2 só manda os dados de quem joga, então o placar não mostra os outros nove jogadores.' },
    ],
  },
  {
    id: '2026-12-17-valorant-cartaz',
    date: '2026-12-17',
    title: 'Valorant de cara nova',
    items: [
      { emoji: '🎯', title: 'Placar do Valorant na chamada', text: 'Quem joga Valorant pelo app para Windows ganha um placar com cara de cartaz, como o cartão: os agentes dos dois times como adesivos em volta das rodadas, o mapa em letras recortadas num papel preso com fita, e embaixo um adesivo com "VALORANT" recortado, o elo com o ícone e o grupo. A cor de destaque é a da ultimate do seu agente. Na seleção de agente aparecem os escolhidos; no menu, o resultado da última partida.' },
      { emoji: '🟥', title: 'Cartão do Valorant como cartaz', text: 'Ao passar o mouse em quem está jogando Valorant, o cartão vira um cartaz colado, com as cores do agente inspiradas na ultimate dele (laranja do Phoenix, roxo da Reyna, verde da Viper...): a faixa do mapa, o agente de corpo inteiro, "VALORANT" e o nome do agente em letras recortadas à mão, como cartaz punk, o placar de rodadas, o elo, o grupo, a última partida e aliados e inimigos com o rosto do agente e o elo.' },
      { emoji: '🐛', title: 'Nome do campeão sem caixinha', text: 'No cartão do LoL, nomes com espaço (como Lee Sin e Miss Fortune) mostravam uma caixinha entre as palavras. Agora fica só o espaço.' },
    ],
  },
  {
    id: '2026-12-17-lol-hextech',
    date: '2026-12-17',
    title: 'LoL com visual Hextech',
    items: [
      { emoji: '⚜️', title: 'Placar Hextech na chamada', text: 'Quem joga League of Legends pelo app para Windows ganha um placar dourado e azul no quadro da chamada: abates dos dois times em volta do relógio, torres e dragões, seu campeão com nível, K/D/A, farm e elo, e os retratos dos 10 campeões da partida.' },
      { emoji: '🖼️', title: 'Cartão com o campeão', text: 'Ao passar o mouse em quem está jogando LoL, o cartão vira um cartaz: a arte do campeão rasgada com o nome em letras recortadas, engrenagens, energia hextec, K/D/A, farm por minuto, ouro, participação em abates, o placar dos times e aliados e inimigos com retrato e elo.' },
      { emoji: '🐛', title: 'Cartão inteiro na tela', text: 'Os cartões de jogo mais altos (LoL e Deadlock com os jogadores da partida) não passam mais do fim da janela quando a pessoa está embaixo da lista.' },
    ],
  },
  {
    id: '2026-12-16-deadlock-historico',
    date: '2026-12-16',
    title: 'Deadlock mais em dia',
    items: [
      { emoji: '⏱️', title: 'Última partida mais rápida', text: 'O resultado da última partida do Deadlock e as vitórias e derrotas do dia agora são conferidos a cada 2 minutos, e não mais a cada 5. A partida ainda precisa chegar na API da comunidade, o que pode levar alguns minutos.' },
    ],
  },
  {
    id: '2026-12-16-avisos-de-som',
    date: '2026-12-16',
    title: 'Avisos de som de volta',
    items: [
      { emoji: '🐛', title: 'Sons de aviso', text: 'Os sons de mensagem nova, de microfone, de transmissão e da cutucada voltaram a tocar. A opção "Áudios padrão do Concord", em Configurações > Sons, agora liga e desliga só os efeitos padrão do painel de sons.' },
    ],
  },
  {
    id: '2026-12-16-deadlock',
    date: '2026-12-16',
    title: 'Placar do Deadlock',
    items: [
      { emoji: '💀', title: 'Deadlock na chamada', text: 'Quem joga Deadlock pelo app para Windows mostra no quadro da chamada o elo, as vitórias e derrotas do dia e o resultado da última partida. Em partida ao vivo, aparecem as almas dos dois times e os heróis de cada lado.' },
      { emoji: '🧷', title: 'Cartão punk', text: 'Ao passar o mouse em quem está jogando, o cartão do Deadlock vira um cartaz recortado: retrato do herói, elo, carimbo de vitória ou derrota, abates, mortes, almas e, ao vivo, os 12 jogadores com seus heróis.' },
      { emoji: 'ℹ️', title: 'De onde vêm os dados', text: 'O Deadlock não tem uma API no PC, então os dados vêm da API da comunidade (deadlock-api.com) pela conta da Steam aberta no computador. A partida ao vivo só aparece quando ela está entre as partidas que a API acompanha, e o resto pode levar alguns minutos para atualizar. Precisa do app atualizado.' },
    ],
  },
  {
    id: '2026-12-16-cartao-de-perfil-sem-pulos',
    date: '2026-12-16',
    title: 'Cartão de perfil abre pronto',
    items: [
      { emoji: '🪪', title: 'Sem crescer nem pular', text: 'O cartão de perfil agora abre já com banner, GIFs, insígnias e jogos no lugar, em vez de aparecer vazio e crescer depois. Ele começa a carregar quando você passa o mouse ou toca no nome de alguém.' },
    ],
  },
  {
    id: '2026-12-16-perfil-dos-bots',
    date: '2026-12-16',
    title: 'Visual novo do Groove e do Lorito',
    items: [
      { emoji: '🎧', title: 'Groove de cara nova', text: 'O Groove virou um disco de vinil de fone e óculos, em verde de gibi e videogame antigo. O cartão de perfil dele ganhou banner PRESS PLAY com equalizador, fundo com os comandos em adesivos, faíscas e o nome em letra de gibi.' },
      { emoji: '🦜', title: 'Lorito animado', text: 'A foto do Lorito agora é um periquito que fala, pisca e muda de rosa para azul. O cartão dele tem um pôr do sol retrô no banner, com o Lorito de óculos escuros, e um fundo cheio de papagaios de todas as cores.' },
    ],
  },
  {
    id: '2026-12-16-som-dos-outros-apps',
    date: '2026-12-16',
    title: 'Música e outros sons sem abafar na chamada',
    items: [
      { emoji: '🎧', title: 'Outros apps sem abafar', text: 'No app para Windows, entrar numa chamada não pede mais ao Windows o modo de ligação, que abaixava ou abafava o som de outros programas, como o YouTube Music. Precisa do app atualizado.' },
    ],
  },
  {
    id: '2026-12-16-quem-assiste-a-live',
    date: '2026-12-16',
    title: 'Quem está assistindo a live',
    items: [
      { emoji: '👁️', title: 'Olho de quem assiste', text: 'Na lista da chamada, um olhinho aparece ao lado do nome de quem está assistindo uma live. Passe o mouse nele para ver de quem é a live.' },
      { emoji: '🎮', title: 'Live por cima do jogo', text: 'No app para Windows, a lista da chamada por cima do jogo mostra LIVE em quem transmite e o olhinho em quem assiste, e avisa quando alguém da chamada inicia uma live. Precisa do app atualizado.' },
    ],
  },
  {
    id: '2026-12-16-groove-no-app',
    date: '2026-12-16',
    title: 'Groove toca no app de cada um',
    items: [
      { emoji: '🎧', title: 'Ouvir junto', text: 'O Groove não manda mais o som pela chamada: a música toca no seu app, no player do YouTube, no mesmo ponto para todos. Assim o YouTube não bloqueia mais o bot. Quem pede música já ouve; quem está na chamada vê o convite com a capa e escolhe Ouvir junto ou Agora não.' },
      { emoji: '🔊', title: 'Player no canto da tela', text: 'Quem ouve tem o player do Groove no canto da tela, em qualquer parte do app: pausar e pular valem para todos, o volume é só seu, e Parar de ouvir sai quando quiser. O autoplay continua com músicas no mesmo estilo.' },
      { emoji: '🎚️', title: 'Transição entre músicas', text: 'No fim de cada música, a próxima já entra por cima: uma abaixa enquanto a outra sobe, sem silêncio no meio, venha ela da fila ou do autoplay. Pular ainda troca na hora. O botão Transição no painel do Groove liga e desliga, e !crossfade muda a duração (de 1 a 12 segundos; o padrão é 6).' },
      { emoji: '🎧', title: 'Fone na foto', text: 'Na chamada, quem está ouvindo o Groove ganha um fone por cima da foto, e um fone pequeno ao lado do nome na lista do canal de voz.' },
      { emoji: '🎮', title: 'Música no overlay', text: 'No app de Windows, o overlay do jogo mostra a música que você está ouvindo, com a capa, o nome e o artista, como o do Spotify. Chega com a próxima atualização do app de Windows.' },
      { emoji: '🐛', title: 'Vídeo que não toca fora do YouTube', text: 'Quando o dono do vídeo não deixa tocar em outros sites, o Groove procura outra versão da mesma música e avisa no chat. Se só o seu player não toca, a música dos outros continua; se nenhum player toca 3 seguidas, ele para a fila e avisa, em vez de trocar de música sem parar. Por enquanto o Groove toca só do YouTube (links do Spotify viram busca no YouTube).' },
    ],
  },
  {
    id: '2026-12-15-groove',
    date: '2026-12-15',
    title: 'Groove, o bot de música',
    items: [
      { emoji: '🎵', title: 'Música na chamada', text: 'O Groove é um bot que entra na sua chamada e toca música: !play com o nome ou o link (YouTube, SoundCloud ou música do Spotify), fila, votação para pular, repetir, volume e !ajuda com todos os comandos. Ele já vem em todo servidor, com foto própria; se alguém expulsar, "Adicionar o Groove" no menu do servidor traz de volta.' },
      { emoji: '🎛️', title: 'Painel do Groove', text: 'Na chamada, clique no quadro do Groove: aparece a música com a capa, a barra para ir a qualquer ponto, pausar, pular, voltar, repetir, embaralhar, volume, autoplay, a fila (tocar agora, subir, descer, tirar) e uma caixa para pôr música ou buscar e escolher. Vale para todo mundo na chamada, com as mesmas regras do chat.' },
      { emoji: '📻', title: 'Autoplay no mesmo estilo', text: 'Quando a fila acaba, o Groove continua com músicas parecidas com a última que tocou, sem repetir, e mostra no !fila qual vem depois. !autoplay desliga.' },
      { emoji: '🤖', title: 'Bots na chamada', text: 'Bots agora podem entrar em canais de voz de servidor (com o servidor de voz ligado). Você ouve um bot como qualquer pessoa da chamada.' },
    ],
  },
  {
    id: '2026-12-15-android-atualiza-sozinho',
    date: '2026-12-15',
    title: 'App Android se atualiza sozinho',
    items: [
      { emoji: '⬇️', title: 'Atualização do app Android', text: 'O app de Android baixa sozinho as versões novas e pergunta se você quer instalar por cima. Na primeira vez, o Android pede para permitir que o Concord instale apps. Durante uma chamada ele espera você sair.' },
    ],
  },
  {
    id: '2026-12-15-chamada-celular',
    date: '2026-12-15',
    title: 'Chamada no celular',
    items: [
      { emoji: '📱', title: 'Chamada com o celular deitado', text: 'No celular deitado, toque no canal de voz e a chamada ocupa a tela toda, sem a lista de canais do lado. Para voltar aos canais, use o botão de menu no topo ou o voltar do aparelho.' },
      { emoji: '🐛', title: 'Live em tela cheia no celular', text: 'O botão de tela cheia agora aparece na transmissão no celular e funciona também no app de Android. Toque nele de novo ou use o voltar do aparelho para sair.' },
      { emoji: '🐛', title: 'Um botão de microfone só', text: 'Com o celular deitado, o botão de silenciar não aparece mais repetido na chamada.' },
    ],
  },
  {
    id: '2026-12-15-transmissao-tela',
    date: '2026-12-15',
    title: 'Transmissão de tela mais leve',
    items: [
      { emoji: '🩺', title: 'Diagnóstico da live', text: 'Transmitindo, clique na qualidade da sua live e ligue Diagnóstico da transmissão: aparece em cima da imagem se a qualidade está caindo por causa do PC ou da internet, e quanto cada etapa demora.' },
      { emoji: '✨', title: 'Live mais nítida no app', text: 'No app para Windows, a imagem da sua transmissão é reduzida pela placa de vídeo e vai direto para o vídeo, sem uma compressão a mais no caminho: fica mais nítida e quase não pesa no processador. Precisa do app atualizado.' },
      { emoji: '🐛', title: 'Live de jogo estável', text: 'A transmissão de tela pesa menos no PC de quem transmite: com um jogo aberto, quem assiste não recebe mais a imagem caindo para 240p. A qualidade Equilibrado agora usa até 6 Mbps, deixando mais folga na internet.' },
    ],
  },
  {
    id: '2026-12-14-jogadores-da-partida',
    date: '2026-12-14',
    title: 'Quem está na partida',
    items: [
      { emoji: '🎮', title: 'Jogadores da partida', text: 'Jogando League of Legends ou Valorant com o app para Windows, passe o mouse em quem está jogando para ver aliados e inimigos com o campeão ou agente e o elo. Na chamada, eles aparecem embaixo do placar. No Valorant, o elo aparece só para aliados, e quem está no modo stream fica oculto.' },
    ],
  },
  {
    id: '2026-12-13-mensagens-voz',
    date: '2026-12-13',
    title: 'Mensagens de voz no chat',
    items: [
      { emoji: '🎙️', title: 'Gravar e enviar áudio', text: 'No chat de um canal ou conversa privada, toque no microfone, autorize a gravação e fale por até 3 minutos. Pare para ouvir a prévia e escolha Enviar áudio ou Descartar. Funciona no celular e no PC com navegador ou app compatível, respeitando as permissões de anexos do canal.' },
    ],
  },
  {
    id: '2026-12-13-aparencia-sons',
    date: '2026-12-13',
    title: 'Suas cores e seus sons',
    items: [
      { emoji: '🎨', title: 'Cores da interface', text: 'Em Aparência e acessibilidade, escolha Concord, Meia-noite, Floresta, Café, Rosa ou Grafite. Personalize também a cor de fundo e a de destaque: chat, barras laterais, campos e menus mudam na hora, só neste aparelho. Voltar ao padrão desfaz a personalização.' },
      { emoji: '🔔', title: 'Só sons personalizados', text: 'Os áudios e avisos que vêm no Concord ficam desligados por padrão, inclusive a entrada Turbo padrão e os efeitos padrão do painel. Os sons personalizados enviados pelos usuários continuam disponíveis. Para reativar os avisos neste aparelho, abra Configurações > Sons > Áudios padrão do Concord.' },
    ],
  },
  {
    id: '2026-12-13-convites-acesso',
    date: '2026-12-13',
    title: 'Correções nos convites',
    items: [
      { emoji: '🐛', title: 'Convite após o Google', text: 'O convite do servidor fica guardado durante a entrada pelo Google ou GitHub. No cadastro, você também pode colar o link completo de acesso ao Concord.' },
    ],
  },
  {
    id: '2026-12-13-midia-mobile',
    date: '2026-12-13',
    title: 'Chamadas melhores no celular',
    items: [
      { emoji: '📱', title: 'Transmitir pelo Android', text: 'No app Android atualizado, toque em compartilhar tela na chamada e autorize a captura. Pare pelo mesmo botão ou pela notificação do Android. A transmissão inclui a imagem, sem o áudio interno dos aplicativos.' },
      { emoji: '🔊', title: 'Telefone ou viva-voz', text: 'No app Android atualizado, toque no botão de saída de áudio da chamada para alternar entre telefone, viva-voz e os fones disponíveis.' },
      { emoji: '🎚️', title: 'Volume de um em um', text: 'Ajuste os controles de volume das pessoas, transmissões, sons e players em passos de 1%.' },
      { emoji: '🐛', title: 'Digitar para ouvir junto', text: 'Os painéis de assistir e ouvir junto permanecem abertos quando o teclado do celular aparece. Digite ou cole o link sem perder o campo.' },
    ],
  },
  {
    id: '2026-12-12-imagens-promocoes',
    date: '2026-12-12',
    title: 'Imagens nas promoções',
    items: [
      { emoji: '🖼️', title: 'Jogos com imagem', text: 'As novas ofertas do canal de promoções mostram o banner ou a capa do jogo quando estiver disponível. O preço, o desconto e o link continuam na mesma mensagem.' },
    ],
  },
  {
    id: '2026-12-12-promocoes-integracoes',
    date: '2026-12-12',
    title: 'Promoções de jogos e integrações',
    items: [
      { emoji: '🏷️', title: 'Promoções de jogos', text: 'Em Configurações do servidor, abra Promoções de jogos para escolher um canal e receber ofertas da Steam, Nuuvem e Epic Games em reais. Ajuste o desconto mínimo e pause as publicações quando quiser.' },
      { emoji: '🔐', title: 'Chaves de integrações', text: 'A administração do Concord pode cadastrar, testar e substituir a chave das promoções em Configurações > Admin > Integrações, confirmando a identidade. As mudanças valem sem reiniciar e a chave salva não aparece novamente.' },
    ],
  },
  {
    id: '2026-12-11-escritorio-virtual',
    date: '2026-12-11',
    title: 'Escritório virtual e convites',
    items: [
      { emoji: '🏢', title: 'Escritório virtual', text: 'Em "Adicionar servidor", agora você escolhe o tipo: canais de voz, como sempre, ou um escritório virtual em pixel art, onde cada pessoa anda com um boneco. Por enquanto só a administração do Concord cria escritórios; para todo mundo a opção aparece como "Em breve".' },
      { emoji: '🚪', title: 'Salas com porta', text: 'No escritório, clique no chão ou use as setas para andar. Numa sala privada, bata na porta: o dono da sala recebe o pedido e decide se você entra.' },
      { emoji: '🎙️', title: 'Voz no mapa', text: 'No escritório, clique em "Entrar na voz", na barra de baixo. No corredor você ouve quem está perto, e a voz vai baixando com a distância; numa sala, só quem está lá dentro. Quem está fora da sala não ouve nada.' },
      { emoji: '🛠️', title: 'Estúdio do escritório', text: 'Quem gerencia o servidor ganhou o botão "Estúdio" no topo do mapa: escolha móveis no catálogo e clique no chão para colocar, arraste para mudar de lugar, gire com R e apague com Delete. Dá também para criar e pintar salas, mudar o tamanho do mapa, o piso, a parede e a entrada, ou limpar tudo e começar do zero. É um rascunho: fica guardado no seu navegador (pode fechar e voltar depois) e só muda para os outros quando você clicar em "Aplicar". Ctrl+Z desfaz.' },
      { emoji: '🔲', title: 'Selecionar vários de uma vez', text: 'No Estúdio, arraste no chão para fazer um retângulo e selecionar tudo o que está dentro, como no Windows (Ctrl soma mais coisas). Arraste a seleção para levar os móveis, e o pedaço da sala vai junto. Delete apaga, as setas levam de 1 em 1, Ctrl+C e Ctrl+V copiam e colam, e Ctrl+D duplica.' },
      { emoji: '🧱', title: 'Divisórias e escritórios maiores', text: 'No editor, a nova categoria "Divisórias" tem divisória, divisória de vidro, canto e porta. Clique e arraste para fazer uma fila de divisórias, que segue a direção do mouse. Elas barram o caminho e a porta deixa passar. O mapa agora vai até 50 × 40 quadradinhos, e dá para digitar a largura e a profundidade.' },
      { emoji: '✨', title: 'Mapa mais nítido', text: 'O escritório agora é desenhado na resolução da sua tela: paredes, piso e móveis têm bordas lisas em vez de serrilhadas, mesmo com zoom.' },
      { emoji: '🕹️', title: 'Andar com WASD e câmera pelo mouse', text: 'Com o mapa selecionado, um toque em W, A, S ou D (ou nas setas) anda 1 quadradinho; segurando, o boneco anda sem parar. A rodinha do mouse dá zoom onde o cursor está, e segurando o botão do meio você arrasta a câmera para os lados.' },
      { emoji: '🧍', title: 'Seu boneco do seu jeito', text: 'Em "Meu boneco", no topo do escritório, escolha o cabelo e a cor dele, os olhos, a pele, a camisa, calça, bermuda ou saia e o sapato. O boneco vale em todos os escritórios.' },
      { emoji: '🎨', title: 'Skin no molde', text: 'Na aba Skin, baixe o PNG do seu boneco, edite num editor de pixel art e envie de volta. Tem um prompt pronto para colar no Claude junto com a skin e pedir o que quiser.' },
      { emoji: '🖼️', title: 'Logo do escritório', text: 'Quem cria o escritório pode enviar uma logo: ela vira o ícone do servidor e fica pendurada na parede do mapa.' },
      { emoji: '🎟️', title: 'Convites', text: 'No menu do seu perfil, abra Convites para gerar um código ou link e mandar para quem você quer trazer. Dá para mandar por e-mail também.' },
      { emoji: '🤝', title: 'Já entra como amigo', text: 'Quem criar a conta pelo seu convite vira seu amigo na hora. Cada pessoa tem um número limitado de convites, que diminui a cada nova geração.' },
      { emoji: '✨', title: 'Menu do perfil mais enxuto', text: 'O menu do seu avatar ficou mais compacto, com os status lado a lado.' },
    ],
  },
  {
    id: '2026-12-09-msn',
    date: '2026-12-09',
    title: 'Chame a atenção como nos velhos tempos',
    items: [
      { emoji: '👉', title: 'Cutucar', text: 'Nas conversas privadas, use o raio ao lado do emoji para cutucar: a tela de quem recebe treme, com zumbido e tudo.' },
      { emoji: '🕺', title: 'O gordão dançando', text: 'No mesmo botão, mande o gordão atravessar a tela da outra pessoa dançando, ou faça chover beijos, corações e risadas.' },
    ],
  },
  {
    id: '2026-12-09-permissao-para-desenhar',
    date: '2026-12-09',
    title: 'Você decide quem desenha na sua live',
    items: [
      { emoji: '✏️', title: 'Permissão para desenhar', text: 'Use o lápis no canto da live para pedir permissão para desenhar. Quem transmite pode permitir, recusar e revogar a autorização nos avisos da chamada.' },
      { emoji: '🎬', title: 'Assistir e ouvir num botão só', text: 'Na chamada, o YouTube e a rádio agora ficam juntos num botão com ícone novo: o card mostra os dois em abas, é só escolher.' },
      { emoji: '👀', title: 'Quem está no servidor', text: 'Passe o mouse num servidor da barra da esquerda para ver quantas pessoas estão online e quem está em cada chamada, sem precisar abrir.' },
      { emoji: '📑', title: 'Duplicar canal', text: 'Clique com o botão direito num canal de texto ou de voz e escolha "Duplicar canal": a cópia vem logo abaixo, com as mesmas configurações e permissões.' },
      { emoji: '⚙️', title: 'Engrenagem nas configurações', text: 'O botão de configurações de voz, vídeo e sons agora é uma engrenagem, mais fácil de achar.' },
      { emoji: '🧹', title: 'Barra de rolagem mais limpa', text: 'As barras de rolagem não têm mais setas nem fundo: só a barra, flutuando.' },
      { emoji: '🎛️', title: 'Barra da chamada enxuta', text: 'Na chamada, "assistir juntos", atividades e o painel de sons agora ficam dentro do botão "…", deixando a barra mais limpa.' },
      { emoji: '🙈', title: 'Parar de assistir às lives', text: 'Enquanto você assiste à transmissão de alguém, aparece um botão ao lado do compartilhar tela para parar de assistir a todas de uma vez.' },
      { emoji: '📧', title: 'E-mails com a cara do Concord', text: 'Os e-mails de confirmação e de redefinição de senha agora chegam com o tema do app, a logo e um botão de ação. A administração configura o servidor de e-mail e testa o envio em Configurações > E-mail.' },
      { emoji: '📩', title: 'Vincular e-mail por código', text: 'Em Conta e segurança, vincular o e-mail não pede mais a senha: você recebe um código de 6 dígitos no e-mail e digita para confirmar.' },
      { emoji: '🔐', title: 'Aviso de novo acesso', text: 'Com o e-mail vinculado, você recebe um aviso por e-mail sempre que sua conta é acessada de um dispositivo novo.' },
      { emoji: '🔗', title: 'E-mail do Google automático', text: 'Ao entrar ou conectar o Google (ou o GitHub), se a sua conta ainda não tinha e-mail, o e-mail verificado do provedor é vinculado sozinho.' },
      { emoji: '🚪', title: 'Sair', text: 'O menu da sua conta (no canto de baixo) agora tem a opção "Sair" para encerrar a sessão neste aparelho.' },
      { emoji: '🔊', title: 'Alarme do sensor no seu volume', text: 'O alarme do sensor de pinto mole agora respeita o volume e o liga/desliga de som em Configurações > Sons, em vez de tocar no máximo para todo mundo.' },
    ],
  },
  {
    id: '2026-12-08-iniciar-com-windows',
    date: '2026-12-08',
    title: 'Concord abrindo junto com o Windows',
    items: [
      { emoji: '🚀', title: 'Iniciar com o Windows', text: 'Em Configurações > App desktop, ligue "Abrir o Concord quando o computador ligar". Dá para abrir só na bandeja, sem a janela (só no app para Windows).' },
    ],
  },
  {
    id: '2026-12-08-chamadas',
    date: '2026-12-08',
    title: 'Chamadas com muito mais coisa',
    items: [
      { emoji: '👀', title: 'Prévia da live', text: 'Passe o mouse no selo LIVE, na lista de canais, para ver a tela de quem transmite antes de entrar.' },
      { emoji: '🎥', title: 'Webcam junto da live', text: 'Mostre a sua câmera num canto da transmissão. Escolha o canto e o tamanho no menu de qualidade da sua live.' },
      { emoji: '✏️', title: 'Rabiscos na tela', text: 'Use o lápis no canto da live para desenhar por cima. No app para Windows, quem transmite vê os rabiscos na própria tela.' },
      { emoji: '🖱️', title: 'Pedir controle da tela', text: 'Peça para usar o mouse e o teclado de quem transmite. A pessoa precisa permitir e pode tirar o controle a qualquer hora (só pelo app para Windows).' },
      { emoji: '🤫', title: 'Sussurro', text: 'Clique com o botão direito em alguém da chamada e escolha "Sussurrar". Segure V e só essa pessoa ouve você.' },
      { emoji: '🎵', title: 'Rádio da chamada', text: 'Use o botão de música para montar uma fila do YouTube que todos ouvem juntos, com volume separado da voz.' },
      { emoji: '📱', title: 'Celular como câmera', text: 'Com a chamada aberta no PC, abra o mesmo canal no celular e toque em "Usar este aparelho como câmera".' },
      { emoji: '📊', title: 'FPS e ping', text: 'Jogando com o app para Windows, o seu FPS e o seu ping aparecem no seu quadro da chamada. O Windows pede permissão uma vez.' },
      { emoji: '🖼️', title: 'Galeria do canal', text: 'Fotos, vídeos, arquivos e links que já mandaram no canal ficam num lugar só, no ícone de imagens do topo do chat.' },
    ],
  },
];

export const LATEST_RELEASE = RELEASES[0]!;
