import { sideOf, isUndecided } from './_sides.js';
import { netSides } from './_net.js';
import { polySession } from './_poly.js';
// Vercel serverless function — whale positions grouped by crypto market
export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET');
  const poly = polySession();

  // Terms that need whole-word matching (avoid false positives like eth→Ethiopia, sol→dissolution)
  const CRYPTO_EXACT = ['btc', 'eth', 'sol', 'xrp', 'ada', 'bnb', 'doge', 'avax', 'matic', 'link', 'nft', 'defi'];
  // Terms safe for substring match
  const CRYPTO_PARTIAL = [
    'bitcoin', 'ethereum', 'solana', 'ripple', 'dogecoin', 'crypto', 'cryptocurrency',
    'coinbase', 'binance', 'altcoin', 'web3', 'stablecoin', 'halving', 'blockchain',
    'hyperliquid', 'hype token', 'cardano', 'avalanche', 'polygon', 'chainlink',
    'uniswap', 'aave', 'shiba', 'litecoin', 'polkadot',
  ];

  function isCrypto(title) {
    const t = (title || '').toLowerCase();
    if (CRYPTO_PARTIAL.some(k => t.includes(k))) return true;
    return CRYPTO_EXACT.some(k => new RegExp(`\\b${k}\\b`).test(t));
  }

  const knownNames = {
    '0x91e8a6edec03e7a81c88621123ebd041cb5ef1ab': 'somalianKing',
    '0xd9eee545c64c3f5c3acc088259289677858a89a4': 'somalianKing #2',
    '0xeccf1ecfcf3ffe049d48f60b4697ca91e8256603': 'Whale #3',
    '0x5268527977f700f9bf9b6d5cd843859e4e70135d': 'HomeRunHazard',
    '0x5dab5ed9691fab220535891d9c7f5c28eed322e1': 'Weaseloftheweek',
    '0x4bff30af91642dc7d2b19a8664378fe55c45fc26': 'Sassy-Bucket',
  };

  function addrShort(addr) {
    return addr ? addr.slice(0, 6) + '…' + addr.slice(-4) : '';
  }

  // Reject hex addresses / conditionId strings as display names
  function sanitizeName(raw) {
    if (!raw) return null;
    if (/^0x[0-9a-fA-F]{8}/i.test(raw)) return null; // looks like address/conditionId
    if (raw.length > 42) return null; // suspiciously long
    return raw.replace(/[<>"'`\\]/g, '') || null;
  }

  // Build whale list (leaderboard top 10 + known wallets)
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
    if (seen.has(addr.toLowerCase())) continue;
    whales.push({ address: addr, name });
  }

  // Fetch open crypto positions for all whales in parallel
  const allResults = await Promise.all(whales.map(async whale => {
    try {
      const r = await poly.fetch(
        `https://data-api.polymarket.com/v2/positions?user=${whale.address}&limit=200&sizeThreshold=0&sortBy=current_value&sortDirection=DESC`
      );
      if (!r.ok) return [];
      const body = await r.json();
      const positions = Array.isArray(body) ? body : (body.data || []);
      if (!positions.length) return [];

      return netSides(positions
        .filter(p => {
          const title = p.title || p.market || p.question || '';
          return isCrypto(title)
            && p.redeemable === false && isUndecided(p)
            && parseFloat(p.current_value || 0) > 50;
        })
        .map(p => ({
          whaleName: whale.name,
          shares: parseFloat(p.current_size || 0),
          whaleAddr: whale.address,
          title: p.title || p.market || p.question || 'Unknown',
          ...sideOf(p),
          value: Math.round(parseFloat(p.current_value || 0)),
          slug: p.event_slug || p.eventSlug || p.slug || p.condition_id || p.conditionId || null,
          conditionId: p.condition_id || p.conditionId || null,
        })));
    } catch (e) { return []; }
  }));

  // Flatten and group by market
  const flat = allResults.flat();
  const marketMap = {};

  for (const pos of flat) {
    const key = pos.conditionId || pos.slug || pos.title;
    if (!marketMap[key]) {
      marketMap[key] = { title: pos.title, slug: pos.slug, bets: [], sideA: pos.sideA, sideB: pos.sideB };
    }
    marketMap[key].bets.push({
      whale: pos.whaleName,
      outcome: pos.outcome, side: pos.side,
      value: pos.value,
    });
  }

  const result = Object.values(marketMap)
    .map(m => {
      const yesValue   = m.bets.filter(b => b.side === 0).reduce((s, b) => s + b.value, 0);
      const noValue    = m.bets.filter(b => b.side === 1).reduce((s, b) => s + b.value, 0);
      const totalValue = m.bets.reduce((s, b) => s + b.value, 0);
      return { ...m, yesValue, noValue, totalValue };
    })
    .sort((a, b) => b.totalValue - a.totalValue);

  poly.send(res, result, 'crypto');
}
