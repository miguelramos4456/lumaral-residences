import { defineConfig, type Plugin } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

/* Inline the (small) stylesheet into index.html so the first screen has no render-blocking request. */
function inlineCss(): Plugin {
  let outDir = 'dist';
  return {
    name: 'inline-css',
    apply: 'build',
    configResolved(c) { outDir = c.build.outDir; },
    closeBundle() {
      const file = path.join(outDir, 'index.html');
      let html = fs.readFileSync(file, 'utf8');
      html = html.replace(/<link rel="stylesheet"[^>]*href="[^"]*\/assets\/([^"]+\.css)"[^>]*>/, (_m, name) => {
        const css = fs.readFileSync(path.join(outDir, 'assets', name), 'utf8');
        return `<style>${css}</style>`;
      });
      fs.writeFileSync(file, html);
    },
  };
}

export default defineConfig({
  base: '/lumaral-residences/',
  plugins: [inlineCss()],
  build: {
    target: 'es2020',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three')) return 'three';
          if (id.includes('node_modules/gsap')) return 'gsap';
        },
      },
    },
  },
});
