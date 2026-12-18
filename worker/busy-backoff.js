// Capped exponential backoff for a busy model service.
//
// This is the second line of defence, not the first: live Ask jobs are
// queued in one Durable Object first, so this Worker only ever runs one
// whole-corpus pass at a time. A busy response can still arrive because
// other apps and passes share the same organisation-wide limit. When it
// does, the job stays saved and is tried again after this delay instead
// of being handed back to the reader as an error.
//
// Defaults: 20s, 40s, 80s, 160s, then 5 minutes at most per wait, each
// wait jittered by up to 20% either way (never above the 5-minute cap),
// at most 8 retries, and at most 30 minutes of busy-waiting in total.
// A Retry-After from the service is honoured as a floor even when it is
// longer than the per-wait cap; if honouring it would pass the total
// wait budget, the caller ends the job with a plain try-later message
// rather than retrying early.
export const BUSY_BASE_MS = 20 * 1000;
export const BUSY_CAP_MS = 5 * 60 * 1000;
export const BUSY_MAX_WAIT_MS = 30 * 60 * 1000;
export const BUSY_MAX_RETRIES = 8;

const positive = (v, fallback) => (Number.isFinite(v) && v > 0 ? v : fallback);

// attempt is 0 for the first busy response. random is injectable so the
// jitter bounds can be tested exactly; it must return [0, 1).
export function busyDelayMs({ attempt = 0, retryAfterMs = null,
                              baseMs = BUSY_BASE_MS, capMs = BUSY_CAP_MS,
                              random = Math.random } = {}) {
  const base = positive(baseMs, BUSY_BASE_MS);
  const cap = positive(capMs, BUSY_CAP_MS);
  const n = Math.max(0, Math.floor(Number.isFinite(attempt) ? attempt : 0));
  const jitter = 0.8 + 0.4 * Math.min(0.999999, Math.max(0, random())); // 0.8x .. ~1.2x
  let delay = Math.min(cap, Math.min(cap, base * 2 ** n) * jitter);
  if (Number.isFinite(retryAfterMs) && retryAfterMs > 0) {
    // Honour Retry-After as a floor, plus up to 5s of spread so separate
    // apps told to come back at the same moment do not all land together.
    delay = Math.max(delay, retryAfterMs + Math.floor(random() * 5000));
  }
  return Math.round(delay);
}

// Retry-After may be seconds or an HTTP date. Returns milliseconds from
// now, or null when the header is absent or unusable.
export function retryAfterMs(header, now = Date.now()) {
  if (!header) return null;
  const t = String(header).trim();
  if (/^\d+$/.test(t)) return parseInt(t, 10) * 1000;
  const at = Date.parse(t);
  return Number.isFinite(at) && at > now ? at - now : null;
}
