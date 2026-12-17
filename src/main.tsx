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
import { bootstrapApp } from './lib/bootstrap';

const rootElement = document.getElementById('root')!;

async function start(): Promise<void> {
  await bootstrapApp();
  createRoot(rootElement).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void start();
