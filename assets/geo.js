/* WhaleTrack region notice.
   Polymarket does not allow new trades from some places. If a visitor is in one of them,
   we do not send them to the sign-up link (it cannot earn anything and cannot help them).
   List copied from Polymarket's own docs (docs.polymarket.com/api-reference/geoblock), checked 20 Dec 2026.
   It changes over time, so re-check it now and then. If the lookup fails we do nothing. */
(function () {
  // Set to true to hide the referral link from visitors in places where Polymarket is close-only.
  // Turned OFF on 20 Dec 2026 at Manpreet's request: links always work for everyone.
  var ENFORCE = false;
  var COUNTRIES = ('AR AU BY BE BI BR CF CD ET FR DE IQ IT LB LY MM NZ NI KP PL RU SG SO SK SI SS SD TW TH GB US UM VE YE ZW ' +
                   'IR SY CU IE JP NL KR').split(' ');
  var CA_REGIONS = { AB: 'Alberta', BC: 'British Columbia', ON: 'Ontario', QC: 'Quebec' };
  var REF = 'via=manpreet-singh-brar';
  var realOpen = window.open;
  var state = { blocked: false, country: '', region: '', place: '' };

  function isBlocked(g) {
    if (!g || !g.country) return false;
    if (g.country === 'CA') return !!CA_REGIONS[g.region];
    return COUNTRIES.indexOf(g.country) !== -1;
  }
  function placeName(g) {
    if (g.country === 'CA' && CA_REGIONS[g.region]) return CA_REGIONS[g.region] + ', Canada';
    var n; try { n = new Intl.DisplayNames(['en'], { type: 'region' }).of(g.country) || g.country; } catch (e) { n = g.country; }
    return /^(United |Netherlands|Central African|Congo)/.test(n) ? 'the ' + n : n;
  }
  function isRef(u) { return typeof u === 'string' && u.indexOf('polymarket.com') !== -1 && u.indexOf(REF) !== -1; }
  function noRef(u) { return u.replace(/([?&])via=manpreet-singh-brar&?/, '$1').replace(/[?&]$/, ''); }

  function notice(url) {
    if (document.getElementById('wtGeoNotice')) return;
    try { if (window.gtag) gtag('event', 'region_blocked_click', { event_label: state.country + (state.region ? '-' + state.region : '') }); } catch (e) {}
    var wrap = document.createElement('div');
    wrap.id = 'wtGeoNotice';
    wrap.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.75);z-index:100000;display:flex;align-items:center;justify-content:center;padding:16px';
    wrap.innerHTML =
      '<div style="background:#161b22;border:1px solid #30363d;border-radius:14px;max-width:420px;width:100%;padding:24px;color:#e6edf3;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;line-height:1.5">' +
      '<div style="font-size:18px;font-weight:800;margin-bottom:8px">Polymarket is not open for new trades in ' + state.place + '</div>' +
      '<p style="color:#b1bac4;font-size:15px;margin:0 0 14px">So we are not showing you the sign-up link. WhaleTrack is still free here to watch what big traders are doing.</p>' +
      '<p style="color:#8b949e;font-size:13px;margin:0 0 16px">Please do not use a VPN to get around this. It breaks Polymarket\'s rules and can put your account at risk.</p>' +
      '<div style="display:flex;gap:10px;flex-wrap:wrap">' +
      '<button id="wtGeoClose" style="background:#238636;color:#fff;border:0;border-radius:8px;padding:10px 18px;font-weight:700;cursor:pointer">OK</button>' +
      (url ? '<button id="wtGeoView" style="background:#21262d;color:#e6edf3;border:1px solid #30363d;border-radius:8px;padding:10px 18px;cursor:pointer">Open Polymarket without our link</button>' : '') +
      '</div></div>';
    document.body.appendChild(wrap);
    document.getElementById('wtGeoClose').onclick = function () { wrap.remove(); };
    wrap.addEventListener('click', function (e) { if (e.target === wrap) wrap.remove(); });
    var v = document.getElementById('wtGeoView');
    if (v) v.onclick = function () { realOpen.call(window, noRef(url), '_blank', 'noopener'); wrap.remove(); };
  }

  if (!ENFORCE) { window.WT_GEO = state; state.notice = notice; window.WT_GEO_READY = Promise.resolve(state); return; }

  // Every "open Polymarket with our link" goes through here
  window.open = function (u) {
    if (state.blocked && isRef(String(u || ''))) { notice(String(u)); return null; }
    return realOpen.apply(window, arguments);
  };
  document.addEventListener('click', function (e) {
    if (!state.blocked) return;
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (a && isRef(a.href)) { e.preventDefault(); e.stopPropagation(); notice(a.href); }
  }, true);

  window.WT_GEO = state;
  state.notice = notice;
  window.WT_GEO_READY = fetch('/api/geo', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (g) {
    state.country = g.country || ''; state.region = g.region || '';
    state.blocked = isBlocked(g); state.place = placeName(g);
    if (state.blocked) {
      var b = document.getElementById('geoBanner');
      if (b) { b.style.display = 'block'; b.textContent = 'It looks like you are in ' + state.place + '. Polymarket is not open for new trades there right now, so we are not showing the sign-up link.'; }
    }
    return state;
  }).catch(function () { return state; });
})();
