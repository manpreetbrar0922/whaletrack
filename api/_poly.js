// Polymarket refuses bursts of requests, so queue them and retry when told to wait
const MAX_AT_ONCE = 6;
let running = 0;
const queue = [];

function turn() {
  return new Promise(go => {
    if (running < MAX_AT_ONCE) { running++; go(); }
    else queue.push(go);
  });
}

function release() {
  const next = queue.shift();
  if (next) next();
  else running--;
}

export async function polyFetch(url, options) {
  for (let attempt = 0; ; attempt++) {
    await turn();
    let r;
    try { r = await fetch(url, options); } finally { release(); }
    if (r.status !== 429 || attempt === 3) return r;
    const wait = Math.min(Number(r.headers?.get('retry-after')) || 1 + attempt, 3);
    await new Promise(done => setTimeout(done, wait * 1000 + Math.random() * 500));
  }
}

// Last full answer for each list, kept while the server instance stays warm
const lastGood = new Map();

// For one request: counts failed lookups so an empty or partial list is not cached as the truth
export function polySession() {
  let failed = 0;
  return {
    get failed() { return failed; },
    async fetch(url, options) {
      try {
        const r = await polyFetch(url, options);
        if (!r.ok) failed++;
        return r;
      } catch (e) {
        failed++;
        throw e;
      }
    },
    send(res, list, key) {
      if (!failed) {
        lastGood.set(key, list);
        res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=3600');
        return res.status(200).json(list);
      }
      const older = lastGood.get(key);
      if (older && older.length > list.length) {
        res.setHeader('Cache-Control', 's-maxage=30, stale-while-revalidate=600');
        return res.status(200).json(older);
      }
      if (!list.length) {
        res.setHeader('Cache-Control', 'no-store');
        return res.status(503).json({ error: 'busy' });
      }
      res.setHeader('Cache-Control', 's-maxage=30, stale-while-revalidate=600');
      return res.status(200).json(list);
    },
  };
}
