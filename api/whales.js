// Vercel serverless function — fetches Polymarket leaderboard server-side (no CORS issues)

// Wallet stats kept for a few minutes while this server instance stays warm
const recentStats = new Map();
const STATS_TTL = 5 * 60 * 1000;

// What a position cost. Polymarket often reports cost as 0 once a bet is finished,
// so fall back to price paid x shares bought.
function costOf(p) {
  const paid = (parseFloat(p.avg_price) || 0) * (parseFloat(p.total_size) || 0) + (parseFloat(p.entry_fees_usdc) || 0);
  return Math.max(paid, parseFloat(p.total_cost_usdc) || 0, parseFloat(p.entry_cost_usdc) || 0);
}

// Polymarket limits how fast positions can be requested, so wait and retry when told to
async function politeFetch(url, options) {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(url, options);
    if (r.status !== 429 || attempt === 2) return r;
    const wait = Math.min(Number(r.headers?.get('retry-after')) || 3, 5);
    await new Promise(done => setTimeout(done, wait * 1000));
  }
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET');
  res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=3600');

  // Known tracked wallets (may not be in top 50 leaderboard)
  const knownNames = {
    '0x91e8a6edec03e7a81c88621123ebd041cb5ef1ab': 'somalianKing',
    '0xd9eee545c64c3f5c3acc088259289677858a89a4': 'somalianKing #2',
    '0xeccf1ecfcf3ffe049d48f60b4697ca91e8256603': 'Whale #3',
    '0x3dfb153c197d4c19d3b31c1ecd2c7b6860eeabaf': 'Sparkling8899',
    '0xa01c0a5e4f8c1114e95c68ee97694bc95e51766c': 'AbrahamE',
  };

  function addrShort(addr) {
    return addr ? addr.slice(0, 6) + '\u2026' + addr.slice(-4) : '';
  }

  // Read every page of a position list. complete=false means it was too long
  // (or a request failed), so no win rate can be worked out from it.
  async function fetchAll(url, maxPages = 4) {
    const rows = [];
    let cursor = '';
    for (let page = 0; page < maxPages; page++) {
      const r = await politeFetch(url + cursor);
      if (!r.ok) return { rows, complete: false, failed: true };
      const b = await r.json();
      rows.push(...(Array.isArray(b) ? b : (b.data || [])));
      if (!b.pagination?.has_more) return { rows, complete: true };
      cursor = `&cursor=${encodeURIComponent(b.pagination.next_cursor)}`;
    }
    return { rows, complete: false };
  }

  // Fetch win rate, trade count, and top open position
  async function fetchWalletStats(address) {
    const saved = recentStats.get(address.toLowerCase());
    if (saved && Date.now() - saved.time < STATS_TTL) return saved.stats;
    try {
      const BASE = `https://data-api.polymarket.com/v2/positions?user=${address}&limit=500&sizeThreshold=0`;

      // Polymarket keeps two lists. The default one has open bets and unclaimed
      // results (mostly losses). Winnings already claimed are in status=closed,
      // so both are needed for a fair win rate.
      const [current, closed] = await Promise.all([
        fetchAll(`${BASE}&sortBy=current_value&sortDirection=DESC`),
        fetchAll(`${BASE}&status=closed`),
      ]);
      const positions = current.rows;

      const failed = !!(current.failed || closed.failed);
      // Only call a wallet inactive when Polymarket really answered with nothing
      if (!failed && !positions.length && !closed.rows.length) return { winRate: '—', trades: '—', topBet: null, pendingRedeems: 0, realizedPct: null, inactive: true };

      // Skip wallets whose most recent position has an end_date before 2024 — these are
      // ancient/inactive traders (e.g. 2021 Polymarket era) not worth showing to users
      const mostRecent = positions[0];
      const endDate = mostRecent?.end_date || '';
      const endYear = endDate ? parseInt(endDate.slice(0, 4)) : 9999;
      if (endYear < 2024) return { winRate: '—', trades: '—', topBet: null, pendingRedeems: 0, realizedPct: null, inactive: true };

      // A finished bet is won or lost by whether it made or lost money
      const withInvestment = positions.filter(p => costOf(p) > 0);
      const finished = [...withInvestment.filter(p => p.redeemable === true), ...closed.rows];
      const won  = finished.filter(p => parseFloat(p.total_pnl || 0) > 0).length;
      const lost = finished.filter(p => parseFloat(p.total_pnl || 0) < 0).length;
      const total = won + lost;

      const complete = current.complete && closed.complete;
      const winRate = complete && total >= 3 ? Math.round((won / total) * 100) : '—';

      // Top open bet = biggest current_value position that's still active.
      // The list is value-sorted, so the first match is the highest-value open bet.
      // Price filter (0.03–0.97) excludes resolved markets: lost positions sit at ~0¢,
      // won/redeemable sit at ~100¢ — only truly open markets land in this range.
      const open = positions.filter(p => {
        if (p.redeemable !== false) return false;
        if (parseFloat(p.current_value || 0) <= 1) return false;
        const px = parseFloat(p.current_price || 0);
        return px > 0.03 && px < 0.97;
      });
      let topBet = null;
      if (open.length) {
        const top = open[0]; // already sorted by current_value DESC
        // Only use event_slug — market-level slugs and condition_ids give 404 on polymarket.com/event/
        const slug = top.event_slug || null;
        topBet = {
          title:     top.title || null,
          outcome:   top.outcome || null,
          value:     Math.round(parseFloat(top.current_value || 0)),
          slug,
          price:     parseFloat(top.current_price || 0),
          enteredAt: top.first_entry_at || top.last_event_at || null,
        };
      }

      // True P&L: sum profit from won positions not yet cashed out (value > 0)
      const pendingRedeems = Math.round(
        withInvestment
          .filter(p => p.redeemable === true && parseFloat(p.current_value || 0) > 0)
          .reduce((sum, p) => {
            const val  = parseFloat(p.current_value || 0);
            const cost = costOf(p);
            return sum + Math.max(0, val - cost);
          }, 0)
      );

      // Realized % = won (locked-in) value vs open (still riding) value
      const realizedValue = withInvestment
        .filter(p => p.redeemable === true && parseFloat(p.current_value || 0) > 0)
        .reduce((sum, p) => sum + parseFloat(p.current_value || 0), 0);
      const openValue = withInvestment
        .filter(p => p.redeemable === false && parseFloat(p.current_value || 0) > 1)
        .reduce((sum, p) => sum + parseFloat(p.current_value || 0), 0);
      const totalValue = realizedValue + openValue;
      const realizedPct = totalValue > 0 ? Math.round((realizedValue / totalValue) * 100) : null;

      // Finished bets with what they cost and made, for the profile pages and calculator
      const results = !complete ? [] : finished.map(p => ({
        title:   p.title || 'Unknown market',
        outcome: p.outcome || '',
        cost:    costOf(p),
        pnl:     parseFloat(p.total_pnl || 0),
        at:      p.status === 'CLOSED' && p.last_event_at ? p.last_event_at : Date.parse(p.end_date || '') / 1000 || 0,
      }));

      const stats = { winRate, trades: failed ? '—' : withInvestment.length + closed.rows.length, topBet, pendingRedeems, realizedPct, complete, results, failed };
      if (!failed) recentStats.set(address.toLowerCase(), { time: Date.now(), stats });
      return stats;
    } catch (e) {
      return { winRate: '—', trades: '—', topBet: null, pendingRedeems: 0, realizedPct: null, failed: true };
    }
  }

  const POLY_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Origin':  'https://polymarket.com',
    'Referer': 'https://polymarket.com/',
  };

  // Polymarket's own profit figure for one wallet: period is 'day' or 'all'
  async function fetchPnl(address, period) {
    try {
      const r = await politeFetch(`https://data-api.polymarket.com/v2/leaderboard?user=${address}&time_period=${period}`, { headers: POLY_HEADERS });
      const d = r.ok ? (await r.json()).data : null;
      return d ? { pnl: Math.round(parseFloat(d.pnl || 0)), rank: d.rank_pnl || '—', volume: parseFloat(d.volume || 0) } : null;
    } catch (e) {
      return null;
    }
  }

  // Single wallet: /api/whales?address=0x…&days=30
  const one = req.query?.address;
  if (one !== undefined) {
    if (!/^0x[0-9a-fA-F]{40}$/.test(one)) return res.status(400).json({ error: 'Invalid wallet address' });
    const address = one.toLowerCase();
    const [s, day, all] = await Promise.all([fetchWalletStats(address), fetchPnl(address, 'day'), fetchPnl(address, 'all')]);
    const days = Math.min(Math.max(parseInt(req.query.days, 10) || 0, 0), 3650);
    const since = days ? Date.now() / 1000 - days * 86400 : 0;
    return res.status(200).json({
      address,
      winRate:  s.winRate,
      complete: !!s.complete,
      pnlDay:   day?.pnl ?? null,
      pnlAll:   all?.pnl ?? null,
      volume:   all?.volume ?? null,
      results:  (s.results || []).filter(x => x.at >= since && x.at <= Date.now() / 1000),
    });
  }

  let leaderboard = [];
  try {
    const r = await fetch('https://data-api.polymarket.com/v2/leaderboard?limit=50', { headers: POLY_HEADERS });
    if (r.ok) {
      const body = await r.json();
      leaderboard = Array.isArray(body) ? body : (body.data || []);
    }
  } catch (e) {}

  const seen = new Set();
  const whaleBase = [];

  // Top leaderboard traders
  for (const t of leaderboard.slice(0, 30)) {
    const addr = (t.user_id || '').toLowerCase();
    if (!addr || seen.has(addr)) continue;
    seen.add(addr);
    const rawName = (t.user_name || t.x_username || '').replace(/ - \d{3,}$/, '').trim();
    // Reject hex addresses / conditionIds used as display names
    const cleanName = (rawName && !/^0x[0-9a-fA-F]{8}/i.test(rawName) && rawName.length <= 42) ? rawName.replace(/[<>"'`\\]/g, '') : null;
    const displayName = knownNames[addr]
      || cleanName
      || addrShort(t.user_id);
    whaleBase.push({
      name:    displayName,
      address: t.user_id || '',
      pnl:     Math.round(parseFloat(t.pnl || 0)),
      volume:  parseFloat(t.volume || 0),
      rank:    t.rank || '—',
    });
  }

  // Add known wallets not already in leaderboard top
  const knownNotInLb = [];
  for (const [addr, name] of Object.entries(knownNames)) {
    if (seen.has(addr.toLowerCase())) continue;
    const e = leaderboard.find(t =>
      (t.user_id || '').toLowerCase() === addr.toLowerCase()
    );
    whaleBase.push({
      name,
      address: addr,
      pnl:     e ? Math.round(parseFloat(e.pnl || 0)) : null,
      volume:  parseFloat(e?.volume || 0),
      rank:    e?.rank || '—',
    });
    if (!e) knownNotInLb.push(addr.toLowerCase());
  }

  // Fetch individual PNL for known wallets not found in leaderboard
  if (knownNotInLb.length) {
    const pnlFetches = await Promise.allSettled(
      knownNotInLb.map(addr =>
        fetch(`https://data-api.polymarket.com/v2/leaderboard?user=${addr}`, { headers: POLY_HEADERS })
          .then(r => r.ok ? r.json() : null)
          .catch(() => null)
      )
    );
    pnlFetches.forEach((result, i) => {
      if (result.status !== 'fulfilled' || !result.value) return;
      const data = result.value.data;
      if (!data) return;
      const pnl = parseFloat(data.pnl || 0);
      const rank = data.rank_pnl || '—';
      const addr = knownNotInLb[i];
      const whale = whaleBase.find(w => w.address.toLowerCase() === addr);
      if (whale) {
        whale.pnl  = Math.round(pnl);
        whale.rank = rank;
      }
    });
  }

  // ?quick=1: just names and profit, ready in about a second. The home page shows
  // this while the full answer (win rates, open bets) is still being worked out.
  if (req.query?.quick) {
    res.setHeader('Cache-Control', leaderboard.length ? 's-maxage=60, stale-while-revalidate=300' : 's-maxage=20');
    return res.status(200).json(whaleBase
      .filter(w => !knownNotInLb.includes(w.address.toLowerCase()))
      .map(w => ({ ...w, winRate: '—', trades: '—', topBet: null, pendingRedeems: 0, realizedPct: null, pnlAll: null, loading: true })));
  }

  // Fetch win rate + trade count for all whales in parallel
  const stats = new Array(whaleBase.length);
  const allTime = new Array(whaleBase.length);
  let next = 0;
  await Promise.all(Array.from({ length: 12 }, async () => {
    while (next < whaleBase.length) {
      const i = next++;
      const address = whaleBase[i].address;
      [stats[i], allTime[i]] = await Promise.all([fetchWalletStats(address), fetchPnl(address, 'all')]);
    }
  }));
  // Don't keep a patchy answer for long
  if (!leaderboard.length || stats.some(s => s.failed)) res.setHeader('Cache-Control', 's-maxage=20');

  // Filter out inactive wallets (last trade before 2024) — they show dead links and old data
  const whales = whaleBase
    .map((w, i) => ({
      ...w,
      winRate:        stats[i].winRate,
      trades:         stats[i].trades,
      topBet:         stats[i].topBet,
      pendingRedeems: stats[i].pendingRedeems || 0,
      realizedPct:    stats[i].realizedPct,
      // pnl is the last day's profit, pnlAll the all-time figure
      pnlAll:         allTime[i]?.pnl ?? null,
      _inactive: stats[i].inactive,
    }))
    .filter(w => !w._inactive)
    .map(({ _inactive, ...w }) => w);

  res.status(200).json(whales);
}
