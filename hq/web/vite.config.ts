import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Demo mode is fixed at build time. A normal build replaces __HQ_DEMO__ with
// false, so the dynamic import of ./demo is dropped and no demo data ships.
const demo = process.env.VITE_HQ_DEMO === '1';

export default defineConfig({
  plugins: [react()],
  define: {
    __HQ_DEMO__: JSON.stringify(demo),
  },
  server: {
    // Never proxy to the real HQ server from here: demo mode answers in memory.
    fs: { allow: ['..'] },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // CSP has font-src 'self' without data:, so never inline assets.
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    sourcemap: false,
  },
});
