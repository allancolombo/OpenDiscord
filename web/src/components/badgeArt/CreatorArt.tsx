/**
 * Desenvolvedor do Concord: o balão do app aberto num editor de desenho, com a caixa de seleção, a
 * engrenagem e a faixa de obra. De tempos em tempos ele entorta, as cores se separam e tudo volta
 * para o lugar, como o perfil de quem tem a insígnia (DevProfile.tsx). Animação em styles.css (.cdv-*).
 */
import { useUid, type Art } from './kit';

const INK = '#100b1c';
const BALLOON = 'M30 18H70Q84 18 84 32V58Q84 72 70 72H47L31 86V72H30Q16 72 16 58V32Q16 18 30 18Z';
/** "</>" desenhado em traços. */
const CODE = 'M37 34.5L26.5 45L37 55.5M54.5 32L45.5 58M63 34.5L73.5 45L63 55.5';
const HANDLES: [number, number][] = [
  [8, 8],
  [92, 8],
  [8, 92],
  [92, 92],
];
const TEETH = Array.from({ length: 8 }, (_, i) => i * 45);

export const CreatorArt: Art = ({ size }) => {
  const id = useUid();
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden>
      <defs>
        <linearGradient id={`${id}-b`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ff74b4" />
          <stop offset="0.55" stopColor="#d13fd0" />
          <stop offset="1" stopColor="#6d35f2" />
        </linearGradient>
        <linearGradient id={`${id}-s`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2a1c52" />
          <stop offset="1" stopColor="#120b26" />
        </linearGradient>
        <clipPath id={`${id}-t`}>
          <rect x="34" y="73" width="60" height="12" rx="1.5" />
        </clipPath>
      </defs>

      {/* A caixa de seleção fica reta: é por ela que o balão se alinha de novo. */}
      <rect x="8" y="8" width="84" height="84" fill="none" stroke="#4fd8ff" strokeWidth="2" strokeDasharray="5 3.5" className="cdv-box" />

      <g className="cdv-tilt">
        <path d={BALLOON} fill="none" stroke="#22e0ff" strokeWidth="4" strokeLinejoin="round" className="cdv-cyan" />
        <path d={BALLOON} fill="none" stroke="#ff2f7e" strokeWidth="4" strokeLinejoin="round" className="cdv-pink" />
        <path d={BALLOON} fill={`url(#${id}-b)`} stroke={INK} strokeWidth="3.6" strokeLinejoin="round" />
        <path d="M27 22.6H66" stroke="#ffffff" strokeOpacity="0.6" strokeWidth="2.2" strokeLinecap="round" />
        <rect x="21.5" y="26" width="57" height="38.5" rx="9" fill={`url(#${id}-s)`} stroke={INK} strokeWidth="2" />
        <g fill="none" strokeWidth="6.2" strokeLinecap="round" strokeLinejoin="round">
          <path d={CODE} stroke="#22e0ff" className="cdv-cyan" />
          <path d={CODE} stroke="#ff2f7e" className="cdv-pink" />
          <path d={CODE} stroke="#ffffff" />
        </g>
      </g>

      {/* Faixa de obra com as listras andando. */}
      <g transform="rotate(-9 64 79)">
        <g clipPath={`url(#${id}-t)`}>
          <rect x="34" y="73" width="60" height="12" fill="#ffd21f" />
          <g className="cdv-stripes" fill={INK}>
            {Array.from({ length: 7 }, (_, i) => (
              <path key={i} d={`M${22 + i * 12} 85L${29 + i * 12} 73H${35 + i * 12}L${28 + i * 12} 85Z`} />
            ))}
          </g>
        </g>
        <rect x="34" y="73" width="60" height="12" rx="1.5" fill="none" stroke={INK} strokeWidth="2.6" />
      </g>

      <g className="cdv-gear">
        {TEETH.map((a) => (
          <rect key={a} x="76.6" y="5.5" width="6.8" height="8" rx="1.6" fill="#ffd21f" stroke={INK} strokeWidth="2" transform={`rotate(${a} 80 20)`} />
        ))}
        <circle cx="80" cy="20" r="10" fill="#ffd21f" stroke={INK} strokeWidth="2.4" />
        <circle cx="80" cy="20" r="3.9" fill={INK} />
      </g>

      {HANDLES.map(([x, y]) => (
        <rect key={`${x}-${y}`} x={x - 3.6} y={y - 3.6} width="7.2" height="7.2" fill="#ffffff" stroke="#1b9dd0" strokeWidth="1.8" />
      ))}
    </svg>
  );
};
