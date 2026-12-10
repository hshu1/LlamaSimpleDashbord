import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/server/config/**'] },
    port: 5173,
    host: '127.0.0.1',
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:5175',
        changeOrigin: false,
      },
      '/events': {
        target: 'http://127.0.0.1:5175',
        changeOrigin: false,
      }
    }
  },
  preview: {
    port: 4173,
    host: '127.0.0.1',
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:5175',
        changeOrigin: false,
      },
      '/events': {
        target: 'http://127.0.0.1:5175',
        changeOrigin: false,
      }
    }
  }
});
