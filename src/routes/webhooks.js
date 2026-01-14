import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { verifyPrimusSignature } from '../services/primus.js';
import { withIdempotency } from '../lib/idempotency.js';
import { mapPrimusEventToCW } from '../mappings/statusMap.js';
import { sendCWTrackingEvent, sendCWDoc } from '../services/cargowise.js';
import { retry } from '../lib/retry.js';


const router = Router();


// Example Primus webhook endpoint
router.post('/primus', async (req, res) => {
// 1) Verify signature (if Primus provides an HMAC header)
try {
verifyPrimusSignature(req);
} catch (e) {
req.log.warn({ err: e }, 'Invalid Primus signature');
return res.status(401).json({ error: 'invalid signature' });
}


// 2) Acknowledge fast (webhook-friendly)
res.status(200).json({ received: true });


// 3) Process async (fire-and-forget in this simple MVP)
const event = req.body || {};
const idemKey = `primus:${event.eventId || uuidv4()}`;


await withIdempotency(idemKey, async () => {
const action = mapPrimusEventToCW(event);
if (!action) {
req.log.info({ event }, 'No CW action for this event');
return;
}


if (action.type === 'tracking') {
await retry(async () => sendCWTrackingEvent(action.payload), {
attempts: Number(process.env.RETRY_MAX_ATTEMPTS || 3),
backoffMs: Number(process.env.RETRY_BACKOFF_MS || 1500)
});
}


if (action.type === 'doc') {
await retry(async () => sendCWDoc(action.payload), {
attempts: Number(process.env.RETRY_MAX_ATTEMPTS || 3),
backoffMs: Number(process.env.RETRY_BACKOFF_MS || 1500)
});
}
}, { ttlSec: Number(process.env.IDEMPOTENCY_TTL_SEC || 86400) }).catch(err => {
req.log.error({ err }, 'Failed processing Primus event');
});
});


export default router;