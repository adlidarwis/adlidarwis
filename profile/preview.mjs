// Local preview: shows README.md's cards in light and dark, side by side, at GitHub's README width.
// Run `npm run preview`, then open http://localhost:4173
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PORT = Number(process.env.PORT ?? 4173);

function column(readme, mode) {
  // Swap each <picture> for a plain <img> of the light or dark card.
  return readme
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<picture>[\s\S]*?<img ([^>]*?)src="([^"]+)-dark\.svg"([^>]*)><\/picture>/g, (_, pre, src, post) => `<img ${pre}src="/${src}-${mode}.svg"${post}>`);
}

const page = (readme) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Profile README preview</title>
<style>
  body{margin:0;font:14px system-ui,sans-serif;background:#888;display:flex;gap:24px;padding:24px;justify-content:center;flex-wrap:wrap}
  .col{width:830px;padding:24px;border-radius:8px;box-sizing:border-box}
  .col h2{margin:0 0 12px;font-size:13px;font-weight:600;opacity:.7}
  .light{background:#fff;color:#1f2328;border:1px solid #d1d9e0}
  .dark{background:#0d1117;color:#f0f6fc;border:1px solid #3d444d}
  p{margin:0 0 16px}
  img{max-width:100%;vertical-align:middle}
  .rm{position:fixed;top:8px;right:12px;color:#fff}
</style></head><body>
<div class="col light"><h2>GitHub light</h2>${column(readme, 'light')}</div>
<div class="col dark"><h2>GitHub dark</h2>${column(readme, 'dark')}</div>
</body></html>`;

http
  .createServer(async (req, res) => {
    try {
      const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (url === '/' || url === '/index.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(page(await readFile(path.join(ROOT, 'README.md'), 'utf8')));
      }
      const file = path.join(ROOT, url);
      if (!file.startsWith(path.join(ROOT, 'profile', 'cards')) || !file.endsWith('.svg')) {
        res.writeHead(404);
        return res.end('Not found');
      }
      res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' });
      res.end(await readFile(file));
    } catch {
      res.writeHead(404);
      res.end('Not found');
    }
  })
  .listen(PORT, () => console.log(`Preview: http://localhost:${PORT}`));
