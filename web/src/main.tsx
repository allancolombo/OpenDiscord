import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { registerServiceWorker } from './mobile';
import { installProtection } from './protect';
import './styles.css';
import './deadlockSkin.css';
import './natalSkin.css';
import { installAppearance } from './appearance';
import { installNatalTheme } from './natalTheme';
import { installTurboPalette } from './turboPalette';
import { preferDesktopAppOnWindows } from './components/DesktopApp';
import { isTvMode } from './tv/detect';

// Modo TV (/tv ou navegador de TV sem login): outra tela, carregada só nesse caso.
const tvMode = isTvMode();
const TvApp = lazy(() => import('./tv/TvApp').then((m) => ({ default: m.TvApp })));

// No Windows o navegador não oferece instalar a versão web: o app é o desktop (Rust).
preferDesktopAppOnWindows();

// I4/I5: tema, tamanho do texto, escala e acessibilidade (antes de desenhar, sem piscar).
installAppearance();
installTurboPalette();
installNatalTheme();

// Só no build de produção: em desenvolvimento o DevTools continua liberado.
if (import.meta.env.PROD) installProtection();
// Cache do app (só no build de produção) e notificações push (também em desenvolvimento).
registerServiceWorker(import.meta.env.DEV);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {tvMode ? (
      <Suspense fallback={null}>
        <TvApp />
      </Suspense>
    ) : (
      <App />
    )}
  </StrictMode>,
);
