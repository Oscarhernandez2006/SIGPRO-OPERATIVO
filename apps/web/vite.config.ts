import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    // 5174 / 3001 (PLANTA usa 5173 / 3000) para poder correr ambos proyectos a la vez.
    port: 5174,
    proxy: {
      '/api': {
        // Mismo puerto que usa la API (API_PORT); por defecto 3001.
        target: `http://localhost:${process.env.API_PORT ?? 3001}`,
        changeOrigin: true,
      },
      // Señalización WebRTC (pantallas en vivo) por Socket.IO.
      '/socket.io': {
        target: `http://localhost:${process.env.API_PORT ?? 3001}`,
        changeOrigin: true,
        ws: true,
      },
    },
  },
});
