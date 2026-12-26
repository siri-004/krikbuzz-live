import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { applyThemeToDom, getInitialTheme } from './hooks/useTheme';
import './index.css';

// Apply saved light/dark theme before first render without needing an inline script (keeps CSP strict).
applyThemeToDom(getInitialTheme());

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
