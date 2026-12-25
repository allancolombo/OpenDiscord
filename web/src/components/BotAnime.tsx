/**
 * Os bots do Concord em estilo anime, para os cartões deles (BotCard.tsx). O desenho é o mesmo do perfil
 * e mora no servidor (server/src/botArt): só texto SVG feito por nós, sem nada de fora.
 */
import { useId, useMemo } from 'react';
import { GROOVE_BOX, GROOVE_LOOKS, grooveAnime, type GroovePose } from '../../../server/src/botArt/grooveAnime';
import { LOOKS, LORITO_BOX, loritoAnime, type LoritoPose } from '../../../server/src/botArt/loritoAnime';

export type AnimePose = LoritoPose | GroovePose;

export const isGroove = (pose: AnimePose): pose is GroovePose => pose in GROOVE_LOOKS;

export function BotAnime({ pose, className }: { pose: AnimePose; className?: string }) {
  const id = useId().replace(/\W/g, '');
  const art = useMemo(() => (isGroove(pose) ? grooveAnime(id, GROOVE_LOOKS[pose]) : loritoAnime(id, LOOKS[pose])), [id, pose]);
  return <svg className={className} viewBox={isGroove(pose) ? GROOVE_BOX : LORITO_BOX} aria-hidden focusable="false" dangerouslySetInnerHTML={{ __html: art }} />;
}
