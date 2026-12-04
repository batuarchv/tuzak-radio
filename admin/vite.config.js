import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Panel, yayın akışını hesaplamak için ana sitenin schedule.js dosyasını ortak kullanır (../web/src/lib)
export default defineConfig({
  plugins: [react()],
  server: { fs: { allow: ['..'] } },
});
