import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { registerServiceWorker } from './mobile';
import { installProtection } from './protect';
import './styles.css';

// Só no build de produção: em desenvolvimento o DevTools continua liberado.
if (import.meta.env.PROD) installProtection();
if (import.meta.env.PROD) registerServiceWorker();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
