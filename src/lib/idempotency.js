// Simple in-memory idempotency cache for MVP. Replace with Redis in prod.
const cache = new Map();


export async function withIdempotency(key, fn, { ttlSec = 86400 } = {}) {
const now = Date.now();
const hit = cache.get(key);
if (hit && hit.expiresAt > now) return hit.value; // already processed


const value = await fn();
cache.set(key, { value, expiresAt: now + ttlSec * 1000 });
return value;
}