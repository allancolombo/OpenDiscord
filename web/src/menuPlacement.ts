export interface MenuViewport { left: number; top: number; width: number; height: number }
/** Coordenadas CSS, inclusive quando o teclado reduz/desloca o visual viewport. */
export function placeMenu(x: number, y: number, width: number, height: number, viewport: MenuViewport, anchor?: { top: number; bottom: number }) {
  const margin = 8;
  const maxHeight = Math.max(1, viewport.height - margin * 2);
  const h = Math.min(height, maxHeight);
  const minX = viewport.left + margin;
  const minY = viewport.top + margin;
  const maxX = Math.max(minX, viewport.left + viewport.width - width - margin);
  const maxY = Math.max(minY, viewport.top + viewport.height - h - margin);
  const left = Math.max(minX, Math.min(x, maxX));
  const wanted = anchor ? (anchor.top - h - margin >= minY ? anchor.top - h - margin : anchor.bottom + margin) : y;
  const top = Math.max(minY, Math.min(wanted, maxY));
  return { left, top, maxHeight };
}
