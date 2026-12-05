/** Retângulo, em pixels da imagem original, que vai para o resultado. */
export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Confere tipo e tamanho antes de abrir a imagem. */
export function checkImageFile(file: File) {
  if (!file.type.startsWith('image/')) throw new Error('Escolha um arquivo de imagem (PNG, JPG, WEBP ou GIF).');
  if (file.size > 20 * 1024 * 1024) throw new Error('Imagem grande demais (máximo de 20 MB).');
}

/** Abre a imagem já virada como a foto foi tirada (orientação do EXIF). GIF vira o primeiro quadro. */
export async function openImage(file: File): Promise<ImageBitmap> {
  checkImageFile(file);
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('Não foi possível abrir esta imagem.');
  }
}

/**
 * Desenha o pedaço `rect` da imagem num quadro `w`×`h` e devolve o arquivo pronto para enviar.
 * Assim o upload fica pequeno (dezenas de KB) e o servidor não precisa processar nada.
 */
export async function renderCrop(image: CanvasImageSource, rect: CropRect, w: number, h: number, quality = 0.9): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, rect.x, rect.y, rect.w, rect.h, 0, 0, w, h);
  const toBlob = (type: string, q?: number) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, q));
  // WEBP é bem menor; navegadores sem suporte devolvem PNG no lugar.
  const webp = await toBlob('image/webp', quality);
  if (webp?.type === 'image/webp') return webp;
  const png = await toBlob('image/png');
  if (!png) throw new Error('Não foi possível processar a imagem.');
  return png;
}

/** Recorta o centro da imagem num quadrado de `size` px, sem perguntar nada (emojis). */
export async function squareImage(file: File, size = 256): Promise<Blob> {
  const bitmap = await openImage(file);
  const side = Math.min(bitmap.width, bitmap.height);
  try {
    return await renderCrop(bitmap, { x: (bitmap.width - side) / 2, y: (bitmap.height - side) / 2, w: side, h: side }, size, size);
  } finally {
    bitmap.close();
  }
}

/** Recorta o centro da imagem para cobrir `w`×`h`, sem perguntar nada (foto do tema do perfil). */
export async function coverImage(file: File, w: number, h: number): Promise<Blob> {
  const bitmap = await openImage(file);
  const scale = Math.max(w / bitmap.width, h / bitmap.height);
  const sw = w / scale;
  const sh = h / scale;
  try {
    return await renderCrop(bitmap, { x: (bitmap.width - sw) / 2, y: (bitmap.height - sh) / 2, w: sw, h: sh }, w, h, 0.88);
  } finally {
    bitmap.close();
  }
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
