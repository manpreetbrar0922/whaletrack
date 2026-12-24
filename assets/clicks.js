/* Counts clicks on every referral link (Polymarket and ForeGate) in Google Analytics
   as "referral_click", with the page it was on. It never changes or blocks the link. */
(function () {
  function siteOf(url) {
    if (/^https:\/\/(www\.)?polymarket\.com\/.*via=manpreet-singh-brar/.test(url) || /^https:\/\/poly\.market\/manpreet-singh-brar/.test(url)) return 'polymarket';
    if (/^https:\/\/go\.foregate\.com\//.test(url)) return 'foregate';
    return '';
  }
  function count(e) {
    if (e.type === 'auxclick' && e.button !== 1) return; // only the middle button opens a link
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    var site = a ? siteOf(a.href) : '';
    if (!site || typeof window.gtag !== 'function') return;
    window.gtag('event', 'referral_click', { page: location.pathname, site: site, transport_type: 'beacon' });
  }
  document.addEventListener('click', count, true);
  document.addEventListener('auxclick', count, true);
})();
