/**
 * O fone de ouvido do logo, virado de lado formando um "C" (de Concord). O fundo verde-azulado
 * de cantos arredondados vem de quem o envolve (.rail-logo, .auth-logo…). Mesmo desenho de
 * scripts/make-icons.mjs (quadro de 1536 px, recortado no fone).
 */
export function Logo({ size = 28 }: { size?: number }) {
  // O "C" é mais alto que largo: `size` é a altura, um pouco menor para ocupar o mesmo espaço do fone antigo.
  const h = Math.round(size * 0.92);
  return (
    <svg width={Math.round((h * 908) / 1055)} height={h} viewBox="314 240 908 1055" aria-hidden>
      <path d="M 1017 439 A 400 400 0 1 0 1017 1097" fill="none" stroke="currentColor" strokeWidth="150" strokeLinecap="round" />
      <rect x="-150" y="-230" width="300" height="460" rx="130" fill="currentColor" transform="translate(1008 455) rotate(-45)" />
      <rect x="-150" y="-230" width="300" height="460" rx="130" fill="currentColor" transform="translate(1008 1081) rotate(45)" />
    </svg>
  );
}
