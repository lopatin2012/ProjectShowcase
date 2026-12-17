import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/golos-text';
import '@fontsource-variable/manrope';
import './styles/base.css';
import './styles/login-page.css';
import './styles/mosaic.css';
import './styles/login-card.css';
import './styles/workspace.css';
import App from './App';
import { initPersistence } from './lib/persistence';

const rootElement = document.getElementById('root')!;

async function start(): Promise<void> {
  // Pull the shared SQLite state into localStorage before stores initialize.
  await initPersistence();
  createRoot(rootElement).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void start();
