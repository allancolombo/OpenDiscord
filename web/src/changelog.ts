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
  items: ReleaseItem[];
}

export const RELEASES: Release[] = [
  {
    id: '2026-12-11-escritorio-virtual',
    date: '2026-12-11',
    title: 'Escritório virtual e convites',
    items: [
      { emoji: '🏢', title: 'Escritório virtual', text: 'Em "Adicionar servidor", agora você escolhe o tipo: canais de voz, como sempre, ou um escritório virtual em pixel art, onde cada pessoa anda com um boneco. Por enquanto só a administração do Concord cria escritórios; para todo mundo a opção aparece como "Em breve".' },
      { emoji: '🚪', title: 'Salas com porta', text: 'No escritório, clique no chão ou use as setas para andar. Numa sala privada, bata na porta: o dono da sala recebe o pedido e decide se você entra.' },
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
