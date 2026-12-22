import { sideOf, isUndecided } from './_sides.js';
import { netSides } from './_net.js';
import { polySession } from './_poly.js';
// Which league a market belongs to, from its Polymarket address or its title
export function inLeague(m, league) {
  const slug = m.slug || '', title = m.title || '';
  if (league === 'nfl') return /^(nfl|pro-football)-/.test(slug) || /\bNFL\b/i.test(title);
  if (league === 'nba') return /^(nba|pro-basketball)-/.test(slug) || /\bNBA\b/i.test(title);
  if (league === 'epl') return /^epl-/.test(slug) || (/\bEPL\b|Premier League/i.test(title) && !/Indian/i.test(title));
  return true;
}

// All undecided sports markets the tracked traders hold, biggest first
export async function getSportsMarkets(poly) {

  const SPORTS_KEYWORDS = [
    'nfl', 'nba', 'mlb', 'nhl', 'mls', 'ufc', 'mma', 'fifa',
    'super bowl', 'world cup', 'champions league', 'premier league',
    'world series', 'stanley cup', 'nba finals', 'nfl draft',
    'march madness', 'ncaa', 'basketball', 'baseball', 'soccer',
    'tennis', 'golf', 'boxing', 'formula 1', ' f1 ', 'olympics',
    'wimbledon', 'us open', 'masters', 'pga', 'lebron', 'mahomes',
    'messi', 'ronaldo', 'warriors', 'lakers', 'yankees', 'dodgers',
    'patriots', 'chiefs', 'eagles', 'heat', 'celtics', 'bulls',
    'open championship', 'tour de france', 'copa america',
    'euros', 'euro 2026', 'world cup 2026', 'nba champion',
    'playoffs', 'nba playoffs', 'nfl playoffs',
    // MLB teams
    'cardinals', 'pirates', 'astros', 'padres', 'giants', 'dodgers',
    'braves', 'mets', 'cubs', 'red sox', 'white sox', 'tigers',
    'brewers', 'rangers', 'angels', 'royals', 'mariners', 'orioles',
    // NBA/NFL extra
    'nuggets', 'suns', 'bucks', 'sixers', 'knicks', 'nets',
    'ravens', 'bengals', 'bills', 'cowboys', 'niners', '49ers',
    // Tennis/Golf events
    'australian open', 'french open', 'roland garros', 'national bank open',
    'mubadala', 'atp', 'wta',
  ];

  // Exclude politics/non-sports markets even if they match a keyword
  const POLITICS_KEYWORDS = [
    'president', 'republican', 'democrat', 'nomination', 'senate',
    'congress', 'election', 'vance', 'trump', 'biden', 'harris',
    'governor', 'mayor', 'vote', 'ballot', 'impeach', 'supreme court',
    'fed rate', 'interest rate', 'gdp', 'recession', 'inflation',
    'invade', 'war', 'sanctions', 'nato', 'treaty', 'nuclear',
  ];

  function isSports(title) {
    const t = (title || '').toLowerCase();
    // Exclude politics first
    if (POLITICS_KEYWORDS.some(k => t.includes(k))) return false;
    return SPORTS_KEYWORDS.some(k => t.includes(k));
  }

  const knownNames = {
    '0x91e8a6edec03e7a81c88621123ebd041cb5ef1ab': 'somalianKing',
    '0xd9eee545c64c3f5c3acc088259289677858a89a4': 'somalianKing #2',
    '0xeccf1ecfcf3ffe049d48f60b4697ca91e8256603': 'Whale #3',
    // Sports specialists
    '0x5268527977f700f9bf9b6d5cd843859e4e70135d': 'HomeRunHazard',   // MLB specialist
    '0x5dab5ed9691fab220535891d9c7f5c28eed322e1': 'Weaseloftheweek', // active MLB bettor
    '0x4bff30af91642dc7d2b19a8664378fe55c45fc26': 'Sassy-Bucket',    // active sports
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

  const POLY_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Origin':  'https://polymarket.com',
    'Referer': 'https://polymarket.com/',
  };

  // Today's best and this week's best. "Today" starts again every evening (midnight UTC),
  // and on its own it would drop big bettors in the middle of a game.
  const top = async (period, n) => {
    try {
      const r = await poly.fetch(`https://data-api.polymarket.com/v2/leaderboard?limit=50&time_period=${period}`, { headers: POLY_HEADERS });
      if (!r.ok) return [];
      const j = await r.json();
      return (Array.isArray(j) ? j : (j.data || [])).slice(0, n);
    } catch (e) {
      return [];
    }
  };
  const [today, week] = await Promise.all([top('day', 30), top('week', 20)]);

  const seen = new Set();
  const whales = [];

  for (const t of [...today, ...week]) {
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

  // Fetch positions for each whale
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
        const slug = p.event_slug || p.slug || '';   // the page to open on Polymarket
        if (!isSports(title) && !/^(nfl|nba|epl|mlb|nhl)-/.test(slug)) continue;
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
    .sort((a, b) => b.totalValue - a.totalValue);

  return markets;
}
