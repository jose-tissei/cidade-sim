import { defineConfig } from 'vite';
// base relativo: funciona em qualquer subpasta (ex.: usuario.github.io/cidade-sim/)
export default defineConfig({ base: './', server: { port: 5173 }, build: { target: 'es2022', chunkSizeWarningLimit: 2000 } });
