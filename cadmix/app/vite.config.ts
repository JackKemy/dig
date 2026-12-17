import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

export default defineConfig({
  plugins: [preact()],
  build: {
    // pdf.js（約 500 kB）は PDF を下図にする時にだけ読み込む別の塊なので、最初の表示は重くならない
    chunkSizeWarningLimit: 520,
    rollupOptions: {
      input: { main: 'index.html', design: 'design.html' },
    },
  },
});
