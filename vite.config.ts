import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { publicPage } from './worker/publicPages';

export default defineConfig({
  plugins: [react(), {
    name: 'workspace-public-pages',
    configureServer(server) {
      // Serve the same policy revision as the local acceptance screen.
      server.middlewares.use(async (req, res, next) => {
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
