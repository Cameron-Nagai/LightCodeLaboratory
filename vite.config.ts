import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { publicPage } from './worker/publicPages';

export default defineConfig({
  plugins: [react(), {
    name: 'workspace-public-pages',
    configureServer(server) {
      // Public pages use the Worker's /lew/ asset URLs even when Vite runs at the root.
      server.middlewares.use(async (req, res, next) => {
        if (server.config.base === '/' && req.url?.startsWith('/lew/assets/')) req.url = req.url.slice('/lew'.length);
        if (!req.url?.startsWith('/lew/')) return next();
        const page = publicPage(new Request(`http://localhost${req.url}`, { method: req.method }));
        if (!page) return next();
        page.headers.forEach((value, name) => res.setHeader(name, value));
        res.statusCode = page.status;
        res.end(await page.text());
      });
    },
  }],
});
