import { sideOf, isUndecided } from './_sides.js';
import { netSides } from './_net.js';
import { polySession } from './_poly.js';
// Vercel serverless function — whale positions grouped by politics market
export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET');
  const poly = polySession();

  // Safe substring matches (won't produce false positives)
  const POLITICS_PARTIAL = [
    'election', 'president', 'presidential', 'senate', 'congress',
    'republican', 'democrat', 'gop', 'dnc', 'rnc',
    'trump', 'biden', 'harris', 'vance', 'desantis', 'newsom',
    'federal reserve', 'fed rate', 'interest rate', 'fomc',
    'inflation', 'recession', 'rate cut', 'rate hike',
    'supreme court', 'impeach', 'cabinet', 'white house',
    'midterm', 'primary', 'ballot', 'popular vote', 'electoral',
    'nato', 'ukraine', 'russia', 'china', 'taiwan',
    'tariff', 'sanctions', 'legislation', 'bill passes',
    'fda', 'regulation', 'executive order',
    'g7', 'g20', 'un vote', 'geopolitics', 'geopolitical', 'chinese', 'ukrainian',
    '2026 election', '2028 election', '2028 president',
    'win the white house', 'win the presidency',
    'governor', 'mayor', 'chancellor', 'prime minister',
  ];

  // Word-boundary matches only (avoid false positives like 'sec' → 'second', 'gdp' → substring)
  const POLITICS_EXACT = ['sec', 'fda', 'gdp', 'gop', 'rnc', 'dnc'];

  function isPolitics(title) {
    const t = (title || '').toLowerCase();
    // Whole words only: "advance" is not "vance" and "Senators" is not "nato"
    return [...POLITICS_PARTIAL, ...POLITICS_EXACT].some(k =>
      new RegExp(`\\b${k}(?:s|n|ns|al|ship)?\\b`).test(t));
  }

  const knownNames = {
    '0x91e8a6edec03e7a81c88621123ebd041cb5ef1ab': 'somalianKing',
    '0xd9eee545c64c3f5c3acc088259289677858a89a4': 'somalianKing #2',
    '0xeccf1ecfcf3ffe049d48f60b4697ca91e8256603': 'Whale #3',
  };

  function addrShort(addr) {
    return addr ? addr.slice(0, 6) + '…' + addr.slice(-4) : '';
  }

  function sanitizeName(raw) {
    if (!raw) return null;
    if (/^0x[0-9a-fA-F]{8}/i.test(raw)) return null;
    if (raw.length > 42) return null;
    return raw.replace(/[<>"'`\\]/g, '') || null;
  }

  let leaderboard = [];
  try {
    const r = await poly.fetch('https://data-api.polymarket.com/v2/leaderboard?limit=50');
    if (r.ok) { const j = await r.json(); leaderboard = Array.isArray(j) ? j : (j.data || []); }
  } catch (e) {}

  const seen = new Set();
  const whales = [];

  for (const t of leaderboard.slice(0, 30)) {
    const addr = (t.user_id || t.proxyWallet || '').toLowerCase();
    if (!addr || seen.has(addr)) continue;
    seen.add(addr);
    whales.push({
      address: t.user_id || t.proxyWallet || addr,
      name: knownNames[addr] || sanitizeName(t.user_name || t.userName) || sanitizeName(t.x_username || t.xUsername) || addrShort(t.user_id || t.proxyWallet),
    });
  }

  for (const [addr, name] of Object.entries(knownNames)) {
    if (!seen.has(addr)) { seen.add(addr); whales.push({ address: addr, name }); }
  }

  const marketMap = {};
  await Promise.all(whales.map(async whale => {
    try {
      const r = await poly.fetch(`https://data-api.polymarket.com/v2/positions?user=${whale.address}&sizeThreshold=0&limit=200&sortBy=current_value&sortDirection=DESC`);
      if (!r.ok) return;
      const body = await r.json();
      const raw = Array.isArray(body) ? body : (body.data || []);
      // one net side per trader per market: a matched pair of shares is not an opinion
      const positions = netSides(raw.filter(p => p.redeemable !== true).map(p => ({ ...p,
        conditionId: p.condition_id, shares: parseFloat(p.current_size || 0), value: parseFloat(p.current_value || 0) })));
      for (const p of positions) {
        const title = p.title || p.market || '';
        if (!isPolitics(title)) continue;
        const slug = p.event_slug || p.slug || '';   // the page to open on Polymarket
        const key  = p.condition_id || slug || title;
        if (!key) continue;

        if (!marketMap[key]) {
          marketMap[key] = { title, slug, bets: [], yesValue: 0, noValue: 0, totalValue: 0 };
        }
        // Skip resolved/redeemable positions — market has already settled
        if (p.redeemable === true || !isUndecided(p)) continue;
        const value   = p.value;
        if (value <= 0) continue;
        const { outcome, side, sideA, sideB } = sideOf(p);
        marketMap[key].bets.push({ whale: whale.name, outcome, side, value });
        marketMap[key].sideA = sideA;
        marketMap[key].sideB = sideB;
        // yesValue / noValue are the first and second side of the market
        if (side === 0) marketMap[key].yesValue += value;
        else                   marketMap[key].noValue  += value;
        marketMap[key].totalValue += value;
      }
    } catch(e) {}
  }));

  const markets = Object.values(marketMap)
    .filter(m => m.totalValue >= 100)
    .sort((a, b) => b.totalValue - a.totalValue)
    .slice(0, 20);

  poly.send(res, markets, 'politics');
}
