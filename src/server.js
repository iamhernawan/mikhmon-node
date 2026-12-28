import express from 'express';
import path from 'node:path';
import zlib from 'node:zlib';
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
if (process.env.TRUST_PROXY === '1' || process.env.TRUST_PROXY === 'true') {
  app.set('trust proxy', 1);
}

// Security headers
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
  );
  next();
});

app.use(express.json({ limit: '1mb' }));

// Basic CSRF defense-in-depth: block cross-origin state-changing API requests
app.use('/api', (req, res, next) => {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return next();
  }
  const secFetchSite = req.headers['sec-fetch-site'];
  if (secFetchSite === 'cross-site') {
    return res.status(403).json({ error: 'Cross-site request blocked' });
  }
  const origin = req.headers.origin;
  if (origin) {
    try {
      const originHost = new URL(origin).host;
      if (originHost && req.headers.host && originHost !== req.headers.host) {
        return res.status(403).json({ error: 'Origin mismatch' });
      }
    } catch {
      return res.status(403).json({ error: 'Invalid Origin header' });
    }
  }
  return next();
});

// Lightweight built-in gzip compression for compressible responses >= 1 KB
const COMPRESSIBLE_RE = /^(text\/|application\/(json|javascript|xml)|image\/svg\+xml)/i;
app.use((req, res, next) => {
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  if (!acceptEncoding.includes('gzip')) return next();

  const origSend = res.send.bind(res);
  res.send = (body) => {
    const contentType = String(res.getHeader('Content-Type') || '');
    if (res.headersSent || res.getHeader('Content-Encoding') || !COMPRESSIBLE_RE.test(contentType)) {
      return origSend(body);
    }
    const buf = Buffer.isBuffer(body)
      ? body
      : typeof body === 'string'
      ? Buffer.from(body, 'utf8')
      : null;
    if (!buf || buf.length < 1024) {
      return origSend(body);
    }
    zlib.gzip(buf, { level: 6 }, (err, compressed) => {
      if (err) return origSend(body);
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.removeHeader('Content-Length');
      return origSend(compressed);
    });
    return res;
  };
  next();
});

// REST API
app.use('/api', apiRouter);

// Static frontend assets (includes /server.html health-check compatibility)
app.use(
  express.static(PUBLIC_DIR, {
    etag: true,
    setHeaders(res, filePath) {
      if (filePath.endsWith('.html')) {
        res.setHeader('Cache-Control', 'no-cache');
      } else if (/\.(js|css|svg|png|jpe?g|webp|woff2?)$/i.test(filePath)) {
        res.setHeader('Cache-Control', 'public, max-age=3600, must-revalidate');
      }
    },
  })
);

// SPA fallback for non-API routes
app.use((req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'API endpoint not found' });
  }
  return res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

app.listen(PORT, HOST, () => {
  console.log(`MIKHMON Node.js running at http://${HOST}:${PORT}`);
  console.log(`Admin username: ${process.env.ADMIN_USER || 'admin'} (change default password after first login)`);
});
