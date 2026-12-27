import dotenv from 'dotenv';
import express, { type Express } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { createAuditAndDiagnosticsRouter } from './server/routes/auditAndDiagnostics.ts';
import { createCreationRouter } from './server/routes/creation.ts';
import { createHealthAndModelsRouter } from './server/routes/healthAndModels.ts';
import { createWritingRouter } from './server/routes/writing.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);

export function createExpressApp(): Express {
  const app = express();
  app.use(express.json({ limit: '6mb' }));

  app.use(createHealthAndModelsRouter());
  app.use(createCreationRouter());
  app.use(createWritingRouter());
  app.use(createAuditAndDiagnosticsRouter());

  return app;
}

export async function createConfiguredApp(options?: { skipVite?: boolean }): Promise<Express> {
  const app = createExpressApp();
  if (options?.skipVite) {
    return app;
  }

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }
  return app;
}

async function startServer() {
  const app = await createConfiguredApp();
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });
}

const isDirectEntry =
  typeof process.argv[1] === 'string' &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectEntry) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
