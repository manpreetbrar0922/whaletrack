// Shared by the market pages. A market has two sides, and they are not always
// Yes and No: it can be two teams, or Over and Under.
const clean = v => String(v || '').replace(/[<>"'`\\]/g, '');

export function sideOf(p) {
  const side = Number(p.outcome_index) === 1 ? 1 : 0;
  const outcome = clean(p.outcome) || '?';
  const other = clean(p.opposite_outcome) || (outcome === 'Yes' ? 'No' : outcome === 'No' ? 'Yes' : 'Other side');
  return { outcome, side, sideA: side === 0 ? outcome : other, sideB: side === 1 ? outcome : other };
}

// A price of 0 or 100 cents means the result is already in
export function isUndecided(p) {
  const price = parseFloat(p.current_price);
  return !(price >= 0.995 || price <= 0.005);
}
