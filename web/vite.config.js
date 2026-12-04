import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';

// Yerel testte /media/ adresini bilgisayardaki hazir/ klasöründen sunar.
// "npm run demo" → demo/hazir (tools/demo.py ile üretilen deneme şarkıları)
function localMedia(dir) {
  return {
    name: 'tuzak-local-media',
    configureServer(server) {
      // Worker'daki /api/time'ın yerel kopyası
      server.middlewares.use('/api/time', (req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ now: Date.now() }));
      });
      server.middlewares.use('/media', (req, res, next) => {
        const rel = decodeURIComponent((req.url || '/').split('?')[0]);
        const file = path.join(dir, rel);
        if (!file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return next();
        const stat = fs.statSync(file);
        const types = { '.mp3': 'audio/mpeg', '.jpg': 'image/jpeg', '.m3u8': 'application/vnd.apple.mpegurl', '.ts': 'video/mp2t' };
        const type = types[path.extname(file)] || 'application/octet-stream';
        const range = req.headers.range;
        if (range) {
          const [s, e] = range.replace('bytes=', '').split('-');
          const start = Number(s) || 0;
          const end = e ? Number(e) : stat.size - 1;
          res.writeHead(206, {
            'Content-Type': type, 'Accept-Ranges': 'bytes',
            'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Content-Length': end - start + 1,
          });
          fs.createReadStream(file, { start, end }).pipe(res);
        } else {
          res.writeHead(200, { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': stat.size });
          fs.createReadStream(file).pipe(res);
        }
      });
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), localMedia(path.resolve(__dirname, mode === 'demo' ? '../demo/hazir' : '../hazir'))],
  build: { target: 'es2019' },
}));
