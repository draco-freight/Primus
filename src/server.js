// server.js
import express from 'express';
import dotenv from 'dotenv';
// Load .config.env if present, else .env
dotenv.config({ path: '.config.env' });
if (!process.env.PORT) dotenv.config(); // fallback to .env

import pino from 'pino';
import pinoHttp from 'pino-http';
import webhookRoutes from './routes/webhooks.js';

const app = express();
const logger = pino({ level: process.env.NODE_ENV === 'production' ? 'info' : 'debug' });

app.use(pinoHttp({ logger }));
app.use(express.json({ limit: '5mb' }));

// =======================
// Primus quick client (inline)
// =======================
const PRIMUS_BASE_URL = (process.env.PRIMUS_BASE_URL || 'https://sandbox-api.shipprimus.com').replace(/\/+$/, '');
const PRIMUS_USERNAME = process.env.PRIMUS_USERNAME || '';
const PRIMUS_PASSWORD = process.env.PRIMUS_PASSWORD || '';
const PRIMUS_TEST_PATH = process.env.PRIMUS_TEST_PATH || '/api/v1/me'; // change if needed

let primusToken = null;      // Bearer token string
let primusExpEpoch = 0;      // seconds since epoch

function joinUrl(base, path) {
  const b = base.replace(/\/+$/, '');
  const p = path.startsWith('/') ? path : `/${path}`;
  return `${b}${p}`;
}

function epochToISO(epoch) {
  if (!epoch || Number.isNaN(Number(epoch))) return null;
  const ms = Number(epoch) < 2e10 ? Number(epoch) * 1000 : Number(epoch);
  return new Date(ms).toISOString();
}

async function jsonFetch(url, { method = 'GET', headers = {}, body } = {}) {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body ? JSON.stringify(body) : undefined
  });

  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : null; }
  catch { data = text; }

  if (!res.ok) {
    const msg =
      (data && data.error && data.error.message) ||
      (data && data.message) ||
      res.statusText;
    const err = new Error(`HTTP ${res.status} ${msg}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return { status: res.status, data };
}

function tokenExpiringSoon() {
  if (!primusExpEpoch) return true;
  const now = Math.floor(Date.now() / 1000);
  return (primusExpEpoch - now) < 60; // refresh if < 60s remaining
}

async function primusLogin(overrides = {}) {
  const base = (overrides.base || PRIMUS_BASE_URL || '').replace(/\/+$/, '');
  const u = (overrides.user || PRIMUS_USERNAME || '').trim();
  const p = (overrides.pass || PRIMUS_PASSWORD || '').trim();

  if (!base) throw new Error('PRIMUS_BASE_URL/base is not set');
  if (!u || !p) throw new Error('username/password not provided');

  const url = joinUrl(base, '/api/v1/login');
  console.log('[Primus] login →', url, 'as', u);

  const { data } = await jsonFetch(url, {
    method: 'POST',
    headers: { Accept: 'application/json' },
    body: { username: u, password: p }
  });

  const token = data?.data?.accessToken;
  const exp = Number(data?.data?.exp || 0);
  if (!token) throw new Error('Primus login did not return accessToken');

  primusToken = token;
  primusExpEpoch = exp;
  return { accessToken: token, exp, expISO: epochToISO(exp), base };
}

async function primusRefresh() {
  if (!primusToken) return primusLogin();
  const url = joinUrl(PRIMUS_BASE_URL, '/api/v1/refreshtoken');
  const { data } = await jsonFetch(url, {
    method: 'POST',
    body: { token: primusToken }
  });
  primusToken = data?.data?.accessToken || primusToken;
  primusExpEpoch = Number(data?.data?.exp || primusExpEpoch);
  return { accessToken: primusToken, exp: primusExpEpoch, expISO: epochToISO(primusExpEpoch) };
}

async function primusAuthedGet(path) {
  if (!primusToken) await primusLogin();
  else if (tokenExpiringSoon()) await primusRefresh();

  const url = joinUrl(PRIMUS_BASE_URL, path);
  try {
    const res = await jsonFetch(url, { headers: { Authorization: `Bearer ${primusToken}` } });
    return res;
  } catch (err) {
    if (err.status === 401) {
      await primusRefresh();
      return await jsonFetch(url, { headers: { Authorization: `Bearer ${primusToken}` } });
    }
    throw err;
  }
}

app.get('/health', (req, res) => res.json({ ok: true, ts: new Date().toISOString() }));

app.post('/primus/login', async (req, res) => {
  try {
    const base = (req.body.base || 'https://sandbox-api.shipprimus.com').replace(/\/+$/,'');
    const user = String(req.body.user || '').trim();
    const pass = String(req.body.pass || '').trim();
    const { accessToken, exp, expISO } = await primusLogin({ user, pass, base });
    res.json({ ok: true, base, tokenPreview: accessToken.slice(0, 32) + '…', exp, expISO });
  } catch (err) {
    res.status(err.status || 500).json({ ok: false, error: err.message, details: err.data ?? null });
  }
});


app.get('/primus/ping', async (req, res) => {
  const path = typeof req.query.path === 'string' ? req.query.path : PRIMUS_TEST_PATH;
  try {
    const { status, data } = await primusAuthedGet(path);
    res.status(200).json({ ok: true, upstreamStatus: status, path, data });
  } catch (err) {
    req.log?.error({ err, path }, 'Primus GET failed');
    res.status(err.status || 500).json({ ok: false, path, error: err.message, details: err.data });
  }
});

app.get('/primus/qbo/customers', async (req, res) => {
  try {
    const name = typeof req.query.name === 'string' ? req.query.name : undefined;
    const basePath = '/api/v1/quickbooks/customers';
    const path = name ? `${basePath}?name=${encodeURIComponent(name)}` : basePath;

    const { status, data } = await primusAuthedGet(path);
    res.status(200).json({ ok: true, upstreamStatus: status, path, data });
  } catch (err) {
    req.log?.error({ err }, 'Primus QBO customers failed');
    res.status(err.status || 500).json({ ok: false, error: err.message, details: err.data });
  }
});

app.get('/primus/refreshtoken', async (req, res) => {
  try {
    if (!primusToken) await primusLogin(); // ensure we have a token first
    const { accessToken, exp, expISO } = await primusRefresh();
    res.json({
      ok: true,
      tokenPreview: accessToken.slice(0, 32) + '…',
      exp,
      expISO
    });
  } catch (err) {
    req.log?.error({ err }, 'Primus refresh failed');
    res.status(err.status || 500).json({ ok: false, error: err.message, details: err.data });
  }
});

app.get('/primus/qbo/customers', async (req, res) => {
  try {
    const name = typeof req.query.name === 'string' ? req.query.name : undefined;

    // Build upstream path with optional ?name=
    const basePath = '/api/v1/quickbooks/customers';
    const path = name ? `${basePath}?name=${encodeURIComponent(name)}` : basePath;

    const { status, data } = await primusAuthedGet(path);
    res.status(200).json({
      ok: true,
      upstreamStatus: status,
      path,
      data
    });
  } catch (err) {
    req.log?.error({ err }, 'Primus QBO customers failed');
    res.status(err.status || 500).json({ ok: false, error: err.message, details: err.data });
  }
});

app.get('/primus/token/validate', async (req, res) => {
  try {
    const base = String(req.query.base || PRIMUS_BASE_URL || '').replace(/\/+$/, '');
    const token = String(req.query.token || '').trim();
    if (!base) return res.status(400).json({ ok: false, error: 'Missing base' });
    if (!token) return res.status(400).json({ ok: false, error: 'Missing token' });

    const url = joinUrl(base, '/api/v1/me');
    const { status, data } = await jsonFetch(url, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
    });
    res.status(200).json({ ok: true, upstreamStatus: status, base, url, data });
  } catch (err) {
    res.status(err.status || 500).json({
      ok: false,
      error: err.message,
      details: err.data ?? null
    });
  }
});

// ✅ Call QBO customers directly with a provided token (no GET body; query params pass-through)
// GET /primus/direct/customers?token=eyJ...&name=Acme&base=https://sandbox-api.shipprimus.com
app.get('/primus/direct/customers', async (req, res) => {
  try {
    const base = String(req.query.base || PRIMUS_BASE_URL || '').replace(/\/+$/, '');
    const token = String(req.query.token || '').trim();
    if (!base) return res.status(400).json({ ok: false, error: 'Missing base' });
    if (!token) return res.status(400).json({ ok: false, error: 'Missing token' });

    // Build query string excluding sensitive fields
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(req.query)) {
      if (k === 'token' || k === 'base') continue;
      if (typeof v === 'string' && v.trim() !== '') qs.set(k, v.trim());
    }

    const path = `/api/v1/quickbooks/customers${qs.toString() ? `?${qs}` : ''}`;
    const url = joinUrl(base, path);

    const { status, data } = await jsonFetch(url, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
    });
    res.status(200).json({ ok: true, upstreamStatus: status, base, path, data });
  } catch (err) {
    res.status(err.status || 500).json({
      ok: false,
      error: err.message,
      details: err.data ?? null
    });
  }
});


// =======================
// Webhooks
// =======================
app.use('/webhook', webhookRoutes);

app.get('/cw/eadaptor/wsdl', async (req, res) => {
  try {
    const url = process.env.CW_EADAPTOR_URL;
    if (!url) return res.status(400).json({ ok: false, error: 'CW_EADAPTOR_URL not set' });

    const r = await fetch(url, { method: 'GET' });
    const text = await r.text();

    res.status(200).json({
      ok: r.ok,
      status: r.status,
      contentType: r.headers.get('content-type'),
      preview: text.slice(0, 400)
    });
  } catch (err) {
    const msg = err?.message || String(err);
    req.log?.error({ err: msg }, 'CW WSDL fetch failed');
    res.status(500).json({ ok: false, error: msg });
  }
});

app.get('/debug/env/primus', (req, res) => {
  res.json({
    PRIMUS_BASE_URL,
    PRIMUS_USERNAME,
    PRIMUS_PASSWORD_len: (process.env.PRIMUS_PASSWORD || '').length
  });
});

// GET /primus/qbo/customers[?name=...&page=...&pageSize=...]
// Proxies to Primus: GET /api/v1/quickbooks/customers with your Bearer token
app.get('/primus/qbo/customers', async (req, res) => {
  try {
    // Build query string from whatever the client passed
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(req.query)) {
      if (typeof v === 'string' && v.trim() !== '') qs.set(k, v.trim());
    }
    const path = `/api/v1/quickbooks/customers${qs.toString() ? `?${qs}` : ''}`;

    const { status, data } = await primusAuthedGet(path); // uses your login/refresh flow
    res.status(200).json({ ok: true, upstreamStatus: status, path, data });
  } catch (err) {
    req.log?.error({ err }, 'Primus QBO customers failed');
    res.status(err.status || 500).json({
      ok: false,
      error: err.message,
      details: err.data ?? null
    });
  }
});

app.get('/primus/diag/login', async (req, res) => {
  const user = String(req.query.user || '').trim();
  const pass = String(req.query.pass || '').trim();
  if (!user || !pass) return res.status(400).json({ ok: false, error: 'Missing ?user=&pass=' });

  const bases = [
    'https://sandbox-api.shipprimus.com',
    'https://api.shipprimus.com'
  ];

  const results = [];
  for (const base of bases) {
    try {
      const url = `${base.replace(/\/+$/,'')}/api/v1/login`;
      const { status, data } = await jsonFetch(url, {
        method: 'POST',
        headers: { Accept: 'application/json' },
        body: { username: user, password: pass }
      });
      results.push({
        base, ok: true, status,
        tokenPreview: data?.data?.accessToken?.slice(0, 20) + '…' || null,
        exp: data?.data?.exp ?? null
      });
    } catch (err) {
      results.push({
        base, ok: false, status: err.status || null,
        message: err.message,
        apiMessage: err.data?.error?.message || null
      });
    }
  }

  res.json({ ok: true, results });
});




// 404 fallback
app.use((req, res) => res.status(404).json({ error: 'Not found' }));

const port = process.env.PORT || 3000;
app.listen(port, () => logger.info({ port }, 'Primus↔CargoWise backend listening'));