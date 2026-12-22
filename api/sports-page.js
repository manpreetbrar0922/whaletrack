// Sends /sports and the league pages with today's bets already in the HTML,
// so search engines see them. The page's own script refreshes them afterwards.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { polySession } from './_poly.js';
import { getSportsMarkets, inLeague } from './_sports.js';

const PAGES = {
  '':  { path: '/sports', label: 'All sports' },
  nfl: { path: '/sports/nfl', label: 'NFL',
         title: 'NFL Whale Bets Today: Where the Big Polymarket Money Is | WhaleTrack',
         desc: 'See which side the biggest Polymarket traders have money on for NFL games and the season. Updated through the day.',
         h1: 'NFL whale bets today',
         intro: 'Which teams have the most money from top Polymarket traders, on this week\'s NFL games and on the season. Money is not a promise: big traders lose too.' },
  nba: { path: '/sports/nba', label: 'NBA',
         title: 'NBA Whale Bets Today: Where the Big Polymarket Money Is | WhaleTrack',
         desc: 'See which side the biggest Polymarket traders have money on for tonight\'s NBA games. Updated through the day.',
         h1: 'NBA whale bets today',
         intro: 'Where top Polymarket traders have money on tonight\'s NBA games and the season. Money is not a promise: big traders lose too.' },
  epl: { path: '/sports/premier-league', label: 'Premier League',
         title: 'Premier League Whale Bets: Where the Big Polymarket Money Is | WhaleTrack',
         desc: 'See what the biggest Polymarket traders hold on Premier League matches and the title race. Updated through the day.',
         h1: 'Premier League whale bets',
         intro: 'What top Polymarket traders hold on Premier League matches and the title race. Money is not a promise: big traders lose too.' },
};

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const usd = n => n >= 1e6 ? '$' + (n / 1e6).toFixed(1) + 'M' : n >= 1000 ? '$' + Math.round(n / 1000) + 'K' : '$' + Math.round(n);

function card(m) {
  const total = m.totalValue || 0;
  const a = m.sideA || 'Yes', b = m.sideB || 'No';
  const pct = total > 0 ? Math.round((m.yesValue / total) * 100) : 0;
  const whales = new Set((m.bets || []).map(x => x.whale)).size;
  const url = 'https://polymarket.com' + (m.slug && !m.slug.startsWith('0x') ? '/event/' + encodeURIComponent(m.slug) : '') + '?via=manpreet-singh-brar';
  return `<div class="market-card">
    <h3 style="font-size:13px;font-weight:700;margin-bottom:8px;line-height:1.4">${esc(m.title)}</h3>
    <p style="font-size:12px;color:var(--text2);margin-bottom:10px">${whales} whale${whales === 1 ? '' : 's'} · ${usd(total)} at stake · more money on ${esc(m.yesValue >= m.noValue ? a : b)}</p>
    <p style="font-size:12px;margin-bottom:8px"><span style="color:var(--green)">${esc(a)}: ${usd(m.yesValue)} (${pct}%)</span> · <span style="color:var(--red)">${esc(b)}: ${usd(m.noValue)} (${100 - pct}%)</span></p>
    <p style="font-size:11px;color:var(--text2);margin-bottom:12px">${(m.bets || []).map(x => `${esc(x.whale)}: ${esc(x.outcome)} ${usd(x.value)}`).join(' · ')}</p>
    <a href="${url}" target="_blank" rel="noopener sponsored" style="display:block;padding:9px;background:rgba(34,197,94,0.1);border:1px solid rgba(34,197,94,0.3);border-radius:8px;font-size:12px;color:var(--sports);text-align:center;font-weight:700;text-decoration:none">🏆 Copy Bet →</a>
  </div>`;
}

export function render(template, league, markets) {
  const page = PAGES[league];
  let html = template;
  const swap = (find, put) => { html = html.replace(find, () => put); };

  const links = Object.entries(PAGES).map(([k, p]) =>
    `<a href="${p.path}" class="hero-btn-secondary" style="padding:6px 14px;font-size:13px;${k === league ? 'border-color:var(--sports);color:var(--sports)' : ''}">${p.label}</a>`).join('');
  swap('<div class="stat-pills">', `<div class="hero-actions" style="margin-bottom:18px">${links}</div>\n  <div class="stat-pills">`);

  if (league) {
    const url = 'https://whaletrack.app' + page.path;
    swap(/<title>[\s\S]*?<\/title>/, `<title>${esc(page.title)}</title>`);
    swap(/<meta name="description" content="[^"]*"\/>/, `<meta name="description" content="${esc(page.desc)}"/>`);
    swap(/<meta name="keywords" content="[^"]*"\/>/, '');
    swap(/<link rel="canonical" href="[^"]*"\/>/, `<link rel="canonical" href="${url}"/>`);
    swap(/<meta property="og:url" content="[^"]*"\/>/, `<meta property="og:url" content="${url}"/>`);
    swap(/<meta property="og:title" content="[^"]*"\/>/, `<meta property="og:title" content="${esc(page.title)}"/>`);
    swap(/<meta property="og:description" content="[^"]*"\/>/, `<meta property="og:description" content="${esc(page.desc)}"/>`);
    swap(/<meta name="twitter:title" content="[^"]*"\/>/, `<meta name="twitter:title" content="${esc(page.title)}"/>`);
    swap(/<meta name="twitter:description" content="[^"]*"\/>/, `<meta name="twitter:description" content="${esc(page.desc)}"/>`);
    swap(/<script type="application\/ld\+json">[\s\S]*?<\/script>/, '');   // that FAQ belongs to /sports
    swap(/<!-- FAQ Section -->[\s\S]*?<\/section>/, '');
    swap(/<h1>[\s\S]*?<\/h1>/, `<h1>${esc(page.h1)}</h1>`);
    swap(/<p class="hero-sub">[\s\S]*?<\/p>/, `<p class="hero-sub">${esc(page.intro)}</p>`);
  }

  if (markets) {
    const whales = new Set(markets.flatMap(m => (m.bets || []).map(b => b.whale))).size;
    const volume = markets.reduce((t, m) => t + (m.totalValue || 0), 0);
    swap(/<div class="stat-pill" id="heroVolume">[\s\S]*?<\/div>/, `<div class="stat-pill" id="heroVolume">${usd(volume)} <span>in open positions</span></div>`);
    swap(/<div class="stat-pill" id="heroMarkets">[\s\S]*?<\/div>/, `<div class="stat-pill" id="heroMarkets">${markets.length} <span>markets tracked</span></div>`);
    swap(/<div class="stat-pill" id="heroWhales">[\s\S]*?<\/div>/, `<div class="stat-pill" id="heroWhales">${whales} <span>whale wallets</span></div>`);
    swap(/<span class="badge" id="marketsBadge">[\s\S]*?<\/span>/, `<span class="badge" id="marketsBadge">${markets.length} market${markets.length === 1 ? '' : 's'}</span>`);
    swap(/<div class="loading"><div class="spinner"><\/div>Scanning whale sports positions\.\.\.<\/div>/,
      markets.length ? markets.map(card).join('\n') : '<div class="empty">No big whale bets here right now. Check back on game day.</div>');
  }

  swap('<script>\nconst AFFILIATE', `<script>window.LEAGUE=${JSON.stringify(league)};window.PRERENDERED=${!!markets};</script>\n<script>\nconst AFFILIATE`);
  return html;
}

export default async function handler(req, res) {
  const league = ['nfl', 'nba', 'epl'].includes(req.query?.league) ? req.query.league : '';
  const template = readFileSync(join(process.cwd(), 'sports.html'), 'utf8');
  const poly = polySession();
  let markets = null, timer;
  try {
    // never keep a visitor waiting: after 8 seconds send the page and let it load itself
    markets = await Promise.race([
      getSportsMarkets(poly),
      new Promise(done => { timer = setTimeout(done, 8000, null); }),
    ]);
  } catch (e) {}
  clearTimeout(timer);
  if (markets) markets = markets.filter(m => inLeague(m, league)).slice(0, 20);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', markets && markets.length && !poly.failed
    ? 's-maxage=300, stale-while-revalidate=86400'
    : 's-maxage=30, stale-while-revalidate=60');
  // an empty list may only mean Polymarket was busy, so let the page ask again itself
  res.status(200).send(render(template, league, markets && markets.length ? markets : null));
}
