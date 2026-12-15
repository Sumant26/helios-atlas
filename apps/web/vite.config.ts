import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const apiTarget = process.env.API_PROXY_TARGET ?? 'http://127.0.0.1:4000';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    chunkSizeWarningLimit: 750,
    rollupOptions: {
      output: {
        manualChunks: {
          'react-vendor': ['react', 'react-dom', 'zustand', '@tanstack/react-query'],
          'deckgl-core': ['@deck.gl/core', '@deck.gl/react'],
          'deckgl-layers': ['@deck.gl/layers'],
          'astro-core': ['@helios/astro-core'],
        },
      },
    },
  },
  server: {
    port: 5173,
    host: '127.0.0.1',
    proxy: {
      '/api': {
        target: apiTarget,
        changeOrigin: true,
      },
      '/health': {
        target: apiTarget,
        changeOrigin: true,
      },
      '/ready': {
        target: apiTarget,
        changeOrigin: true,
      },
      '/metrics': {
        target: apiTarget,
        changeOrigin: true,
      },
    },
  },
});
