// One trader, one side per market.
//
// A trader holding both outcomes is hedged. A matched pair of shares pays $1 whatever happens,
// so only the shares left over say anything about their view. Compare share counts, not dollar
// values: at 16¢ / 84¢ an exactly even position looks lopsided in dollars.
export function netSides(positions) {
  const markets = new Map();
  for (const p of positions) {
    const key = p.conditionId || p.slug || p.title;
    if (!markets.has(key)) markets.set(key, new Map());
    const sides = markets.get(key);
    const seen = sides.get(p.outcome);
    sides.set(p.outcome, seen
      ? { ...seen, shares: seen.shares + p.shares, value: seen.value + p.value }
      : { ...p });
  }

  const net = [];
  for (const sides of markets.values()) {
    const [big, ...rest] = [...sides.values()].sort((a, b) => b.shares - a.shares);
    const left = big.shares - rest.reduce((sum, p) => sum + p.shares, 0);
    // Close to even on both sides counts as no view at all
    if (!(big.shares > 0) || left <= big.shares * 0.1) continue;
    const value = Math.round(big.value * (left / big.shares));
    if (value > 100) net.push({ ...big, shares: left, value });
  }
  return net.sort((a, b) => b.value - a.value);
}
