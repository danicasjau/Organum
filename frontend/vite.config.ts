import { defineConfig, type ProxyOptions } from 'vite';
import react from '@vitejs/plugin-react';

const apiTarget = process.env.ORGANUM_API_TARGET || 'http://127.0.0.1:8000';

const toApi: ProxyOptions = {
  target: apiTarget,
  changeOrigin: true,
  // Real address of the browser for sign-in lockouts and audit (uvicorn trusts 127.0.0.1).
  xfwd: true,
  // A closed tab must also close its open streams (file watches, job events) on the API;
  // the proxy alone keeps them open, each holding a file watcher.
  configure: (proxy) => {
    proxy.on('proxyReq', (proxyReq, _req, res) => {
      res.on('close', () => {
        if (!res.writableEnded) proxyReq.destroy();
      });
    });
  },
};
const proxy = { '/api': toApi, '/healthz': toApi };

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy,
    // Test data and reports are written by the browser tests: watching them keeps Windows
    // handles open, so a folder the tests move or delete stays locked ("delete pending").
    watch: { ignored: ['**/.e2e-root/**', '**/test-results/**', '**/playwright-report/**'] },
  },
  preview: { port: 4173, proxy },
});
