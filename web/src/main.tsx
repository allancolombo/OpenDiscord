import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { registerServiceWorker } from './mobile';
import { installProtection } from './protect';
import './styles.css';
import { installAppearance } from './appearance';
import { preferDesktopAppOnWindows } from './components/DesktopApp';

// No Windows o navegador não oferece instalar a versão web: o app é o desktop (Rust).
preferDesktopAppOnWindows();

// I4/I5: tema, tamanho do texto, escala e acessibilidade (antes de desenhar, sem piscar).
installAppearance();

// Só no build de produção: em desenvolvimento o DevTools continua liberado.
if (import.meta.env.PROD) installProtection();
if (import.meta.env.PROD) registerServiceWorker();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
