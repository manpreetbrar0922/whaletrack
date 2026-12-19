// Vercel serverless function — fetches open positions for a wallet (server-side, no CORS)
export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET');
  res.setHeader('Cache-Control', 's-maxage=30, stale-while-revalidate=60');

  const { address } = req.query;
  if (!address) {
    res.status(400).json({ error: 'address required' });
    return;
  }

  try {
    const r = await fetch(
      `https://data-api.polymarket.com/v2/positions?user=${address}&sizeThreshold=.01&limit=50&sortBy=current_value&sortDirection=DESC`
    );
    if (!r.ok) {
      res.status(200).json([]);
      return;
    }
    const body = await r.json();
    const clean = v => typeof v === 'string' ? v.replace(/[<>"'`\\]/g, '') : v;
    const raw = (Array.isArray(body) ? body : (body.data || []))
      .map(p => ({ ...p, title: clean(p.title), outcome: clean(p.outcome), event_slug: clean(p.event_slug), slug: clean(p.slug) }));

    // Only return positions that are still open (redeemable=false).
    // redeemable=true = already cashed out → shows as $0 rows, useless to user.
    // If wallet has redeemed everything, fall back to last 20 for history view.
    const open = raw.filter(p => p.redeemable === false);
    const result = open.length > 0 ? open : raw.slice(0, 20);
    res.status(200).json(result);
  } catch (e) {
    res.status(200).json([]);
  }
}
