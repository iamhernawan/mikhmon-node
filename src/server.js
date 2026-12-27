import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import apiRouter from './routes/api.js';
import { readStore } from './config/store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '../public');
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';

// Ensure initial store file exists on startup
readStore();

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

// REST API
app.use('/api', apiRouter);

// Static frontend assets (includes /server.html health-check compatibility)
app.use(express.static(PUBLIC_DIR));

// SPA fallback for non-API routes
app.use((req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'API endpoint not found' });
  }
  return res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

app.listen(PORT, HOST, () => {
  console.log(`MIKHMON Node.js running at http://${HOST}:${PORT}`);
  console.log(`Default admin login: ${process.env.ADMIN_USER || 'admin'} / ${process.env.ADMIN_PASS || 'admin123'}`);
});
