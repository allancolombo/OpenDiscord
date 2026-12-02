/**
 * Ajustes na descrição (SDP) que chega do outro lado, antes do setRemoteDescription.
 *
 * Bitrate inicial: o Chrome começa a estimar a banda em ~0,3 Mbps e sobe devagar;
 * enquanto a estimativa está baixa, ele derruba a resolução da transmissão (1080p
 * vira 540p) e quase nunca chega perto do teto. Com `x-google-start-bitrate` nos
 * codecs de vídeo a estimativa começa mais alta e a transmissão chega ao teto em
 * poucos segundos. Se a internet real for pior, a estimativa cai sozinha.
 *
 * Vale para o que ESTE lado envia (o Chrome lê os parâmetros dos codecs da descrição
 * remota). Outros navegadores ignoram o parâmetro.
 */

/** kbps. Testado: 1080p30 chega a 8 Mbps em ~8 s (sem isto, fica em ~2,5 Mbps e 540p). */
export const START_BITRATE_KBPS = 3000;

/** Só os codecs de vídeo de verdade (não rtx, red, ulpfec, flexfec). */
const VIDEO_CODECS = new Set(['H264', 'H265', 'VP8', 'VP9', 'AV1']);

export function withStartBitrate(sdp: string, kbps = START_BITRATE_KBPS): string {
  // Cada seção m= é tratada sozinha (os números de payload podem repetir entre seções).
  return sdp
    .split(/(?=\r\nm=)/)
    .map((section) => {
      if (!section.startsWith('\r\nm=video')) return section;
      const lines = section.split('\r\n');
      const main = new Set<string>();
      for (const l of lines) {
        const m = /^a=rtpmap:(\d+) ([\w-]+)\//.exec(l);
        if (m && VIDEO_CODECS.has(m[2]!.toUpperCase())) main.add(m[1]!);
      }
      const hasFmtp = new Set<string>();
      const edited = lines.map((l) => {
        const m = /^a=fmtp:(\d+) (.*)$/.exec(l);
        if (!m || !main.has(m[1]!)) return l;
        hasFmtp.add(m[1]!);
        return m[2]!.includes('x-google-start-bitrate') ? l : `${l};x-google-start-bitrate=${kbps}`;
      });
      // Codec sem linha fmtp (o VP8 costuma vir assim): cria uma logo depois do rtpmap.
      const out: string[] = [];
      for (const l of edited) {
        out.push(l);
        const r = /^a=rtpmap:(\d+) /.exec(l);
        if (r && main.has(r[1]!) && !hasFmtp.has(r[1]!)) out.push(`a=fmtp:${r[1]} x-google-start-bitrate=${kbps}`);
      }
      return out.join('\r\n');
    })
    .join('');
}

/** Aplica os ajustes numa descrição remota (oferta ou resposta). */
export function tuneRemoteDescription(desc: RTCSessionDescriptionInit): RTCSessionDescriptionInit {
  if (!desc.sdp || !desc.sdp.includes('m=video')) return desc;
  return { type: desc.type, sdp: withStartBitrate(desc.sdp) };
}
