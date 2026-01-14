import crypto from 'crypto';


export function verifyPrimusSignature(req) {
const secret = process.env.WEBHOOK_SECRET;
if (!secret) return; // Skip if not configured


const sigHeader = req.headers['x-primus-signature'];
if (!sigHeader) throw new Error('missing sig header');


const hmac = crypto.createHmac('sha256', secret);
const payload = JSON.stringify(req.body || {});
const expected = 'sha256=' + hmac.update(payload).digest('hex');


if (sigHeader !== expected) throw new Error('bad signature');
}