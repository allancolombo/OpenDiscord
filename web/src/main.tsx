import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { registerServiceWorker } from './mobile';
import { installProtection } from './protect';
import './styles.css';
import './motion.css';
import './motionIcons.css';
import './deadlockSkin.css';
import './cs2Skin.css';
import './valorantSkin.css';
import './lolSkin.css';
import './minecraftSkin.css';
import './themeFx.css';
import './profileFx.css';
import './natalSkin.css';
import { installAppearance } from './appearance';
import { installMotion } from './motion';
import { installNatalTheme } from './natalTheme';
import { installTurboGift } from './turboGift';
import { installTurboPalette } from './turboPalette';
import { preferDesktopAppOnWindows } from './components/DesktopApp';
import { isTvMode } from './tv/detect';

// Modo TV (/tv ou navegador de TV sem login): outra tela, carregada só nesse caso.
const tvMode = isTvMode();
const TvApp = lazy(() => import('./tv/TvApp').then((m) => ({ default: m.TvApp })));

// Overlay da mesa de RPG para o OBS: página solta, sem login e sem nada do app em volta.
const overlay = window.location.pathname.match(/^\/overlay\/mesa\/([^/]+)\/([^/]+)\/?$/);
const MesaOverlay = lazy(() => import('./overlay/MesaOverlay').then((m) => ({ default: m.MesaOverlay })));

// No Windows o navegador não oferece instalar a versão web: o app é o desktop (Rust).
if (!overlay) preferDesktopAppOnWindows();

// I4/I5: tema, tamanho do texto, escala e acessibilidade (antes de desenhar, sem piscar).
installAppearance();
installTurboPalette();
installNatalTheme();
if (!overlay && !tvMode) {
  installTurboGift();
  installMotion();
}

// Só no build de produção: em desenvolvimento o DevTools continua liberado.
if (import.meta.env.PROD) installProtection();
// Cache do app (só no build de produção) e notificações push (também em desenvolvimento).
if (!overlay) registerServiceWorker(import.meta.env.DEV);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {overlay ? (
      <Suspense fallback={null}>
        <MesaOverlay serverId={overlay[1]!} secret={overlay[2]!} />
      </Suspense>
    ) : tvMode ? (
      <Suspense fallback={null}>
        <TvApp />
      </Suspense>
    ) : (
      <App />
    )}
  </StrictMode>,
);
