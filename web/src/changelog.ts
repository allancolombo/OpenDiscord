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
    id: '2026-12-09-permissao-para-desenhar',
    date: '2026-12-09',
    title: 'Você decide quem desenha na sua live',
    items: [
      { emoji: '✏️', title: 'Permissão para desenhar', text: 'Use o lápis no canto da live para pedir permissão para desenhar. Quem transmite pode permitir, recusar e revogar a autorização nos avisos da chamada.' },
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
