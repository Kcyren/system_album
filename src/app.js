'use strict';

const express = require('express');
const config = require('./config');
const pages = require('./pages');

const app = express();
app.disable('x-powered-by');
if (config.trustProxy) app.set('trust proxy', config.trustProxy);

// ------------------------------------------------------------ security headers
// Always allow Supabase (files, uploads) even if SUPABASE_URL is missing or
// changes later — otherwise covers and recordings silently fail to load.
const supabase = [...new Set([config.supabaseUrl, 'https://*.supabase.co'].filter(Boolean))].join(' ');
// live collaboration in the Music Studio uses Supabase Realtime (a WebSocket)
const realtime = [...new Set([config.supabaseUrl.replace(/^https:/, 'wss:'), 'wss://*.supabase.co'].filter((u) => u.startsWith('wss:')))].join(' ');
const csp = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  `img-src 'self' data: blob: ${supabase}`,
  `media-src 'self' blob: ${supabase}`,
  `connect-src 'self' ${supabase}`,
  "manifest-src 'self'",
  "worker-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

// The Creator Studio may also load the free in-browser speech model (auto-lyrics).
const studioCsp = csp
  .replace("script-src 'self'", "script-src 'self' https://cdn.jsdelivr.net 'wasm-unsafe-eval'")
  .replace(`connect-src 'self' ${supabase}`, `connect-src 'self' ${supabase} ${realtime} https://api.datamuse.com https://cdn.jsdelivr.net https://raw.githubusercontent.com https://huggingface.co https://*.huggingface.co https://*.hf.co`)
  .replace("worker-src 'self'", "worker-src 'self' blob:")
  // "Find a beat": YouTube's official player (privacy mode) may show a video inside the studio
  .replace("frame-ancestors 'none'", "frame-src https://www.youtube-nocookie.com https://www.youtube.com; frame-ancestors 'none'");

app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy': req.path === '/studio' || req.path === '/js/asr-worker.js' || req.path.startsWith('/vendor/') ? studioCsp : csp,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    // The studio may use the microphone (recording vocals, tuner); the public site never does.
    'Permissions-Policy': req.path === '/studio' ? 'camera=(), microphone=(self), midi=(self), geolocation=()' : 'camera=(), microphone=(), geolocation=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
  });
  if (config.production) res.set('Strict-Transport-Security', 'max-age=31536000');
  next();
});

// Music Studio projects (tracks, clips, notes) can be bigger than other requests.
app.use('/api/studio/music', express.json({ limit: '3mb' }));
app.use(express.json({ limit: '100kb' }));

// ---------------------------------------------------------------------- api
// Setup diagnostics. Shows only WHICH settings exist (true/false), never their values.
const EXPECTED = ['SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_SECRET_KEY', 'CREATOR_EMAIL', 'PUBLIC_URL'];
app.get('/api/health', (req, res) => {
  const names = Object.keys(process.env);
  res.set('Cache-Control', 'no-store').json({
    ok: true,
    configured: config.configured,
    creatorEmailSet: config.creatorEmails.length > 0,
    settings: Object.fromEntries(EXPECTED.map((name) => [name, Boolean((process.env[name] || '').trim())])),
    // Catches typos like "supabase_url" or "SUPABASE_URL " (extra space).
    lookalikes: names.filter((n) => /supa|creator|public_url/i.test(n) && !EXPECTED.includes(n) && !/^SUPABASE_(SERVICE_ROLE|ANON)_KEY$|^SUPABASE_BUCKET$/.test(n)),
    environment: process.env.VERCEL_ENV || (config.production ? 'production' : 'development'),
    commit: (process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 7) || null,
  });
});

app.use('/api', (req, res, next) => {
  if (config.configured) return next();
  res.status(503).json({
    error: `The site isn't connected to Supabase yet. Missing: ${config.missing.join(', ')}. See README → Setup.`,
    setup: true,
  });
});

if (config.configured) {
  app.use('/api/auth', require('./auth').router);
  app.use('/api/studio', require('./studio-api').router);
  app.use('/api', require('./public-api').router);
}

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

// ------------------------------------------------------------- pages & files
app.use(pages.router);

app.use(
  express.static(pages.PUBLIC_DIR, {
    index: false,
    maxAge: config.production ? '1h' : 0,
    setHeaders(res, file) {
      // The service worker and manifest must always be fresh so updates roll out.
      if (/sw\.js$|\.webmanifest$/.test(file)) res.set('Cache-Control', 'no-cache');
      if (file.endsWith('.webmanifest')) res.type('application/manifest+json');
    },
  }),
);

app.use((req, res) => {
  res.status(404).sendFile(pages.view('404.html'));
});

// ------------------------------------------------------------------- errors
app.use((err, req, res, next) => {
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error(err);
  if (res.headersSent) return next(err);
  const message = status >= 500 ? 'Something went wrong on the server. Please try again.' : err.expose === false ? 'Request error.' : err.message;
  if (req.path.startsWith('/api')) return res.status(status).json({ error: message });
  res.status(status).type('text').send(message);
});

module.exports = app;
