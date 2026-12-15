/**
 * A foto do Groove: um disco de vinil sorridente com fone de ouvido, desenhado aqui mesmo em SVG
 * (o servidor transforma em PNG ao subir, veja loritoAvatar.ts). Para trocar o desenho, mude o SVG
 * e aumente a versão em groove.ts.
 */
export const GROOVE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <defs>
    <radialGradient id="bg" cx="50%" cy="28%" r="82%">
      <stop offset="0" stop-color="#ffd6f2"/>
      <stop offset="0.55" stop-color="#b48cff"/>
      <stop offset="1" stop-color="#6d3fe0"/>
    </radialGradient>
    <radialGradient id="disc" cx="38%" cy="32%" r="78%">
      <stop offset="0" stop-color="#40385e"/>
      <stop offset="1" stop-color="#120f1d"/>
    </radialGradient>
    <linearGradient id="label" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#ff8cc4"/>
      <stop offset="1" stop-color="#ff4f79"/>
    </linearGradient>
    <linearGradient id="phone" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#6ff0dc"/>
      <stop offset="1" stop-color="#13a99a"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" fill="url(#bg)"/>

  <!-- notas musicais -->
  <g fill="#ffffff" opacity="0.9">
    <ellipse cx="74" cy="162" rx="20" ry="15" transform="rotate(-20 74 162)"/>
    <rect x="88" y="88" width="8" height="74" rx="4"/>
    <path d="M96 88 C126 98 132 122 124 140 C120 124 110 114 96 112 Z"/>
  </g>
  <g fill="#ffffff" opacity="0.8">
    <ellipse cx="410" cy="128" rx="16" ry="12" transform="rotate(-20 410 128)"/>
    <ellipse cx="458" cy="114" rx="16" ry="12" transform="rotate(-20 458 114)"/>
    <rect x="420" y="68" width="7" height="60" rx="3"/>
    <rect x="468" y="54" width="7" height="60" rx="3"/>
    <path d="M420 68 L475 54 L475 70 L420 84 Z"/>
  </g>

  <!-- arco do fone -->
  <path d="M116 262 C116 52 396 52 396 262" stroke="url(#phone)" stroke-width="28" fill="none" stroke-linecap="round"/>

  <!-- o disco -->
  <circle cx="256" cy="292" r="150" fill="url(#disc)"/>
  <g fill="none" stroke="#ffffff" stroke-opacity="0.09" stroke-width="3">
    <circle cx="256" cy="292" r="134"/>
    <circle cx="256" cy="292" r="116"/>
    <circle cx="256" cy="292" r="98"/>
    <circle cx="256" cy="292" r="80"/>
  </g>
  <path d="M150 226 A124 124 0 0 1 236 170" stroke="#ffffff" stroke-opacity="0.28" stroke-width="12" fill="none" stroke-linecap="round"/>

  <!-- rótulo com o rosto -->
  <circle cx="256" cy="300" r="66" fill="url(#label)"/>
  <ellipse cx="226" cy="292" rx="12" ry="16" fill="#1d1033"/>
  <ellipse cx="286" cy="292" rx="12" ry="16" fill="#1d1033"/>
  <circle cx="230" cy="285" r="4.5" fill="#ffffff"/>
  <circle cx="290" cy="285" r="4.5" fill="#ffffff"/>
  <ellipse cx="208" cy="318" rx="11" ry="7" fill="#ffd3e4" opacity="0.85"/>
  <ellipse cx="304" cy="318" rx="11" ry="7" fill="#ffd3e4" opacity="0.85"/>
  <path d="M234 320 Q256 344 278 320" stroke="#1d1033" stroke-width="7" fill="none" stroke-linecap="round"/>

  <!-- conchas do fone -->
  <rect x="84" y="234" width="62" height="112" rx="30" fill="url(#phone)"/>
  <rect x="366" y="234" width="62" height="112" rx="30" fill="url(#phone)"/>
  <rect x="98" y="252" width="18" height="76" rx="9" fill="#ffffff" opacity="0.35"/>
  <rect x="380" y="252" width="18" height="76" rx="9" fill="#ffffff" opacity="0.35"/>
</svg>`;
