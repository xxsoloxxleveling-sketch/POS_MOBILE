import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {AppInitProvider} from './app/AppInitProvider';
import {InitializationGate} from './app/InitializationGate';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppInitProvider>
      <InitializationGate>
        <App />
      </InitializationGate>
    </AppInitProvider>
  </StrictMode>,
);
