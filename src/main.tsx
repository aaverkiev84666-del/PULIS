import './local-api';
import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import {ErrorBoundary} from './components/ErrorBoundary.tsx';
import './index.css';

// Apply saved theme immediately before first paint (defaults to dark premium theme).
try {
  const savedTheme = localStorage.getItem('puls_metrik_theme_v1');
  const useDark = savedTheme !== 'light';
  document.documentElement.classList.toggle('dark', useDark);
} catch {
  document.documentElement.classList.add('dark');
}

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  registerSW({
    immediate: true,
    onRegisterError() {
      // Silently ignore SW registration errors in restricted mobile WebViews
    },
  });
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);
