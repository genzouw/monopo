import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { SoundProvider } from './sound/SoundContext';
import App from './App';
import './index.css';

const rootElement = document.getElementById('root');
if (rootElement === null) {
  throw new Error('マウント先の #root が index.html にありません');
}

createRoot(rootElement).render(
  <StrictMode>
    <SoundProvider>
      <App />
    </SoundProvider>
  </StrictMode>,
);
