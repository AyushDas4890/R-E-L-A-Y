import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { headersFile } from './build/cloudflareHeaders.ts';

export default defineConfig({
  plugins: [react(), headersFile()],
  server: {
    port: 5173,
    proxy: { '/ws': { target: 'ws://localhost:8787', ws: true }, '/p': { target: 'http://localhost:8787' }, '/form': { target: 'http://localhost:8787' }, '/cal': { target: 'http://localhost:8787' }, '/img': { target: 'http://localhost:8787' }, '/api': { target: 'http://localhost:8787' } },
  },
  build: {
    rollupOptions: {
      output: {
        // Libraries change far less often than app code, so they get their own long-cached files.
        manualChunks: {
          react: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'],
          gsap: ['gsap'],
        },
      },
    },
  },
});
