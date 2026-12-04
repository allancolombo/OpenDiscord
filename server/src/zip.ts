/**
 * Leitor pequeno de .zip (só o que os jogos das atividades precisam): arquivos guardados
 * sem compressão ou com deflate, sem zip64 e sem senha. Lê o diretório central do fim do
 * arquivo e descompacta com o zlib do Node, com teto de tamanho para não cair numa
 * "bomba de zip" (poucos KB que viram GB).
 */
import { inflateRawSync } from 'node:zlib';

export interface ZipEntry {
  /** caminho dentro do zip, sempre com "/" */
  path: string;
  data: Buffer;
}

export class ZipError extends Error {}

const EOCD_SIG = 0x06054b50;
const CENTRAL_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;

export const isZip = (buf: Buffer) => buf.length >= 4 && buf.readUInt32LE(0) === LOCAL_SIG;

/**
 * Lê todos os arquivos (pastas são puladas). `maxTotal` limita a soma descompactada e
 * `maxFiles` a quantidade; passar disso é erro, não corte silencioso.
 */
export function readZip(buf: Buffer, { maxTotal, maxFiles }: { maxTotal: number; maxFiles: number }): ZipEntry[] {
  // O "fim do diretório central" fica nos últimos 22 bytes + comentário (até 64 KB).
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ZipError('O arquivo .zip está incompleto ou estragado.');
  const count = buf.readUInt16LE(eocd + 10);
  const dirSize = buf.readUInt32LE(eocd + 12);
  const dirOffset = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || dirOffset === 0xffffffff) throw new ZipError('Zip64 não é aceito: compacte de novo com menos arquivos.');
  if (dirOffset + dirSize > buf.length) throw new ZipError('O arquivo .zip está incompleto ou estragado.');
  if (count > maxFiles) throw new ZipError(`O jogo pode ter até ${maxFiles} arquivos.`);

  const out: ZipEntry[] = [];
  let total = 0;
  let p = dirOffset;
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== CENTRAL_SIG) throw new ZipError('O arquivo .zip está estragado.');
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    // Bit 11: nome em UTF-8. Sem ele, o padrão antigo (CP437); para nomes ASCII dá no mesmo.
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString(flags & 0x800 ? 'utf8' : 'latin1').replace(/\\/g, '/');
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue;
    if (flags & 0x1) throw new ZipError('Zip com senha não é aceito.');
    if (method !== 0 && method !== 8) throw new ZipError(`"${name}" usa uma compressão que não é aceita (use a padrão, deflate).`);

    total += size;
    if (total > maxTotal) throw new ZipError(`O jogo descompactado passa de ${Math.round(maxTotal / 1024 / 1024)} MB.`);

    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== LOCAL_SIG) throw new ZipError('O arquivo .zip está estragado.');
    const start = localOffset + 30 + buf.readUInt16LE(localOffset + 26) + buf.readUInt16LE(localOffset + 28);
    if (start + compSize > buf.length) throw new ZipError('O arquivo .zip está incompleto.');
    const raw = buf.subarray(start, start + compSize);
    let data: Buffer;
    if (method === 0) data = Buffer.from(raw);
    else {
      try {
        // O teto é o tamanho declarado: um zip que mente sobre o tamanho para aqui.
        data = inflateRawSync(raw, { maxOutputLength: Math.max(size, 1) });
      } catch {
        throw new ZipError(`Não consegui descompactar "${name}".`);
      }
    }
    if (data.length !== size) throw new ZipError(`"${name}" está estragado dentro do .zip.`);
    out.push({ path: name, data });
  }
  return out;
}
