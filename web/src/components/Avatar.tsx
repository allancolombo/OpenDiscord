import { useEffect, useState } from 'react';
import type { Presence } from '../types';
import type { User } from '../types';
import { cls, initials } from '../util';

interface Props {
  user?: (Pick<User, 'displayName' | 'avatarColor'> & { avatarUrl?: string | null }) | null;
  size?: number;
  status?: Presence | 'invisible';
  speaking?: boolean;
  /**
   * U7: foto em GIF anima sempre (true) ou só ao passar o mouse (false).
   * Padrão: anima sempre nas fotos grandes (perfil, chamada) e só no hover nas listas.
   */
  animate?: boolean;
}

interface GifInfo {
  /** primeiro quadro, para mostrar parado */
  still: string;
}

// URL da mídia -> é GIF? (o id muda a cada envio, então o resultado vale para sempre)
const gifCache = new Map<string, Promise<GifInfo | null>>();

async function probeGif(url: string): Promise<GifInfo | null> {
  try {
    const blob = await (await fetch(url)).blob();
    const head = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
    if (String.fromCharCode(...head) !== 'GIF8') return null;
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
    bitmap.close();
    const still = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
    return still ? { still: URL.createObjectURL(still) } : null;
  } catch {
    return null;
  }
}

function useGif(url: string | null | undefined): GifInfo | null {
  const [info, setInfo] = useState<GifInfo | null>(null);
  useEffect(() => {
    setInfo(null);
    if (!url) return;
    let alive = true;
    if (!gifCache.has(url)) gifCache.set(url, probeGif(url));
    void gifCache.get(url)!.then((v) => alive && setInfo(v));
    return () => {
      alive = false;
    };
  }, [url]);
  return info;
}

export function Avatar({ user, size = 32, status, speaking, animate }: Props) {
  const name = user?.displayName ?? '?';
  const photo = user?.avatarUrl;
  const gif = useGif(photo);
  const always = animate ?? size >= 64;
  return (
    <span
      className={cls('avatar', speaking && 'speaking', gif && 'gif', gif && always && 'animate')}
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.38),
        background: photo ? '#1f2430' : (user?.avatarColor ?? '#4b5263'),
      }}
      aria-hidden
    >
      {photo && gif ? (
        <>
          <img className="av-still" src={gif.still} alt="" draggable={false} />
          <img className="av-anim" src={photo} alt="" draggable={false} />
        </>
      ) : photo ? (
        <img src={photo} alt="" draggable={false} loading="lazy" />
      ) : (
        initials(name)
      )}
      {status && <span className={cls('avatar-status', status)} />}
    </span>
  );
}
