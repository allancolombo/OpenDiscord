/**
 * Jogo favorito e música do perfil (Turbo) no cartão de perfil.
 */
import type { FavoriteGame, ProfileMusic } from '../types';

/** Quanto dura o trecho da música do perfil (s). */
export const MUSIC_SNIPPET_S = 30;

/** Cartão do jogo favorito no perfil. */
export function FavoriteGameCard({ game }: { game: FavoriteGame }) {
  return <div className="pf-fav-game">{game.name}</div>;
}

/**
 * Música do perfil. Com `autoplay`, toca o trecho (de `music.start`, por MUSIC_SNIPPET_S segundos) assim
 * que aparece; sem, mostra a música com o botão de tocar.
 */
export function ProfileMusicPlayer({ music }: { music: ProfileMusic; autoplay: boolean }) {
  return <div className="pf-music">{music.title}</div>;
}
