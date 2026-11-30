/**
 * Recorta o centro da imagem num quadrado e reduz para `size` px, já no navegador.
 * Assim o upload fica pequeno (dezenas de KB) e o servidor não precisa processar nada.
 */
export async function squareImage(file: File, size = 256): Promise<Blob> {
  if (!file.type.startsWith('image/')) throw new Error('Escolha um arquivo de imagem (PNG, JPG, WEBP ou GIF).');
  if (file.size > 20 * 1024 * 1024) throw new Error('Imagem grande demais (máximo de 20 MB).');

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('Não foi possível abrir esta imagem.');
  }
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, size, size);
  bitmap.close();

  const toBlob = (type: string, quality?: number) =>
    new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
  // WEBP é bem menor; navegadores sem suporte devolvem PNG no lugar.
  const webp = await toBlob('image/webp', 0.9);
  if (webp?.type === 'image/webp') return webp;
  const png = await toBlob('image/png');
  if (!png) throw new Error('Não foi possível processar a imagem.');
  return png;
}

/** Abre o seletor de arquivos do sistema e devolve a imagem escolhida. */
export function pickImageFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/webp,image/gif';
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

/** Recorta no formato `w`×`h` (banner do perfil, U3), cobrindo a área toda. */
export async function coverImage(file: File, w = 680, h = 240): Promise<Blob> {
  if (!file.type.startsWith('image/')) throw new Error('Escolha um arquivo de imagem (PNG, JPG, WEBP ou GIF).');
  if (file.size > 20 * 1024 * 1024) throw new Error('Imagem grande demais (máximo de 20 MB).');
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('Não foi possível abrir esta imagem.');
  }
  const scale = Math.max(w / bitmap.width, h / bitmap.height);
  const sw = w / scale;
  const sh = h / scale;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, (bitmap.width - sw) / 2, (bitmap.height - sh) / 2, sw, sh, 0, 0, w, h);
  bitmap.close();
  const toBlob = (type: string, quality?: number) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
  const webp = await toBlob('image/webp', 0.88);
  if (webp?.type === 'image/webp') return webp;
  const png = await toBlob('image/png');
  if (!png) throw new Error('Não foi possível processar a imagem.');
  return png;
}
