import logo from '../assets/logo.png';

/**
 * O logo do Concord: o "C" rosa em balão de conversa, com o controle de jogo dentro, sobre o fundo
 * roxo-escuro. A imagem já traz o fundo; quem o envolve (.rail-logo, .auth-logo…) só dá o tamanho e
 * os cantos arredondados, e aí a imagem ocupa a caixa inteira. Sozinho, usa `size` (em px).
 * Gerado por scripts/make-icons.mjs a partir de scripts/logo-source.png.
 */
export function Logo({ size = 28 }: { size?: number }) {
  return <img className="logo-img" src={logo} width={size} height={size} alt="" aria-hidden draggable={false} />;
}
