export async function retry(fn, { attempts = 3, backoffMs = 1000 } = {}) {
let lastErr;
for (let i = 1; i <= attempts; i++) {
try { return await fn(); } catch (e) {
lastErr = e;
if (i < attempts) await new Promise(r => setTimeout(r, backoffMs * i));
}
}
throw lastErr;
}