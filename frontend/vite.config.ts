import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const apiTarget = process.env.ORGANUM_API_TARGET || 'http://127.0.0.1:8000';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: apiTarget,
        changeOrigin: true,
        // Real address of the browser for sign-in lockouts and audit (uvicorn trusts 127.0.0.1).
        xfwd: true,
      },
      '/healthz': {
        target: apiTarget,
        changeOrigin: true,
        // Real address of the browser for sign-in lockouts and audit (uvicorn trusts 127.0.0.1).
        xfwd: true,
      },
    },
  },
  preview: {
    port: 4173,
    proxy: {
      '/api': {
        target: apiTarget,
        changeOrigin: true,
        // Real address of the browser for sign-in lockouts and audit (uvicorn trusts 127.0.0.1).
        xfwd: true,
      },
      '/healthz': {
        target: apiTarget,
        changeOrigin: true,
        // Real address of the browser for sign-in lockouts and audit (uvicorn trusts 127.0.0.1).
        xfwd: true,
      },
    },
  },
});
