/**
 * Arte das 7 insígnias de datas comemorativas (bloco B), cada uma num estilo artístico próprio:
 * - namorados: tatuagem old school
 * - arraia: xilogravura de cordel
 * - fim-do-beta: patch bordado de missão espacial
 * - dia-do-gamer: máquina de fliperama isométrica
 * - criancas: desenho infantil em giz de cera
 * - bruxas: teatro de sombras recortado
 * - aniversario: bolo 3D inflado brilhante
 */
import { useUid, type Art, type ArtProps } from './kit';

const r1 = (n: number) => n.toFixed(1);

/**
 * Dia dos Namorados — estilo tatuagem old school.
 * Coração vermelho chapado com sombreado pontilhado, faixa dourada atravessada
 * e duas rosinhas tradicionais com folhas verdes, tudo em contorno preto grosso.
 */
function NamoradosArt({ size }: ArtProps) {
  const uid = useUid();
  const ink = '#141016';
  const heartD =
    'M 50 86 C 46 82 14 61 14 36 C 14 20 26 12 38 12 C 44.5 12 48.2 16.5 50 21 C 51.8 16.5 55.5 12 62 12 C 74 12 86 20 86 36 C 86 61 54 82 50 86 Z';

  /** Rosinha old school com folhas verdes e espiral central. */
  const renderRose = (cx: number, cy: number, flip: number) => (
    <g transform={`translate(${cx} ${cy}) scale(${flip} 1)`}>
      {/* Duas folhas verdes saindo para baixo e para fora. */}
      <g stroke={ink} strokeWidth="3.2" strokeLinejoin="round">
        <path d="M -3 1 C -14 -4 -19 4 -15 12 C -9 13 -4 8 -3 1 Z" fill="#2aa348" />
        <path d="M 1 6 C -2 16 7 20 13 15 C 12 8 6 5 1 6 Z" fill="#2aa348" />
      </g>
      <path d="M -5 4 L -12 8.5 M 3 9 L 8.5 13" stroke={ink} strokeWidth="1.7" strokeLinecap="round" />
      {/* Silhueta externa da rosa em contorno preto grosso. */}
      <g fill={ink} stroke={ink} strokeWidth="6.2" strokeLinejoin="round">
        <circle cx="-4.6" cy="-2" r="7" />
        <circle cx="5" cy="-2.4" r="6.8" />
        <circle cx="0.2" cy="4.2" r="7" />
      </g>
      {/* Pétalas externas vermelhas bem abertas e miolo amarelo-ouro chapado. */}
      <g stroke={ink} strokeWidth="2.1" strokeLinejoin="round">
        <circle cx="-4.6" cy="-2" r="7" fill="#e62b2b" />
        <circle cx="5" cy="-2.4" r="6.8" fill="#d92323" />
        <circle cx="0.2" cy="4.2" r="7" fill="#ef342e" />
        <circle cx="0" cy="-0.6" r="5.8" fill="#f7c438" />
      </g>
      {/* Brilho tradicional nas pétalas e espiral interna da rosa. */}
      <path d="M -7.8 -4.2 Q -6 -7 -2.5 -6.5" fill="none" stroke="#ff9f8f" strokeWidth="1.7" strokeLinecap="round" />
      <path
        d="M -2.2 -1.8 C -0.6 -4.2 3 -3.6 3.1 -0.8 C 3.2 1.8 0 3 -1.8 1.5 C -3 0.5 -2.2 -1.4 -0.4 -1.4 C 0.8 -1.4 1.2 -0.3 0.3 0.4"
        fill="none"
        stroke={ink}
        strokeWidth="2"
        strokeLinecap="round"
      />
    </g>
  );

  return (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden>
      <defs>
        <clipPath id={`${uid}-hc`}>
          <path d={heartD} />
        </clipPath>
        <pattern id={`${uid}-dot`} width="4" height="4" patternUnits="userSpaceOnUse">
          <circle cx="1.2" cy="1.2" r="0.9" fill={ink} />
          <circle cx="3.2" cy="3.2" r="0.7" fill={ink} />
        </pattern>
      </defs>

      {/* Pontas traseiras dobradas da faixa (rabo de andorinha). */}
      <g stroke={ink} strokeWidth="3.6" strokeLinejoin="round">
        <path d="M 6 47 L 22 45 L 22 60 L 6 62 L 12 54.5 Z" fill="#d4911c" />
        <path d="M 94 47 L 78 45 L 78 60 L 94 62 L 88 54.5 Z" fill="#d4911c" />
      </g>
      {/* Dobras escuras ligando as pontas ao corpo da faixa. */}
      <path d="M 16 43 L 22 46 L 22 60 L 16 57 Z" fill="#8c5709" stroke={ink} strokeWidth="2.6" strokeLinejoin="round" />
      <path d="M 84 43 L 78 46 L 78 60 L 84 57 Z" fill="#8c5709" stroke={ink} strokeWidth="2.6" strokeLinejoin="round" />

      {/* Coração old school: base vermelha, sombreado pontilhado, brilho e contorno grosso. */}
      <g clipPath={`url(#${uid}-hc)`}>
        <rect x="10" y="8" width="80" height="82" fill="#e32727" />
        {/* Sombra interna direita e na base esquerda (estilo tradicional). */}
        <path d="M 50 20 C 57 14 78 14 86 35 C 86 60 56 80 50 86 C 64 70 72 52 70 36 C 69 24 58 20 50 26 Z" fill="#991218" />
        <path d="M 14 36 C 14 60 44 81 50 86 C 34 73 24 58 22 42 Z" fill="#a8151c" />
        {/* Sombreado pontilhado (whip shading / dotwork) na transição da sombra. */}
        <path d="M 52 21 C 62 15 80 18 85 36 C 85 58 58 78 50 86 C 58 70 64 51 62 36 C 61 27 56 23 52 21 Z" fill={`url(#${uid}-dot)`} opacity="0.72" />
        <path d="M 14 38 C 16 59 40 78 50 86 C 39 71 31 58 28 43 Z" fill={`url(#${uid}-dot)`} opacity="0.65" />
        {/* Pontinhos graduados saindo da sombra (efeito de agulha). */}
        <g fill={ink}>
          <circle cx="60" cy="31" r="1.2" />
          <circle cx="56" cy="35" r="0.9" />
          <circle cx="62" cy="39" r="1.1" />
          <circle cx="58" cy="64" r="1.1" />
          <circle cx="54" cy="70" r="1" />
          <circle cx="34" cy="65" r="1.1" />
          <circle cx="38" cy="71" r="0.9" />
          <circle cx="48" cy="28" r="1.1" />
          <circle cx="52" cy="29" r="0.9" />
          <circle cx="29" cy="58" r="1" />
        </g>
        {/* Brilho claro chapado no lóbulo esquerdo (skin break). */}
        <path d="M 22 36 C 22 25 29 19 37 19" fill="none" stroke="#ff8273" strokeWidth="5.2" strokeLinecap="round" />
        <path d="M 23.5 34 C 24 26 29.5 21 35.5 20.5" fill="none" stroke="#fff0cf" strokeWidth="2.4" strokeLinecap="round" />
      </g>
      <path d={heartD} fill="none" stroke={ink} strokeWidth="4.4" strokeLinejoin="round" />

      {/* Faixa principal atravessada sobre o coração. */}
      <path
        d="M 16 41 Q 50 34 84 41 L 84 57 Q 50 50 16 57 Z"
        fill="#f7cc4a"
        stroke={ink}
        strokeWidth="4"
        strokeLinejoin="round"
      />
      {/* Brilho interno e sombreado pontilhado nas pontas da faixa. */}
      <path d="M 20 45 Q 50 39 80 45" fill="none" stroke="#fff4cc" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M 18 42 L 28 40 L 28 55 L 18 56 Z" fill={`url(#${uid}-dot)`} opacity="0.45" />
      <path d="M 82 42 L 72 40 L 72 55 L 82 56 Z" fill={`url(#${uid}-dot)`} opacity="0.45" />
      {/* Enfeite tradicional no centro da faixa (coraçãozinho + losangos). */}
      <path
        d="M 50 50.5 C 48.5 49 45.2 46.6 45.2 44.2 C 45.2 42.6 46.6 41.6 48 41.8 C 49 42 49.6 42.7 50 43.5 C 50.4 42.7 51 42 52 41.8 C 53.4 41.6 54.8 42.6 54.8 44.2 C 54.8 46.6 51.5 49 50 50.5 Z"
        fill="#d92424"
        stroke={ink}
        strokeWidth="1.6"
      />
      <path d="M 35 46.5 L 38 44 L 41 46.5 L 38 49 Z M 59 46.5 L 62 44 L 65 46.5 L 62 49 Z" fill={ink} />
      <circle cx="29" cy="47.5" r="1.5" fill={ink} />
      <circle cx="71" cy="47.5" r="1.5" fill={ink} />

      {/* Duas rosinhas tradicionais flanqueando a base do coração. */}
      {renderRose(23, 73, 1)}
      {renderRose(77, 73, -1)}
    </svg>
  );
}

/**
 * Arraiá — estilo xilogravura de cordel.
 * Fogueira de São João e varal de bandeirinhas entalhados em preto sobre papel cru,
 * com marcas de goiva radiantes e textura de madeira.
 */
function ArraiaArt({ size }: ArtProps) {
  const uid = useUid();
  const ink = '#171412';
  const paper = '#f2e3c2';
  const plateD = 'M 9 7 L 91 6 L 93 93 L 7 94 Z';

  /** Cinco bandeirinhas juninas penduradas no varal curvo no topo. */
  const flags: [number, number, number, string][] = [
    [22, 19.6, 11, 'dot'],
    [36, 22.8, 5, 'stripe'],
    [50, 23.8, 0, 'diamond'],
    [64, 22.8, -5, 'stripe'],
    [78, 19.6, -11, 'dot'],
  ];

  return (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden>
      <defs>
        <linearGradient id={`${uid}-bg`} x1="0" y1="0" x2="0.8" y2="1">
          <stop offset="0" stopColor="#f7ecd2" />
          <stop offset="1" stopColor="#e5cf9f" />
        </linearGradient>
        <pattern id={`${uid}-wood`} width="30" height="11" patternUnits="userSpaceOnUse">
          <path d="M 0 2.5 Q 9 1 18 3 T 30 2.5" fill="none" stroke={ink} strokeWidth="0.9" strokeOpacity="0.15" />
          <path d="M 0 7.8 Q 12 9.2 23 7.2 T 30 7.8" fill="none" stroke={ink} strokeWidth="0.7" strokeOpacity="0.12" />
        </pattern>
        <clipPath id={`${uid}-clip`}>
          <path d={plateD} />
        </clipPath>
      </defs>

      {/* Folha de papel cru com borda escura fina para recortar também no tema claro. */}
      <path d={plateD} fill={`url(#${uid}-bg)`} stroke={ink} strokeWidth="2.4" strokeLinejoin="round" />

      <g clipPath={`url(#${uid}-clip)`}>
        {/* Textura de fibra de madeira da matriz impressa. */}
        <rect x="6" y="5" width="88" height="90" fill={`url(#${uid}-wood)`} />

        {/* Moldura rústica de folheto de cordel com entalhes de goiva. */}
        <path
          d="M 13 12 L 87 11.5 L 88 88 L 12 88.5 Z"
          fill="none"
          stroke={ink}
          strokeWidth="4"
          strokeLinejoin="miter"
        />
        {/* Marcas cruas de goiva cortando a moldura preta. */}
        <g stroke={paper} strokeWidth="1.6" strokeLinecap="round">
          <path d="M 11 16 L 15 12 M 85 10 L 89 15 M 11 84 L 15 89 M 85 89 L 89 84" />
          <path d="M 32 11.8 L 36 11.8 M 64 11.6 L 68 11.6 M 12.6 46 L 12.6 51 M 87.5 48 L 87.5 53" />
        </g>

        {/* Marcas de goiva no fundo (cunhas radiando ao redor da fogueira). */}
        <g fill={ink}>
          <path d="M 17 45 L 25 48 L 24 50.5 L 16.5 47.5 Z" />
          <path d="M 16.5 57.5 L 23.5 58 L 23.5 60.2 L 16.5 59.8 Z" />
          <path d="M 83 45 L 75 48 L 76 50.5 L 83.5 47.5 Z" />
          <path d="M 83.5 57.5 L 76.5 58 L 76.5 60.2 L 83.5 59.8 Z" />
          <path d="M 21 36 L 28 41 L 26.5 42.8 L 20 37.8 Z" />
          <path d="M 79 36 L 72 41 L 73.5 42.8 L 80 37.8 Z" />
          {/* Faíscas entalhadas subindo. */}
          <path d="M 33 38 L 35.5 33.5 L 38 38 L 35.5 42.5 Z" />
          <path d="M 62 38 L 64.5 33.5 L 67 38 L 64.5 42.5 Z" />
        </g>

        {/* Cordão e 5 bandeirinhas juninas em preto sólido com entalhes crus internos. */}
        <path d="M 13 16.5 Q 50 27 87 16.5" fill="none" stroke={ink} strokeWidth="2.8" strokeLinecap="round" />
        {flags.map(([x, y, rot, kind]) => (
          <g key={x} transform={`translate(${x} ${y}) rotate(${rot})`}>
            <path d="M -5.8 0 L 5.8 0 L 5.8 13.2 L 0 8.6 L -5.8 13.2 Z" fill={ink} />
            {kind === 'dot' && <circle cx="0" cy="4.4" r="2.1" fill={paper} />}
            {kind === 'stripe' && <path d="M -4 4.2 L 4 4.2" stroke={paper} strokeWidth="2.2" />}
            {kind === 'diamond' && <path d="M 0 1.8 L 3 4.6 L 0 7.4 L -3 4.6 Z" fill={paper} />}
          </g>
        ))}

        {/* Chama vigorosa da fogueira com cortes grossos de goiva em papel cru. */}
        <path
          d="M 50 29 C 56 38 61.5 43 61.5 51 C 64 47.5 67 44.5 68 40 C 73 49 73 61 64.5 68 L 35.5 68 C 27 61 27 49 32 40 C 33 44.5 36 47.5 38.5 51 C 38.5 43 44 38 50 29 Z"
          fill={ink}
        />
        {/* Núcleo e cortes curvos de goiva dentro da chama (alto contraste até em 24px). */}
        <path d="M 50 41 C 54.8 48.5 58.8 55 54.5 65.5 L 45.5 65.5 C 41.2 55 45.2 48.5 50 41 Z" fill={paper} />
        <path d="M 50 51 C 52.4 56 53.2 61.5 50 66.5 C 46.8 61.5 47.6 56 50 51 Z" fill={ink} />
        <path d="M 35 50 C 33.8 56.5 36 62 39.5 65.5" fill="none" stroke={paper} strokeWidth="2.5" strokeLinecap="round" />
        <path d="M 65 50 C 66.2 56.5 64 62 60.5 65.5" fill="none" stroke={paper} strokeWidth="2.5" strokeLinecap="round" />

        {/* Pilha de toras cruzadas mais robusta e nítida para 24px. */}
        <g stroke={paper} strokeWidth="2.2" strokeLinejoin="round">
          <path d="M 21 67 L 78 78 L 76 85.5 L 19 74.5 Z" fill={ink} />
          <path d="M 79 67 L 22 78 L 24 85.5 L 81 74.5 Z" fill={ink} />
          <path d="M 28 73 L 72 73 L 73 83 L 27 83 Z" fill={ink} />
        </g>
        {/* Veios de madeira e pontas cortadas das toras em goiva crua. */}
        <g stroke={paper} strokeWidth="2" strokeLinecap="round">
          <path d="M 34 78 L 66 78" />
          <circle cx="24" cy="71.5" r="2.1" fill={paper} stroke="none" />
          <circle cx="76" cy="71.5" r="2.1" fill={paper} stroke="none" />
        </g>
      </g>
    </svg>
  );
}

/**
 * Fim do Beta — estilo patch bordado de missão espacial.
 * Emblema redondo com borda grossa em ponto cheio dourado, tecido azul-marinho,
 * foguete decolando sobre o horizonte de um planeta, estrelas e textura de linha.
 */
function FimDoBetaArt({ size }: ArtProps) {
  const uid = useUid();

  /** 48 pontos radiais simulando o acabamento merrowed (ponto cheio) na borda do patch. */
  const merrowStitches = Array.from({ length: 48 }, (_, i) => {
    const a = (i / 48) * Math.PI * 2;
    const a2 = a + 0.055;
    const x1 = 50 + Math.cos(a) * 37.2;
    const y1 = 50 + Math.sin(a) * 37.2;
    const x2 = 50 + Math.cos(a2) * 44;
    const y2 = 50 + Math.sin(a2) * 44;
    return { i, d: `M ${r1(x1)} ${r1(y1)} L ${r1(x2)} ${r1(y2)}` };
  });

  return (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden>
      <defs>
        <clipPath id={`${uid}-in`}>
          <circle cx="50" cy="50" r="37.2" />
        </clipPath>
        <linearGradient id={`${uid}-sky`} x1="0.15" y1="0" x2="0.85" y2="1">
          <stop offset="0" stopColor="#1b2e5e" />
          <stop offset="1" stopColor="#0d1630" />
        </linearGradient>
        <linearGradient id={`${uid}-rim`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f8cc52" />
          <stop offset="0.55" stopColor="#e59f1e" />
          <stop offset="1" stopColor="#c97d0e" />
        </linearGradient>
        {/* Textura de fios paralelos de bordado em sarja. */}
        <pattern id={`${uid}-thread`} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(40)">
          <line x1="0" y1="1.2" x2="5" y2="1.2" stroke="#ffffff" strokeWidth="1" strokeOpacity="0.12" />
          <line x1="0" y1="3.6" x2="5" y2="3.6" stroke="#000000" strokeWidth="1" strokeOpacity="0.2" />
        </pattern>
      </defs>

      {/* Base externa escura para separar o patch de fundos claros. */}
      <circle cx="50" cy="50" r="45.2" fill="#10182b" />

      {/* Borda grossa de ponto cheio (merrowed edge) dourada. */}
      <circle cx="50" cy="50" r="40.6" fill="none" stroke={`url(#${uid}-rim)`} strokeWidth="7.2" />
      {merrowStitches.map(({ i, d }) => (
        <path
          key={i}
          d={d}
          stroke={i % 2 === 0 ? '#ffe794' : '#8f5506'}
          strokeWidth="1.5"
          strokeOpacity={i % 2 === 0 ? 0.65 : 0.55}
          strokeLinecap="round"
        />
      ))}

      {/* Interior do tecido bordado. */}
      <g clipPath={`url(#${uid}-in)`}>
        <circle cx="50" cy="50" r="37.5" fill={`url(#${uid}-sky)`} />

        {/* Horizonte curvo do planeta e arco de atmosfera na base. */}
        <circle cx="38" cy="105" r="37" fill="#2164c7" stroke="#6ee0ff" strokeWidth="3.2" />
        <path d="M 16 79 Q 38 71 58 78" fill="none" stroke="#164694" strokeWidth="3" strokeLinecap="round" />

        {/* Estrelas bordadas no espaço. */}
        <path d="M 27 24 L 29 29 L 34 31 L 29 33 L 27 38 L 25 33 L 20 31 L 25 29 Z" fill="#ffe26a" />
        <path d="M 74 26 L 75.3 29.2 L 78.5 30.5 L 75.3 31.8 L 74 35 L 72.7 31.8 L 69.5 30.5 L 72.7 29.2 Z" fill="#fff3bd" />
        <circle cx="21" cy="48" r="1.8" fill="#ffe26a" />
        <circle cx="77" cy="54" r="1.7" fill="#a8d8ff" />
        <circle cx="43" cy="21" r="1.4" fill="#ffffff" />

        {/* Nuvens de fumaça bordadas na base-esquerda. */}
        <g stroke="#10182b" strokeWidth="2.4" strokeLinejoin="round">
          <circle cx="26" cy="72" r="8.5" fill="#e6e2d5" />
          <circle cx="36" cy="76" r="7.5" fill="#f2efe4" />
          <circle cx="45" cy="74" r="6" fill="#d8d4c7" />
        </g>

        {/* Foguete inclinado decolando (diagonal para cima-direita). */}
        <g transform="translate(54 45) rotate(33)">
          {/* Pluma de fogo laranja e amarela saindo do bocal. */}
          <path
            d="M -7.5 18 C -10 27 -5 36 0 40 C 5 36 10 27 7.5 18 Z"
            fill="#f26b1d"
            stroke="#10182b"
            strokeWidth="2.6"
            strokeLinejoin="round"
          />
          <path d="M -4 19 C -5 25 -2.5 31 0 34 C 2.5 31 5 25 4 19 Z" fill="#ffe04d" />

          {/* Aletas laterais vermelhas bem marcadas. */}
          <path d="M -10 5 L -19 19 L -8 18 Z" fill="#e0392b" stroke="#10182b" strokeWidth="2.8" strokeLinejoin="round" />
          <path d="M 10 5 L 19 19 L 8 18 Z" fill="#cc2c1e" stroke="#10182b" strokeWidth="2.8" strokeLinejoin="round" />

          {/* Bocal inferior. */}
          <path d="M -6.5 16 L 6.5 16 L 8.5 21 L -8.5 21 Z" fill="#4e5c78" stroke="#10182b" strokeWidth="2.4" strokeLinejoin="round" />

          {/* Corpo do foguete em creme-branco bordado. */}
          <path
            d="M 0 -27 C 9 -18 11.5 -5 10 16 L -10 16 C -11.5 -5 -9 -18 0 -27 Z"
            fill="#f5f0e1"
            stroke="#10182b"
            strokeWidth="3"
            strokeLinejoin="round"
          />
          {/* Sombra do lado direito do corpo. */}
          <path d="M 2 -24 C 9 -15 10 -4 8.5 14.5 L 1.5 14.5 C 3 -3 3.5 -14 2 -24 Z" fill="#cdd4e0" />
          {/* Ogiva vermelha. */}
          <path
            d="M 0 -27 C 5.5 -21.5 8.5 -15 9.5 -9.5 L -9.5 -9.5 C -8.5 -15 -5.5 -21.5 0 -27 Z"
            fill="#e0392b"
            stroke="#10182b"
            strokeWidth="2.6"
            strokeLinejoin="round"
          />
          {/* Faixa vermelha na base do corpo. */}
          <path d="M -9.8 11 L 9.8 11" stroke="#e0392b" strokeWidth="3.2" />
          {/* Pontos horizontais de linha cetim sobre o corpo bordado. */}
          <g stroke="#adb7c9" strokeWidth="1.1" strokeOpacity="0.65">
            <line x1="-8" y1="-6.5" x2="8" y2="-6.5" />
            <line x1="-8.5" y1="6.5" x2="8.5" y2="6.5" />
            <line x1="-5.5" y1="-15" x2="5.5" y2="-15" stroke="#ff9585" strokeOpacity="0.55" />
          </g>
          {/* Vigia redonda azul-ciano com aro dourado. */}
          <circle cx="0" cy="-0.5" r="5.4" fill="#45dcff" stroke="#f5c143" strokeWidth="2.6" />
          <circle cx="0" cy="-0.5" r="6.7" fill="none" stroke="#10182b" strokeWidth="1.4" />
          <path d="M -2.4 -2.2 A 3 3 0 0 1 1.6 -2.6" fill="none" stroke="#ffffff" strokeWidth="1.6" strokeLinecap="round" />
        </g>

        {/* Textura de linha bordada sobre todo o interior e costura pespontada. */}
        <circle cx="50" cy="50" r="37.5" fill={`url(#${uid}-thread)`} />
        <circle cx="50" cy="50" r="35" fill="none" stroke="#f7d374" strokeWidth="1.2" strokeDasharray="3 2.4" strokeOpacity="0.85" />
      </g>

      {/* Filete escuro separando a borda dourada do tecido interno. */}
      <circle cx="50" cy="50" r="37.2" fill="none" stroke="#10182b" strokeWidth="2" />
    </svg>
  );
}

/** Projeção isométrica (x = frente-direita, y = profundidade para trás-esquerda, z = altura). */
function isoPt(x: number, y: number, z: number): string {
  const ox = 39;
  const oy = 91;
  const px = ox + (x - y) * 0.866;
  const py = oy - (x + y) * 0.5 - z;
  return `${r1(px)},${r1(py)}`;
}

const isoPoly = (pts: [number, number, number][]) => pts.map(([x, y, z]) => isoPt(x, y, z)).join(' ');

/**
 * Dia do Gamer — estilo isométrico.
 * Máquina de fliperama em perspectiva isométrica de três faces (topo claro, frente média
 * e lateral escura), com tela CRT ampla brilhando em ciano, marquise neon e controle.
 */
function DiaDoGamerArt({ size }: ArtProps) {
  const uid = useUid();
  const ink = '#140c30';

  // Gabinete mais largo e compacto para destacar bem a tela e o joystick em 24px.
  const W = 42;
  const D = 21;

  const joyBase = isoPt(13.5, -4, 30.2).split(',').map(Number);
  const joyTopY = joyBase[1] - 8.2;
  const btn1 = isoPt(25.5, -4.4, 30).split(',').map(Number);
  const btn2 = isoPt(31.5, -2.6, 30.6).split(',').map(Number);
  const btn3 = isoPt(33.5, -5.8, 29.8).split(',').map(Number);

  return (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden>
      <defs>
        <linearGradient id={`${uid}-scr`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#a6ffff" />
          <stop offset="0.52" stopColor="#2ee8ff" />
          <stop offset="1" stopColor="#00a4d4" />
        </linearGradient>
        <linearGradient id={`${uid}-marq`} x1="0" y1="0" x2="1" y2="0.6">
          <stop offset="0" stopColor="#ff4fa3" />
          <stop offset="0.55" stopColor="#ff8a3d" />
          <stop offset="1" stopColor="#ffe047" />
        </linearGradient>
      </defs>

      {/* Sombra projetada isométrica no chão. */}
      <polygon
        points={isoPoly([
          [-3, -3, 0],
          [W + 3, -3, 0],
          [W + 3, D + 3, 0],
          [-3, D + 3, 0],
        ])}
        fill="#0d0821"
        fillOpacity="0.3"
      />

      {/* FACE LATERAL ESQUERDA (tom mais escuro): perfil recortado clássico do fliperama. */}
      <polygon
        points={isoPoly([
          [0, 0, 0],
          [0, D, 0],
          [0, D, 51],
          [0, 2, 51],
          [0, -2, 44.5],
          [0, 4.5, 43],
          [0, 2.5, 31],
          [0, -8.5, 29],
          [0, -8.5, 23.5],
          [0, 0, 20.5],
        ])}
        fill="#332180"
        stroke={ink}
        strokeWidth="3"
        strokeLinejoin="round"
      />
      {/* Faixa neon diagonal na lateral escura. */}
      <polygon
        points={isoPoly([
          [0, 3.5, 29],
          [0, 17, 43],
          [0, 17, 37],
          [0, 3.5, 23],
        ])}
        fill="#ff4fa3"
      />
      <polygon
        points={isoPoly([
          [0, 3.5, 23],
          [0, 17, 37],
          [0, 17, 33],
          [0, 3.5, 19],
        ])}
        fill="#33eeff"
      />

      {/* FACE DE TOPO (tom mais claro): teto do gabinete. */}
      <polygon
        points={isoPoly([
          [0, 2, 51],
          [W, 2, 51],
          [W, D, 51],
          [0, D, 51],
        ])}
        fill="#947aff"
        stroke={ink}
        strokeWidth="3"
        strokeLinejoin="round"
      />

      {/* FACE FRONTAL (tom médio): base inferior + moedeiro. */}
      <polygon
        points={isoPoly([
          [0, 0, 0],
          [W, 0, 0],
          [W, 0, 20.5],
          [0, 0, 20.5],
        ])}
        fill="#553dc4"
        stroke={ink}
        strokeWidth="3"
        strokeLinejoin="round"
      />
      {/* Portinha de fichas com dois slots acesos na base frontal. */}
      <polygon
        points={isoPoly([
          [13, 0, 4.5],
          [29, 0, 4.5],
          [29, 0, 16],
          [13, 0, 16],
        ])}
        fill="#31207a"
        stroke={ink}
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <polygon points={isoPoly([[16.5, 0, 10], [20, 0, 10], [20, 0, 13.5], [16.5, 0, 13.5]])} fill="#ff7440" />
      <polygon points={isoPoly([[22, 0, 10], [25.5, 0, 10], [25.5, 0, 13.5], [22, 0, 13.5]])} fill="#ff7440" />

      {/* Face inferior inclinada sob o painel de controle. */}
      <polygon
        points={isoPoly([
          [0, 0, 20.5],
          [W, 0, 20.5],
          [W, -8.5, 23.5],
          [0, -8.5, 23.5],
        ])}
        fill="#3e2a99"
        stroke={ink}
        strokeWidth="2.6"
        strokeLinejoin="round"
      />

      {/* Borda frontal do painel de controle. */}
      <polygon
        points={isoPoly([
          [0, -8.5, 23.5],
          [W, -8.5, 23.5],
          [W, -8.5, 29],
          [0, -8.5, 29],
        ])}
        fill="#664cd9"
        stroke={ink}
        strokeWidth="2.8"
        strokeLinejoin="round"
      />

      {/* Nicho da tela CRT (moldura escura + tela ampla brilhando). */}
      <polygon
        points={isoPoly([
          [0, 2.5, 31],
          [W, 2.5, 31],
          [W, 4.5, 43.8],
          [0, 4.5, 43.8],
        ])}
        fill="#1e144d"
        stroke={ink}
        strokeWidth="2.8"
        strokeLinejoin="round"
      />
      {/* Tela brilhando em ciano vivo. */}
      <polygon
        points={isoPoly([
          [3, 2.7, 32],
          [W - 3, 2.7, 32],
          [W - 3, 4.3, 42.8],
          [3, 4.3, 42.8],
        ])}
        fill={`url(#${uid}-scr)`}
        stroke="#ccffff"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      {/* Gráfico retro original na tela (montanhas synthwave + nave triangular + reflexo). */}
      <polygon
        points={isoPoly([
          [5, 2.8, 32.6],
          [16, 3.6, 37.8],
          [26, 2.8, 32.6],
        ])}
        fill="#29308c"
        fillOpacity="0.62"
      />
      <polygon
        points={isoPoly([
          [20, 2.8, 32.6],
          [30, 3.8, 39],
          [37, 2.8, 32.6],
        ])}
        fill="#5332ad"
        fillOpacity="0.62"
      />
      <polygon
        points={isoPoly([
          [12, 4, 39.6],
          [19, 4, 40.8],
          [14.5, 3.7, 38],
        ])}
        fill="#fff380"
      />
      {/* Reflexo diagonal branco no vidro da tela. */}
      <polygon
        points={isoPoly([
          [7, 3, 33.8],
          [12, 3, 33.8],
          [21, 4.1, 42],
          [16, 4.1, 42],
        ])}
        fill="#ffffff"
        fillOpacity="0.42"
      />

      {/* Marquise (header luminoso no topo da frente). */}
      <polygon
        points={isoPoly([
          [0, -2, 44.5],
          [W, -2, 44.5],
          [W, 2, 51],
          [0, 2, 51],
        ])}
        fill={`url(#${uid}-marq)`}
        stroke={ink}
        strokeWidth="3"
        strokeLinejoin="round"
      />
      {/* Faixa brilhante interna na marquise. */}
      <polygon
        points={isoPoly([
          [4.5, -0.8, 46.6],
          [W - 4.5, -0.8, 46.6],
          [W - 4.5, 0.8, 49.2],
          [4.5, 0.8, 49.2],
        ])}
        fill="#fff6b8"
        fillOpacity="0.72"
      />

      {/* Mesa do painel de controle (face de topo secundária). */}
      <polygon
        points={isoPoly([
          [0, -8.5, 29],
          [W, -8.5, 29],
          [W, 2.5, 31],
          [0, 2.5, 31],
        ])}
        fill="#7f63f2"
        stroke={ink}
        strokeWidth="2.8"
        strokeLinejoin="round"
      />
      {/* Reflexo suave da luz ciano da tela sobre a mesa do controle. */}
      <polygon
        points={isoPoly([
          [4, -2.5, 30.1],
          [W - 4, -2.5, 30.1],
          [W - 4, 2, 30.9],
          [4, 2, 30.9],
        ])}
        fill="#66f7ff"
        fillOpacity="0.38"
      />

      {/* Controles: 3 botões coloridos + joystick com bolinha vermelha destacada. */}
      <ellipse cx={btn1[0]} cy={btn1[1]} rx="3" ry="1.8" fill="#ffe047" stroke={ink} strokeWidth="1.6" />
      <ellipse cx={btn2[0]} cy={btn2[1]} rx="3" ry="1.8" fill="#3df5a7" stroke={ink} strokeWidth="1.6" />
      <ellipse cx={btn3[0]} cy={btn3[1]} rx="3" ry="1.8" fill="#ff5ca8" stroke={ink} strokeWidth="1.6" />

      <ellipse cx={joyBase[0]} cy={joyBase[1]} rx="3.8" ry="2.2" fill={ink} />
      <line x1={joyBase[0]} y1={joyBase[1]} x2={joyBase[0]} y2={joyTopY} stroke="#e3ebfa" strokeWidth="3" strokeLinecap="round" />
      <circle cx={joyBase[0]} cy={joyTopY} r="4.6" fill="#ff334b" stroke={ink} strokeWidth="2" />
      <circle cx={joyBase[0] - 1.4} cy={joyTopY - 1.5} r="1.4" fill="#ffd6db" />

      {/* Aresta clara de destaque isométrico na quina superior. */}
      <polyline
        points={isoPoly([[0, 2, 51], [W, 2, 51]])}
        fill="none"
        stroke="#d4c7ff"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * Dia das Crianças — estilo giz de cera / desenho infantil.
 * Solzinho sorrindo e pipa colorida de quatro quadrantes com rabiola de lacinhos,
 * traço tremido, rabiscos irregulares e filtro leve de textura de giz.
 */
function CriancasArt({ size }: ArtProps) {
  const uid = useUid();
  const ink = '#241f3b';

  /** Raios irregulares do sol desenhados à mão livre com giz quente: [x1, y1, x2, y2, cor]. */
  const rays: [number, number, number, number, string][] = [
    [27, 13, 26, 7, '#ff941a'],
    [37, 16, 42, 11, '#ffc926'],
    [41, 27, 46, 26, '#ff941a'],
    [37, 37, 41, 41, '#ffc926'],
    [27, 41, 28, 47, '#ff941a'],
    [16, 37, 11, 42, '#ffc926'],
    [13, 27, 7, 28, '#ff941a'],
    [16, 17, 11, 12, '#ffc926'],
  ];

  return (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden>
      <defs>
        <filter id={`${uid}-cx`} x="-8%" y="-8%" width="116%" height="116%">
          <feTurbulence type="fractalNoise" baseFrequency="0.18" numOctaves="2" seed="7" result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale="1.7" xChannelSelector="R" yChannelSelector="G" />
        </filter>
      </defs>

      <g filter={`url(#${uid}-cx)`}>
        {/* Solzinho sorrindo no canto superior esquerdo (raios vibrantes de giz). */}
        {rays.map(([x1, y1, x2, y2, col], idx) => (
          <line key={idx} x1={x1} y1={y1} x2={x2} y2={y2} stroke={col} strokeWidth="4.4" strokeLinecap="round" />
        ))}
        {/* Disco do sol com preenchimento de giz amarelo + rabisco irregular. */}
        <path
          d="M 27 14 C 35 13.5 41.5 20 40.5 27.5 C 40 35.5 34.5 40.5 26.5 40 C 18.5 39.8 13.5 34 14 26.5 C 14.5 19.5 20 14.5 27 14 Z"
          fill="#ffd63b"
          stroke="#d46812"
          strokeWidth="3.2"
          strokeLinejoin="round"
        />
        <path
          d="M 18 22 L 32 18 L 17 28 L 36 24 L 20 34 L 35 32"
          fill="none"
          stroke="#ffef99"
          strokeWidth="2.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeOpacity="0.7"
        />
        {/* Rostinho feliz do sol. */}
        <circle cx="22.5" cy="24.5" r="2.2" fill={ink} />
        <circle cx="31.5" cy="24.5" r="2.2" fill={ink} />
        <circle cx="19.3" cy="28.5" r="2.4" fill="#ff6b86" fillOpacity="0.8" />
        <circle cx="34.7" cy="28.5" r="2.4" fill="#ff6b86" fillOpacity="0.8" />
        <path d="M 22.3 29.5 Q 27 34.8 31.8 29.5" fill="none" stroke={ink} strokeWidth="2.5" strokeLinecap="round" />

        {/* Rabiola ondulada em giz azul-violeta vivo (lê bem em fundo escuro e claro). */}
        <path
          d="M 55 68 C 52 80 42 86 33 78 C 25 71 17 76 12 87"
          fill="none"
          stroke="#6b52e8"
          strokeWidth="3.6"
          strokeLinecap="round"
        />

        {/* Três lacinhos coloridos gordinhos e bem espaçados ao longo da rabiola. */}
        <g stroke={ink} strokeWidth="2.4" strokeLinejoin="round">
          <path d="M 45 80.5 L 39 73 L 38 84 Z M 45 80.5 L 52 76 L 51 86 Z" fill="#ff5ca1" />
          <path d="M 29 75.5 L 24 68 L 22 78 Z M 29 75.5 L 36 71 L 34 81 Z" fill="#2bd9c7" />
          <path d="M 15 84.5 L 8 80 L 9 90 Z M 15 84.5 L 22 81 L 21 91 Z" fill="#ff9624" />
        </g>

        {/* Pipa colorida em quatro quadrantes de giz de cera. */}
        <polygon points="71,11 64,39 42,35" fill="#f24452" />
        <polygon points="71,11 91,42 64,39" fill="#2e9bff" />
        <polygon points="42,35 64,39 55,69" fill="#ffe042" />
        <polygon points="64,39 91,42 55,69" fill="#42c95a" />

        {/* Rabiscos em zigue-zague irregular simulando pintura de giz de cera à mão. */}
        <g fill="none" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" strokeOpacity="0.7">
          <path d="M 51 32 L 66 20 L 47 34 L 64 29" stroke="#ff9aa2" />
          <path d="M 69 20 L 79 27 L 67 30 L 86 37" stroke="#8ad1ff" />
          <path d="M 47 41 L 60 44 L 49 51 L 59 54 L 54 61" stroke="#fff4a8" />
          <path d="M 66 44 L 83 45 L 63 53 L 75 53 L 61 61" stroke="#9bf5a8" />
        </g>

        {/* Contorno tremido e varetas em cruz da pipa. */}
        <path
          d="M 71 11 L 91 42 L 55 69 L 42 35 Z"
          fill="none"
          stroke={ink}
          strokeWidth="4"
          strokeLinejoin="round"
        />
        <path d="M 71 11 L 55 69 M 42 35 L 91 42" fill="none" stroke={ink} strokeWidth="3.4" strokeLinecap="round" />
        <circle cx="64" cy="39" r="3" fill="#fff3d1" stroke={ink} strokeWidth="2.4" />
      </g>
    </svg>
  );
}

/**
 * Dia das Bruxas — estilo silhueta / teatro de sombras.
 * Lua cheia laranja enorme emoldurada por recorte preto com casinha torta de janelas
 * acesas, abóbora sorridente e bando de morcegos em silhueta recortada.
 */
function BruxasArt({ size }: ArtProps) {
  const uid = useUid();
  const black = '#110c16';
  const glow = '#ffe159';

  /** Morcego em silhueta recortada com asas abertas. */
  const batD =
    'M 0 -2 L -2.2 -5.5 L -3.5 -1.5 C -7 -4.5 -11.5 -5.2 -15 -2.5 C -12.2 -0.5 -10.8 1.5 -10 3.6 C -8.2 1.8 -6.2 1.8 -4.8 3.8 C -3.2 2 -1.6 1.8 0 3.2 C 1.6 1.8 3.2 2 4.8 3.8 C 6.2 1.8 8.2 1.8 10 3.6 C 10.8 1.5 12.2 -0.5 15 -2.5 C 11.5 -5.2 7 -4.5 3.5 -1.5 L 2.2 -5.5 Z';

  return (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden>
      <defs>
        <radialGradient id={`${uid}-moon`} cx="54%" cy="44%" r="54%">
          <stop offset="0" stopColor="#ffe066" />
          <stop offset="0.48" stopColor="#ff9824" />
          <stop offset="0.82" stopColor="#e85812" />
          <stop offset="1" stopColor="#bf350b" />
        </radialGradient>
        <clipPath id={`${uid}-mc`}>
          <circle cx="50" cy="50" r="42.5" />
        </clipPath>
      </defs>

      {/* Filete externo suave para manter o círculo completo visível também no tema escuro. */}
      <circle cx="50" cy="50" r="44.8" fill="none" stroke="#473354" strokeWidth="1.4" />

      {/* Lua cheia laranja gigante. */}
      <circle cx="50" cy="50" r="42.5" fill={`url(#${uid}-moon)`} />

      <g clipPath={`url(#${uid}-mc)`}>
        {/* Crateras sutis na superfície da lua cheia. */}
        <g fill="#c23f0d" fillOpacity="0.22">
          <circle cx="33" cy="24" r="7" />
          <circle cx="72" cy="22" r="5" />
          <circle cx="57" cy="46" r="8.5" />
        </g>

        {/* Colina recortada na base do teatro de sombras. */}
        <path d="M 4 75 Q 28 67 52 74 T 96 72 L 96 96 L 4 96 Z" fill={black} />

        {/* Casinha torta assombrada em silhueta preta à esquerda. */}
        <path
          d="M 19 77 L 15 48 L 10 50 L 30 25 L 40 36 L 43 26 L 50 27.5 L 46 40 L 54 47.5 L 47 48.5 L 49 77 Z"
          fill={black}
        />
        {/* Janelinhas e sótão vazados deixando brilhar a luz amarela. */}
        <polygon points="28,33 34,33.8 33.4,41 27.4,40.4" fill={glow} />
        <polygon points="22.5,52.5 31,52 31.5,61 23,61.5" fill={glow} />
        <polygon points="36,51.5 43.5,52.2 44,60.5 36.5,60" fill={glow} />
        {/* Cruzetas sutis na janela esquerda. */}
        <path d="M 27 52.3 L 27.2 61.2 M 22.8 56.8 L 31.2 56.5" stroke={black} strokeWidth="1.2" />

        {/* Abóbora grande em silhueta recortada à direita. */}
        <g transform="translate(69 68)">
          {/* Cabo curvo da abóbora. */}
          <path d="M -2 -10 C -2 -16 3 -19 6 -16 C 3 -15 2 -13 2 -10 Z" fill={black} />
          {/* Gomos da abóbora. */}
          <ellipse cx="-7.5" cy="1" rx="7.2" ry="10.2" fill={black} />
          <ellipse cx="7.5" cy="1" rx="7.2" ry="10.2" fill={black} />
          <ellipse cx="0" cy="1" rx="9" ry="11.2" fill={black} />
          {/* Rosto vazado de Jack-o'-lantern brilhando. */}
          <polygon points="-8,-1 -2.5,-4.5 -2,0.5" fill={glow} />
          <polygon points="8,-1 2.5,-4.5 2,0.5" fill={glow} />
          <path d="M -8.5 3.2 Q 0 9.8 8.5 3.2 L 5.5 4.8 L 3.8 2.8 L 1.6 5.4 L -1.6 5.4 L -3.8 2.8 L -5.5 4.8 Z" fill={glow} />
        </g>

        {/* Bando de morcegos recortados voando na frente da lua. */}
        <path d={batD} fill={black} transform="translate(67 30) rotate(-12) scale(1.08)" />
        <path d={batD} fill={black} transform="translate(47 19) rotate(14) scale(0.62)" />
        <path d={batD} fill={black} transform="translate(80 45) rotate(-18) scale(0.55)" />
      </g>

      {/* Moldura circular preta de teatro de sombras. */}
      <circle cx="50" cy="50" r="42.5" fill="none" stroke={black} strokeWidth="3.8" />
    </svg>
  );
}

/**
 * X Anos de Concord — estilo 3D inflado brilhante.
 * Bolo de dois andares gorduchos com cobertura de gotas inchadas, velinhas e chamas
 * em cores doces, modelados como balões com gradientes radiais e reflexos especulares.
 */
function AniversarioArt({ size }: ArtProps) {
  const uid = useUid();

  /** Três velinhas infladas: [x, cor clara, cor média, cor escura]. */
  const candles: [number, string, string, string][] = [
    [35, '#fff4a3', '#ffd23d', '#c7830c'],
    [50, '#b5f0ff', '#4ec4ff', '#1b73c9'],
    [65, '#ffb5c5', '#ff638a', '#ba2252'],
  ];

  return (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden>
      <defs>
        {/* Sombra suave de contato para destacar o 3D inflado em fundos claros e escuros. */}
        <filter id={`${uid}-sh`} x="-10%" y="-10%" width="120%" height="124%">
          <feDropShadow dx="0" dy="2" stdDeviation="1.8" floodColor="#231042" floodOpacity="0.46" />
        </filter>

        {/* Andar inferior inflado: rosa-chiclete doce. */}
        <radialGradient id={`${uid}-b1`} cx="34%" cy="26%" r="74%">
          <stop offset="0" stopColor="#ffc7e5" />
          <stop offset="0.44" stopColor="#f257a4" />
          <stop offset="0.82" stopColor="#b8236e" />
          <stop offset="1" stopColor="#f279b8" />
        </radialGradient>

        {/* Andar superior inflado: lavanda-Concord doce. */}
        <radialGradient id={`${uid}-b2`} cx="34%" cy="28%" r="74%">
          <stop offset="0" stopColor="#d8ccff" />
          <stop offset="0.46" stopColor="#8566f2" />
          <stop offset="0.84" stopColor="#4c2cb8" />
          <stop offset="1" stopColor="#a691ff" />
        </radialGradient>

        {/* Cobertura glacê inflada: turquesa-menta doce. */}
        <radialGradient id={`${uid}-ic`} cx="36%" cy="24%" r="75%">
          <stop offset="0" stopColor="#d1fff7" />
          <stop offset="0.46" stopColor="#3ce3c2" />
          <stop offset="0.86" stopColor="#12947d" />
          <stop offset="1" stopColor="#75f7dd" />
        </radialGradient>

        {/* Chama 3D inflada. */}
        <radialGradient id={`${uid}-fl`} cx="40%" cy="35%" r="65%">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.4" stopColor="#ffe45e" />
          <stop offset="0.85" stopColor="#ff881a" />
          <stop offset="1" stopColor="#e8530e" />
        </radialGradient>

        {candles.map(([x, c1, c2, c3], idx) => (
          <linearGradient key={x} id={`${uid}-c${idx}`} x1="0" y1="0" x2="1" y2="0.2">
            <stop offset="0" stopColor={c1} />
            <stop offset="0.48" stopColor={c2} />
            <stop offset="0.88" stopColor={c3} />
            <stop offset="1" stopColor={c2} />
          </linearGradient>
        ))}
      </defs>

      <g filter={`url(#${uid}-sh)`}>
        {/* Andar inferior do bolo (almofada/balão rosa-chiclete gorducho). */}
        <rect
          x="13"
          y="61"
          width="74"
          height="29"
          rx="14"
          fill={`url(#${uid}-b1)`}
          stroke="#5e1640"
          strokeWidth="1.8"
        />
        {/* Sombra macia projetada pelo andar superior sobre o andar inferior. */}
        <ellipse cx="50" cy="64.5" rx="28" ry="5" fill="#781349" fillOpacity="0.46" />
        {/* Reflexos especulares de balão no andar inferior. */}
        <path d="M 20 69.5 Q 23 65.5 33 65.5" fill="none" stroke="#ffffff" strokeWidth="3.2" strokeLinecap="round" strokeOpacity="0.78" />
        <ellipse cx="21" cy="76" rx="2.3" ry="4.2" fill="#ffffff" fillOpacity="0.46" transform="rotate(-10 21 76)" />
        <path d="M 79 72 Q 82 76 79 81" fill="none" stroke="#ffd6ec" strokeWidth="2.2" strokeLinecap="round" strokeOpacity="0.55" />

        {/* Confeitos esféricos 3D brilhantes com micro-sombra no andar inferior. */}
        <g>
          <circle cx="31.5" cy="80.2" r="3.4" fill="#7a144b" fillOpacity="0.4" />
          <circle cx="31" cy="79" r="3.5" fill="#ffe45e" />
          <circle cx="29.9" cy="77.8" r="1.2" fill="#ffffff" />

          <circle cx="50.5" cy="81.7" r="3.6" fill="#7a144b" fillOpacity="0.4" />
          <circle cx="50" cy="80.5" r="3.7" fill="#5ce8ff" />
          <circle cx="48.8" cy="79.2" r="1.3" fill="#ffffff" />

          <circle cx="69.5" cy="80.2" r="3.4" fill="#7a144b" fillOpacity="0.4" />
          <circle cx="69" cy="79" r="3.5" fill="#a8ff78" />
          <circle cx="67.9" cy="77.8" r="1.2" fill="#ffffff" />
        </g>

        {/* Andar superior do bolo (almofada/balão lavanda doce bem visível). */}
        <rect
          x="21"
          y="36"
          width="58"
          height="30"
          rx="13.5"
          fill={`url(#${uid}-b2)`}
          stroke="#2f1873"
          strokeWidth="1.8"
        />
        {/* Reflexos de balão no andar lavanda. */}
        <ellipse cx="28.5" cy="55.5" rx="2.5" ry="4.8" fill="#ffffff" fillOpacity="0.52" transform="rotate(-8 28.5 55.5)" />
        <path d="M 72 52 Q 74.5 56 71.5 60" fill="none" stroke="#d8ccff" strokeWidth="2" strokeLinecap="round" strokeOpacity="0.55" />

        {/* Cobertura glacê inflada em menta doce com gotas gordinhas escorrendo. */}
        <path
          d="M 20 42 C 20 33 30 31 50 31 C 70 31 80 33 80 42 C 80 47 75 50 70.5 47 C 68.5 53 61.5 53.5 58.5 48 C 55.5 54.5 44.5 54.5 41.5 48 C 38.5 53 31.5 53 29.5 47 C 25 50 20 47 20 42 Z"
          fill={`url(#${uid}-ic)`}
          stroke="#0d6959"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
        {/* Reflexos brilhantes de plástico/balão na cobertura e nas gotas. */}
        <path d="M 28 36 Q 40 33 54 34" fill="none" stroke="#ffffff" strokeWidth="3.2" strokeLinecap="round" strokeOpacity="0.88" />
        <circle cx="34.5" cy="46.5" r="2.1" fill="#ffffff" fillOpacity="0.78" />
        <circle cx="49" cy="49" r="2.3" fill="#ffffff" fillOpacity="0.82" />
        <circle cx="63.5" cy="46.5" r="2" fill="#ffffff" fillOpacity="0.76" />

        {/* Três velinhas cilíndricas infladas + chamas 3D brilhantes. */}
        {candles.map(([x, , , c3], idx) => (
          <g key={x}>
            {/* Chama em gota inflada. */}
            <path
              d={`M ${x} 7 C ${x + 5.2} 12.5 ${x + 5.5} 18 ${x} 20 C ${x - 5.5} 18 ${x - 5.2} 12.5 ${x} 7 Z`}
              fill={`url(#${uid}-fl)`}
              stroke="#b84208"
              strokeWidth="1.1"
            />
            <ellipse cx={x - 1.4} cy="14.2" rx="1.2" ry="2.2" fill="#ffffff" fillOpacity="0.88" transform={`rotate(-12 ${x - 1.4} 14.2)`} />

            {/* Corpo da vela inflada. */}
            <rect
              x={x - 4.4}
              y="20"
              width="8.8"
              height="16"
              rx="4.4"
              fill={`url(#${uid}-c${idx})`}
              stroke={c3}
              strokeWidth="1.3"
            />
            {/* Brilho especular vertical da vela. */}
            <line x1={x - 1.7} y1="23" x2={x - 1.7} y2="32.5" stroke="#ffffff" strokeWidth="1.8" strokeLinecap="round" strokeOpacity="0.82" />
          </g>
        ))}
      </g>
    </svg>
  );
}

export const EVENT_ART_B: Record<string, Art> = {
  namorados: NamoradosArt,
  arraia: ArraiaArt,
  'fim-do-beta': FimDoBetaArt,
  'dia-do-gamer': DiaDoGamerArt,
  criancas: CriancasArt,
  bruxas: BruxasArt,
  aniversario: AniversarioArt,
};
