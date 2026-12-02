/**
 * O fone de ouvido do logo. O fundo verde-azulado de cantos arredondados vem de quem
 * o envolve (.rail-logo, .auth-logo…); o furo da concha direita usa --logo-bg.
 * Coordenadas da arte original (quadro de 1536 px), recortadas no fone.
 */
export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={Math.round((size * 755) / 959)} viewBox="288 396 959 755" aria-hidden>
      <path d="M456 786a312 312 0 0 1 624 0" fill="none" stroke="currentColor" strokeWidth="154" />
      <rect x="288" y="668" width="335" height="483" rx="140" fill="currentColor" />
      <rect x="912" y="668" width="335" height="483" rx="140" fill="currentColor" />
      <circle cx="1079.5" cy="908.5" r="43" fill="var(--logo-bg, #10b4af)" />
    </svg>
  );
}
