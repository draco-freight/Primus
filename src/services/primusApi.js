// Primus API client: handles login, refresh token, and injects Authorization header.
let accessToken = null;
let expEpochSec = 0; // unix seconds


const baseURL = process.env.PRIMUS_BASE_URL?.replace(/\/$/, '') || '';
const http = axios.create({ baseURL, timeout: Number(process.env.HTTP_TIMEOUT_MS || 20000) });


function isExpiringSoon() {
if (!expEpochSec) return true;
const now = Math.floor(Date.now() / 1000);
return expEpochSec - now < 60; // refresh if < 60s left
}


async function login() {
const username = process.env.PRIMUS_USERNAME;
const password = process.env.PRIMUS_PASSWORD;
if (!username || !password || !baseURL) throw new Error('PRIMUS creds/base URL not set');
const { data } = await axios.post(`${baseURL}/api/v1/login`, { username, password }, {
headers: { 'Content-Type': 'application/json' },
timeout: Number(process.env.HTTP_TIMEOUT_MS || 20000)
});
accessToken = data?.data?.accessToken;
expEpochSec = Number(data?.data?.exp || 0);
if (!accessToken) throw new Error('Primus login failed: no accessToken');
}


async function refresh() {
if (!accessToken) return login();
const { data } = await axios.post(`${baseURL}/api/v1/refreshtoken`, { token: accessToken }, {
headers: { 'Content-Type': 'application/json' },
timeout: Number(process.env.HTTP_TIMEOUT_MS || 20000)
});
accessToken = data?.data?.accessToken || accessToken;
expEpochSec = Number(data?.data?.exp || expEpochSec);
}


// Request interceptor: ensure token is fresh
http.interceptors.request.use(async (config) => {
if (!accessToken) await login();
else if (isExpiringSoon()) await refresh();
config.headers = config.headers || {};
config.headers.Authorization = `Bearer ${accessToken}`;
return config;
});


// Response interceptor: on 401 try once to refresh + retry
http.interceptors.response.use(
(res) => res,
async (err) => {
const original = err.config || {};
if (err.response?.status === 401 && !original.__retried401) {
original.__retried401 = true;
try {
await refresh();
original.headers = original.headers || {};
original.headers.Authorization = `Bearer ${accessToken}`;
return http.request(original);
} catch (e) {
// fall through
}
}
throw err;
}
);


export function primusClient() {
return http; // use like: primusClient().get('/api/v1/some-endpoint')
}


export async function primusHealthCheck() {
// If Primus has a health/ping endpoint, swap below.
// Otherwise this triggers a login via interceptor and does a cheap call.
await primusClient().get('/');
return true;
}