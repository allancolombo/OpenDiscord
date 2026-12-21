import { useAppearance } from '../appearance';
import logo from '../assets/logo.png';
import logoDeadlock from '../assets/logo-deadlock.svg';

/**
 * O logo do Concord: o "C" rosa em balão de conversa, com o controle de jogo dentro, sobre o fundo
 * roxo-escuro. A imagem já traz o fundo; quem o envolve (.rail-logo, .auth-logo…) só dá o tamanho e
 * os cantos arredondados, e aí a imagem ocupa a caixa inteira. Sozinho, usa `size` (em px).
 * Gerado por scripts/make-icons.mjs a partir de scripts/logo-source.png.
 * Com o tema Deadlock (Turbo) ele vira o recorte de chapéu; `original` mantém o de sempre.
 */
export function Logo({ size = 28, original = false }: { size?: number; original?: boolean }) {
  const deadlock = useAppearance((a) => a.palette === 'deadlock' && !a.highContrast);
  return <img className="logo-img" src={deadlock && !original ? logoDeadlock : logo} width={size} height={size} alt="" aria-hidden draggable={false} />;
}
