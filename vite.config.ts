import { defineConfig } from 'vite';

export default defineConfig({
  // Chemins relatifs : le build peut être servi depuis n'importe quel sous-dossier.
  base: './',
  build: { chunkSizeWarningLimit: 1500 },
});
