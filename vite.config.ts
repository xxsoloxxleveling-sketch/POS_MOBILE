import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig } from 'vite';

export default defineConfig(() => {
  const tauriDevHost = process.env.TAURI_DEV_HOST;
  const hmrDisabled = process.env.DISABLE_HMR === 'true';

  return {
    clearScreen: false,
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      host: tauriDevHost || '0.0.0.0',
      port: 3000,
      strictPort: true,
      hmr: hmrDisabled
        ? false
        : tauriDevHost
          ? {
              protocol: 'ws',
              host: tauriDevHost,
              port: 3001,
            }
          : true,
      watch: hmrDisabled ? null : { ignored: ['**/src-tauri/**'] },
    },
    envPrefix: ['VITE_', 'TAURI_ENV_*'],
    build: {
      target: process.env.TAURI_ENV_PLATFORM === 'windows' ? 'chrome105' : 'safari13',
    },
  };
});
