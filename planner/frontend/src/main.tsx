import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { installAuthFetch } from './api/authFetch';
import { installVisibilitySync } from './session/visibilitySync';
import './theme/global.css';

installAuthFetch();
installVisibilitySync();

// Prevent scroll from interacting with any focused input or select
document.addEventListener('wheel', (e) => {
  const target = e.target as HTMLElement;
  if (target.tagName === 'INPUT' || target.tagName === 'SELECT') {
    target.blur();
  }
}, { passive: true });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
