import { polySession } from './_poly.js';
import { getSportsMarkets, inLeague } from './_sports.js';
// Vercel serverless function — whale positions grouped by sports market
export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET');
  const poly = polySession();
  const league = ['nfl', 'nba', 'epl'].includes(req.query?.league) ? req.query.league : '';
  const markets = (await getSportsMarkets(poly)).filter(m => inLeague(m, league)).slice(0, 20);
  poly.send(res, markets, 'sports' + league);
}
