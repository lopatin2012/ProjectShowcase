import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/golos-text';
import '@fontsource-variable/manrope';
import './styles/base.css';
import './styles/login-page.css';
import './styles/login-card.css';
import './styles/workspace-core.css';
import './styles/workspace-detail-forms.css';
import './styles/workspace-admin-showcase.css';
import './styles/workspace-calendar-directions.css';
import './styles/workspace-components.css';
import './styles/workspace-notifications.css';
import './styles/workspace-filters.css';
import './styles/workspace-print.css';
import './styles/workspace-motion-overlays.css';
import './styles/workspace-productivity.css';
import './styles/workspace-dashboard.css';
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
