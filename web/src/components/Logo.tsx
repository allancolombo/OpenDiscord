import { useAppearance } from '../appearance';
import logo from '../assets/logo.png';
import logoDeadlock from '../assets/logo-deadlock.svg';
import logoCs2 from '../assets/logo-cs2.svg';
import logoNatal from '../assets/logo-natal.svg';
import logoValorant from '../assets/logo-valorant.svg';
import logoLol from '../assets/logo-lol.svg';
import logoMinecraft from '../assets/logo-minecraft.svg';

const SKIN_LOGOS: Record<string, string> = { deadlock: logoDeadlock, cs2: logoCs2, valorant: logoValorant, lol: logoLol, minecraft: logoMinecraft, natal: logoNatal };

/**
 * O logo do Concord: o "C" rosa em balão de conversa, com o controle de jogo dentro, sobre o fundo
 * roxo-escuro. A imagem já traz o fundo; quem o envolve (.rail-logo, .auth-logo…) só dá o tamanho e
 * os cantos arredondados, e aí a imagem ocupa a caixa inteira. Sozinho, usa `size` (em px).
 * Gerado por scripts/make-icons.mjs a partir de scripts/logo-source.png.
 * Com o tema Deadlock (Turbo) ele vira o recorte de chapéu e, com o de Natal, ganha gorro; `original` mantém o de sempre.
 */
export function Logo({ size = 28, original = false }: { size?: number; original?: boolean }) {
  const skin = useAppearance((a) => (a.highContrast ? undefined : SKIN_LOGOS[a.palette]));
  return <img className="logo-img" src={(!original && skin) || logo} width={size} height={size} alt="" aria-hidden draggable={false} />;
}
