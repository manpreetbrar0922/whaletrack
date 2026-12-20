import { polyFetch } from './_poly.js';
// Vercel serverless function — fetches recent whale activity (server-side, no CORS)
export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET');
  res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=600');

  const KNOWN_NAMES = {
    '0x91e8a6edec03e7a81c88621123ebd041cb5ef1ab': 'somalianKing',
    '0xd9eee545c64c3f5c3acc088259289677858a89a4': 'somalianKing #2',
    '0xeccf1ecfcf3ffe049d48f60b4697ca91e8256603': 'Whale #3',
    '0x5268527977f700f9bf9b6d5cd843859e4e70135d': 'HomeRunHazard',
    '0x5dab5ed9691fab220535891d9c7f5c28eed322e1': 'Weaseloftheweek',
    '0x4bff30af91642dc7d2b19a8664378fe55c45fc26': 'Sassy-Bucket',
  };

  const POLY_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Origin':  'https://polymarket.com',
    'Referer': 'https://polymarket.com/',
  };

  try {
    // Get top whale addresses from leaderboard
    const lbRes = await polyFetch('https://data-api.polymarket.com/v2/leaderboard?limit=50', { headers: POLY_HEADERS });
    const lbJson = lbRes.ok ? await lbRes.json() : {};
    const leaderboard = Array.isArray(lbJson) ? lbJson : (lbJson.data || []);

    const addresses = [];
    const seen = new Set();

    for (const t of leaderboard.slice(0, 30)) {
      const addr = (t.user_id || t.proxyWallet || '').toLowerCase();
      if (addr && !seen.has(addr)) { seen.add(addr); addresses.push(t.user_id || t.proxyWallet); }
    }
    for (const addr of Object.keys(KNOWN_NAMES)) {
      if (!seen.has(addr.toLowerCase())) { seen.add(addr.toLowerCase()); addresses.push(addr); }
    }

    // Fetch recent activity for each whale in parallel
    const results = await Promise.allSettled(
      addresses.map(addr =>
        polyFetch(`https://data-api.polymarket.com/v2/activity?user=${addr}&limit=20`)
          .then(r => r.ok ? r.json() : {})
          .then(j => Array.isArray(j) ? j : (j.data || []))
          .catch(() => [])
      )
    );

    // Flatten, enrich with known names, sort by timestamp
    const all = [];
    for (const r of results) {
      if (r.status !== 'fulfilled') continue;
      for (const t of (Array.isArray(r.value) ? r.value : [])) {
        // v2 API uses snake_case; fall back to camelCase for forward compat
        const addr = (t.proxy_wallet || t.proxyWallet || '').toLowerCase();
        // Derive outcome if missing: outcome_index 0 = Yes, 1 = No for binary markets
        let outcome = t.outcome || '';
        const outcomeIndex = t.outcome_index ?? t.outcomeIndex;
        if (!outcome && outcomeIndex !== undefined && outcomeIndex !== null) {
          outcome = outcomeIndex === 0 ? 'Yes' : outcomeIndex === 1 ? 'No' : '';
        }
        if (!outcome) outcome = '—';

        const rawName = t.name || t.pseudonym || '';
        const safeName = (rawName && !/^0x[0-9a-fA-F]{8}/i.test(rawName) && rawName.length <= 42) ? rawName.replace(/[<>"'`\\]/g, '') : null;
        all.push({
          whale:     KNOWN_NAMES[addr] || safeName || addr.slice(0,6) + '…' + addr.slice(-4),
          address:   t.proxy_wallet || t.proxyWallet || '',
          side:      t.side || 'BUY',
          outcome,
          usdcSize:  Math.round(parseFloat(t.usdc_size || t.usdcSize || 0)),
          size:      parseFloat(t.size || 0),
          price:     parseFloat(t.price || 0),
          title:     t.title || 'Unknown Market',
          slug:      t.event_slug || t.eventSlug || t.slug || '',
          timestamp: t.timestamp || 0,
        });
      }
    }

    const nowMs  = Date.now();
    const nowSec = Math.floor(nowMs / 1000);

    const MONTH_NUM = {
      january:1, february:2, march:3, april:4, may:5, june:6,
      july:7, august:8, september:9, october:10, november:11, december:12,
      jan:1, feb:2, mar:3, apr:4, jun:6, jul:7, aug:8, sep:9, oct:10, nov:11, dec:12,
    };

    // Returns true if the slug or title explicitly mentions a PAST date,
    // meaning the market has already resolved.
    // Only triggers when we find a specific past date — never false-positives on future dates.
    function marketLikelyResolved(slug, title) {
      const nowUtc = new Date(nowMs);
      const nowYear = nowUtc.getUTCFullYear();

      // 1. YYYY-MM-DD in slug (sports: "phi-int-2026-08-01")
      const slugDateMatch = (slug || '').match(/(\d{4}-\d{2}-\d{2})/);
      if (slugDateMatch) {
        const d = new Date(slugDateMatch[1] + 'T23:59:00Z');
        // More than 12 hours in the past → resolved
        if (nowMs - d.getTime() > 12 * 3600 * 1000) return true;
      }

      // 2. "Month Day" in title (crypto: "on July 17?", "above $68K on July 15")
      // Only match if we also find the year OR the current-year date is already past.
      // Do NOT fall back to previous year — that causes false positives on future months.
      const titleDateMatch = (title || '').match(
        /\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)\s+(\d{1,2})\b/i
      );
      if (titleDateMatch) {
        const mon = MONTH_NUM[(titleDateMatch[1] || '').toLowerCase()];
        const day = parseInt(titleDateMatch[2], 10);
        if (mon && day >= 1 && day <= 31) {
          // Assume current year — only filter if CURRENT YEAR date is in the past
          const d = new Date(Date.UTC(nowYear, mon - 1, day, 23, 59, 0));
          if (d < nowUtc && nowMs - d.getTime() > 12 * 3600 * 1000) return true;
          // If the current-year date is in the future, the market is still open → keep
        }
      }

      return false;
    }

    // Drop trades older than 30 days (absolute backstop — no one wants month-old alerts)
    const THIRTY_DAYS_SEC = 30 * 24 * 3600;

    const filtered = all.filter(t => {
      if (!t.title || t.title === 'Unknown Market' || t.price <= 0) return false;
      if (t.timestamp && nowSec - t.timestamp > THIRTY_DAYS_SEC)    return false;
      if (marketLikelyResolved(t.slug, t.title))                     return false;
      return true;
    });

    // Sort by most recent
    filtered.sort((a, b) => b.timestamp - a.timestamp);

    // Return top 40 most recent trades
    res.status(200).json(filtered.slice(0, 40));
  } catch (e) {
    res.status(200).json([]);
  }
}
