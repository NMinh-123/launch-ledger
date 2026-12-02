// Launch Ledger page: reads window.LEDGER (written by main.ts into ../data.js) and renders four views
// from the URL hash, so every view and filter is linkable: #/board?..., #/p/<slug>, #/live, #/aside, #/method.
(function () {
  'use strict';
  var D = window.LEDGER;
  var app = document.getElementById('app');
  if (!D) return;
  var M = D.model;
  var ROWS = D.rows;
  var BY = {};
  ROWS.forEach(function (r) { BY[r.s] = r; });

  // ---------- formatting ----------
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function usd(n) {
    if (n == null) return '–';
    var a = Math.abs(n);
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(a >= 1e8 ? 0 : 1) + 'M';
    if (a >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'K';
    return '$' + (a >= 10 ? n.toFixed(0) : n.toFixed(2));
  }
  function pct(g) { return g == null ? '<span class="sub">n/a</span>' : '<span class="' + (g >= 0 ? 'up' : 'down') + '">' + (g >= 0 ? '+' : '−') + Math.abs(g).toFixed(1) + '%</span>'; }
  function age(d) { if (d == null) return '<span class="sub">unknown</span>'; if (d < 60) return d + 'd'; if (d < 730) return Math.round(d / 30.44) + ' mo'; return (d / 365.25).toFixed(1) + ' y'; }
  function mult(x) { return '×' + (x >= 10 ? x.toFixed(0) : x >= 1 ? x.toFixed(2) : x.toFixed(3)); }
  var FLAG = { fresh: ['Fresh TVL', 'under 90 days on record'], 'pass-through': ['Pass-through', 'curated TVL counted twice'], family: ['Shared brand', 'value may accrue to an existing token'], 'age-unknown': ['No listing date', 'age imputed: undated records are the oldest'], 'own-dollar': ['Own stablecoin', 'the product is a dollar token that trades'], dollar: ['Dollar issuer', 'part of the value sits in a trading stablecoin'], sibling: ['Sibling products', 'shares a brand with another row'] };
  function conf(bx) { return bx <= M.band_multiple * 1.1 ? ['typical', 'up'] : bx <= M.band_multiple * 1.6 ? ['wide', ''] : ['very wide', 'down']; }
  function tags(r, full) {
    var t = r.w ? '<span class="tag w" title="On the house watchlist (TVL ≥ floor)">WATCHLIST</span>' : '<span class="tag e" title="Below the floor: the early radar">EARLY</span>';
    r.f.forEach(function (f) { if (full || f !== 'age-unknown') t += '<span class="tag ' + (f === 'family' ? 'f' : 'g') + '" title="' + esc(FLAG[f][1]) + '">' + esc(FLAG[f][0]) + '</span>'; });
    return t;
  }

  // band scale shared by the whole board (log)
  var LMIN = Math.log(Math.min.apply(null, ROWS.map(function (r) { return r.lo; })));
  var LMAX = Math.log(Math.max.apply(null, ROWS.map(function (r) { return r.hi; })));
  function pos(v) { return ((Math.log(v) - LMIN) / (LMAX - LMIN) * 100).toFixed(1); }
  function band(r) { return '<div class="band" title="80% band ' + usd(r.lo) + ' – ' + usd(r.hi) + '"><i style="left:' + pos(r.lo) + '%;width:' + (pos(r.hi) - pos(r.lo)).toFixed(1) + '%"></i><b style="left:' + pos(r.v) + '%"></b></div>'; }

  // ---------- routing ----------
  function parse() {
    var h = location.hash.replace(/^#\/?/, '');
    var q = h.indexOf('?');
    var path = (q < 0 ? h : h.slice(0, q)) || 'board';
    var params = {};
    if (q >= 0) h.slice(q + 1).split('&').forEach(function (kv) { var p = kv.split('='); if (p[0]) params[decodeURIComponent(p[0])] = decodeURIComponent(p[1] || ''); });
    return { path: path, params: params };
  }
  var state = { q: '', a: '', ch: '', scope: 'all', grow: '', hide: '', sort: 'r', dir: 'asc' };
  function setHash() {
    var p = [];
    Object.keys(state).forEach(function (k) { if (state[k] && !(k === 'scope' && state[k] === 'all') && !(k === 'sort' && state[k] === 'r') && !(k === 'dir' && state[k] === 'asc')) p.push(k + '=' + encodeURIComponent(state[k])); });
    history.replaceState(null, '', '#/board' + (p.length ? '?' + p.join('&') : ''));
  }
  function render() {
    var r = parse();
    var tab = r.path.split('/')[0];
    document.querySelectorAll('.tabs a').forEach(function (a) { a.classList.toggle('on', a.getAttribute('data-tab') === (tab === 'p' ? 'board' : tab)); });
    if (tab === 'p') detail(decodeURIComponent(r.path.slice(2)));
    else if (tab === 'live') live();
    else if (tab === 'aside') aside();
    else if (tab === 'method') method();
    else { Object.keys(state).forEach(function (k) { if (r.params[k] != null) state[k] = r.params[k]; }); boardView(); }
    window.scrollTo(0, 0);
  }

  // ---------- board ----------
  var archs = M.categories.map(function (c) { return c.name; }).filter(function (a) { return ROWS.some(function (r) { return r.a === a; }); });
  var chainCount = {};
  ROWS.forEach(function (r) { r.ch.forEach(function (c) { chainCount[c] = (chainCount[c] || 0) + 1; }); });
  var chains = Object.keys(chainCount).filter(function (c) { return chainCount[c] >= 3; }).sort(function (a, b) { return chainCount[b] - chainCount[a] || (a < b ? -1 : 1); });

  function filtered() {
    var q = state.q.toLowerCase();
    var out = ROWS.filter(function (r) {
      if (state.scope === 'watch' && !r.w) return false;
      if (state.scope === 'early' && r.w) return false;
      if (state.a && r.a !== state.a) return false;
      if (state.ch && r.ch.indexOf(state.ch) < 0) return false;
      if (state.grow && !(r.g != null && r.g > M.centre.market_change_7d)) return false;
      if (state.hide && r.f.some(function (f) { return f === 'family' || f === 'pass-through'; })) return false;
      if (q && (r.n + ' ' + (r.c || '') + ' ' + r.ch.join(' ')).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    var k = state.sort, s = state.dir === 'asc' ? 1 : -1;
    var key = { r: function (r) { return r.r; }, n: function (r) { return r.n.toLowerCase(); }, t: function (r) { return r.t; }, g: function (r) { return r.g == null ? -1e9 : r.g; }, d: function (r) { return r.d == null ? -1 : r.d; }, v: function (r) { return r.v; }, x: function (r) { return r.x; }, rw: function (r) { return r.pl.rw - r.pl.gas; } }[k];
    out.sort(function (a, b) { var x = key(a), y = key(b); return (x < y ? -1 : x > y ? 1 : 0) * s || a.r - b.r; });
    return out;
  }

  function boardView() {
    var rows = filtered();
    var wl = ROWS.filter(function (r) { return r.w; }).length;
    var h = '<section class="hero"><div><h1>' + ROWS.length + ' pre-token protocols, priced off the ' + M.n + ' that trade</h1>' +
      '<p class="lede">Every protocol in the ' + D.as_of + ' DefiLlama snapshot that records no token and is not a wrapped, staked or bridged product, ranked by the market cap its token would carry if it traded at the multiple the market pays comparable protocols today. Each row has a costed farm plan. The value is this board\'s estimate, not a forecast that a token will launch.</p></div>' +
      '<div class="kpis"><div class="kpi"><b>' + wl + ' / ' + D.watch_n + '</b><span>watchlist covered</span></div><div class="kpi"><b>' + (ROWS.length - wl) + '</b><span>early rows below $' + (D.floor / 1e6) + 'M</span></div><div class="kpi"><b>' + D.aside.length + '</b><span>set aside as derivative</span></div><div class="kpi"><b>×' + M.loo_median_miss_multiple + '</b><span>typical held-out miss</span></div></div></section>';
    h += '<div class="split"><span class="on"><b>' + ROWS.length + '</b> no token on record · ranked below</span><a href="#/live"><b>' + M.n + '</b> token trades · the price list, not ranked →</a><a href="#/aside"><b>' + D.aside.length + '</b> product of a trading token · set aside →</a><span class="sub">of ' + D.universe + ' protocols ≥ $5M TVL</span></div>';
    h += '<div class="filters" role="search">' +
      '<label class="field">Search<input type="search" id="fq" placeholder="Name, category or chain" value="' + esc(state.q) + '"></label>' +
      '<label class="field">Category group<select id="fa"><option value="">All groups</option>' + archs.map(function (a) { return '<option' + (a === state.a ? ' selected' : '') + '>' + esc(a) + '</option>'; }).join('') + '</select></label>' +
      '<label class="field">Chain<select id="fc"><option value="">All chains</option>' + chains.map(function (c) { return '<option' + (c === state.ch ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select></label>' +
      '<div class="field">Scope<div class="seg" id="fs">' + [['all', 'All'], ['watch', 'Watchlist'], ['early', 'Early radar']].map(function (s) { return '<button type="button" data-v="' + s[0] + '"' + (state.scope === s[0] ? ' class="on"' : '') + '>' + s[1] + '</button>'; }).join('') + '</div></div>' +
      '<label class="field check"><input type="checkbox" id="fg"' + (state.grow ? ' checked' : '') + '> Beat the market\'s 7-day TVL (' + M.centre.market_change_7d.toFixed(1) + '%)</label>' +
      '<label class="field check"><input type="checkbox" id="fh"' + (state.hide ? ' checked' : '') + '> Hide shared-brand and pass-through</label>' +
      '<span class="count"><b>' + rows.length + '</b> of ' + ROWS.length + ' shown</span></div>';
    var cols = [['r', '#', ''], ['n', 'Protocol', ''], ['t', 'TVL', 'r'], ['g', '7d', 'r'], ['d', 'No token for', 'r'], ['v', 'Implied value · 80% band · ×spread', ''], ['x', 'Value / TVL', 'r'], ['rw', 'Farm plan', ''], ['', 'Notes', '']];
    h += '<div class="tablewrap"><table><thead><tr>' + cols.map(function (c) {
      if (!c[0]) return '<th>' + c[1] + '</th>';
      var on = state.sort === c[0];
      return '<th class="sort ' + c[2] + (on ? ' on' : '') + '" data-k="' + c[0] + '" aria-sort="' + (on ? (state.dir === 'asc' ? 'ascending' : 'descending') : 'none') + '">' + c[1] + (on ? (state.dir === 'asc' ? ' ↑' : ' ↓') : '') + '</th>';
    }).join('') + '</tr></thead><tbody>';
    if (!rows.length) h += '<tr><td colspan="9" class="empty">No protocol matches these filters.</td></tr>';
    rows.forEach(function (r) {
      h += '<tr data-s="' + esc(r.s) + '"><td class="rank">' + r.r + '</td>' +
        '<td><a class="pname" href="#/p/' + encodeURIComponent(r.s) + '">' + esc(r.n) + '</a><div class="sub">' + esc(r.c || 'Uncategorised') + ' · ' + esc(r.ch[0] || '') + (r.ch.length > 1 ? ' +' + (r.ch.length - 1) : '') + '</div></td>' +
        '<td class="n r">' + usd(r.t) + '</td><td class="n r">' + pct(r.g) + '</td><td class="n r">' + age(r.d) + '</td>' +
        '<td class="bandcell"><span class="val">' + usd(r.v) + '</span> <span class="sub mono">' + usd(r.lo) + '–' + usd(r.hi) + '</span> <span class="mono bx ' + conf(r.bx)[1] + '" title="80% band, ' + conf(r.bx)[0] + '">×' + r.bx + '</span>' + band(r) + '</td>' +
        '<td class="n r">' + mult(r.x) + '</td>' +
        '<td class="farm">' + esc(r.pl.chain) + ' · ' + usd(r.pl.cap) + ' in · ~' + usd(r.pl.gas) + ' gas · ' + r.pl.hold + 'd</td>' +
        '<td>' + tags(r) + '</td></tr>';
    });
    app.innerHTML = h + '</tbody></table></div>';
    bindBoard();
  }

  function bindBoard() {
    var t;
    document.getElementById('fq').addEventListener('input', function (e) { clearTimeout(t); var v = e.target.value; t = setTimeout(function () { state.q = v; setHash(); boardView(); var i = document.getElementById('fq'); i.focus(); i.setSelectionRange(v.length, v.length); }, 120); });
    document.getElementById('fa').addEventListener('change', function (e) { state.a = e.target.value; setHash(); boardView(); });
    document.getElementById('fc').addEventListener('change', function (e) { state.ch = e.target.value; setHash(); boardView(); });
    document.getElementById('fg').addEventListener('change', function (e) { state.grow = e.target.checked ? '1' : ''; setHash(); boardView(); });
    document.getElementById('fh').addEventListener('change', function (e) { state.hide = e.target.checked ? '1' : ''; setHash(); boardView(); });
    document.querySelectorAll('#fs button').forEach(function (b) { b.addEventListener('click', function () { state.scope = b.getAttribute('data-v'); setHash(); boardView(); }); });
    document.querySelectorAll('th.sort').forEach(function (th) {
      th.addEventListener('click', function () {
        var k = th.getAttribute('data-k');
        if (state.sort === k) state.dir = state.dir === 'asc' ? 'desc' : 'asc';
        else { state.sort = k; state.dir = k === 'r' || k === 'n' ? 'asc' : 'desc'; }
        setHash(); boardView();
      });
    });
    app.querySelector('tbody').addEventListener('click', function (e) {
      var tr = e.target.closest('tr[data-s]');
      if (tr && !e.target.closest('a')) location.hash = '#/p/' + encodeURIComponent(tr.getAttribute('data-s'));
    });
  }

  // ---------- detail ----------
  function detail(slug) {
    var r = BY[slug];
    if (!r) { app.innerHTML = '<p class="empty">No row for “' + esc(slug) + '”. <a href="#/board">Back to the board</a></p>'; return; }
    var prev = ROWS[r.r - 2], next = ROWS[r.r];
    var h = '<div class="crumbs"><a href="#/board">← Board</a><span>Rank ' + r.r + ' of ' + ROWS.length + '</span><span>·</span>' +
      (prev ? '<a href="#/p/' + encodeURIComponent(prev.s) + '">↑ ' + esc(prev.n) + '</a>' : '') + (next ? '<a href="#/p/' + encodeURIComponent(next.s) + '">↓ ' + esc(next.n) + '</a>' : '') + '</div>';
    h += '<section class="dhead"><div><div>' + tags(r, true) + '<span class="tag g">' + esc(r.a.toUpperCase()) + '</span></div><h1>' + esc(r.n) + '</h1><p class="lede">' + esc(r.c || 'Uncategorised') + ' on ' + esc(r.ch.join(', ')) + '. DefiLlama records no token for it; that is not proof that none exists.</p></div>' +
      '<div class="big"><h3>Implied value</h3><span class="val">' + usd(r.v) + '</span><span class="sub">' + mult(r.x) + ' TVL · band ×' + r.bx + ' (' + conf(r.bx)[0] + ')</span></div></section>';
    var judged = r.dr.length - 4 + (r.d == null ? 1 : 0);
    h += '<div class="card gauge"><h3>How sure: the 80% band</h3><div class="gbar"><i style="left:' + pos(r.lo) + '%;width:' + (pos(r.hi) - pos(r.lo)).toFixed(1) + '%"></i><b style="left:' + pos(r.v) + '%"></b><span style="left:' + pos(r.lo) + '%">' + usd(r.lo) + '</span><span class="mid" style="left:' + pos(r.v) + '%">' + usd(r.v) + '</span><span style="left:' + pos(r.hi) + '%">' + usd(r.hi) + '</span></div>' +
      '<p class="lede">If this protocol\'s token traded like the comparables did when each was held out of the fit, 8 times in 10 it would land between ' + usd(r.lo) + ' and ' + usd(r.hi) + '. The typical row\'s band is ×' + M.band_multiple + ' either way; this one is ×' + r.bx + (judged > 0 ? ', wider because it leans on ' + judged + ' stated assumption' + (judged > 1 ? 's' : '') + ' no comparable has tested' : r.bx > M.band_multiple * 1.1 ? ', wider because its size sits far from the comparables' : '') + '. Read the rank as the claim and the dollars as an order of magnitude.</p>' +
      (r.sib ? '<p class="note">Sibling products on this board: ' + esc(r.sib.names.join(', ')) + '. One token would most likely cover the brand; together the rows imply ' + usd(r.sib.total) + '.</p>' : '') + '</div>';
    h += '<div class="card"><dl class="facts"><div><dt>TVL</dt><dd>' + usd(r.t) + '</dd></div><div><dt>7-day TVL change</dt><dd>' + pct(r.g) + ' <span class="sub">market ' + M.centre.market_change_7d.toFixed(1) + '%</span></dd></div><div><dt>On record with no token</dt><dd>' + age(r.d) + (r.l ? ' <span class="sub">since ' + r.l + '</span>' : '') + '</dd></div><div><dt>Chains</dt><dd>' + r.ch.length + ' <span class="sub">' + esc(r.ch.slice(0, 3).join(', ')) + (r.ch.length > 3 ? '…' : '') + '</span></dd></div></dl></div>';
    // waterfall
    var run = r.t * M.base_ratio;
    var wf = '<tr><td>TVL</td><td class="n r">' + usd(r.t) + '</td><td></td><td class="sub">from the snapshot</td></tr>' +
      '<tr><td>× base multiple</td><td class="n r">' + mult(M.base_ratio) + '</td><td></td><td class="sub">what the median trading token is worth per $ of TVL (' + usd(run) + ')</td></tr>';
    r.dr.forEach(function (d) {
      run *= d[1];
      var w = Math.min(100, Math.abs(Math.log(d[1])) * 60);
      wf += '<tr><td>× ' + esc(d[0]) + '</td><td class="n r">' + mult(d[1]) + '</td><td style="width:90px"><div class="bar ' + (d[1] >= 1 ? 'pos' : 'neg') + '" style="width:' + w.toFixed(0) + '%"></div></td><td class="sub">' + esc(d[2]) + '</td></tr>';
    });
    wf += '<tr class="total"><td>= Implied value</td><td class="n r">' + usd(r.v) + '</td><td></td><td class="sub">clamped to ×0.01–×3 of TVL; band ×' + r.bx + ' either way</td></tr>';
    var peers = '<table><thead><tr><th>Trades today</th><th class="r">TVL</th><th class="r">Mcap</th><th class="r">Mcap / TVL</th></tr></thead><tbody>' +
      r.pe.map(function (p) { return '<tr><td>' + esc(p[0]) + '<div class="sub">' + esc(p[1] || '') + '</div></td><td class="n r">' + usd(p[2]) + '</td><td class="n r">' + usd(p[3]) + '</td><td class="n r">' + mult(p[4]) + '</td></tr>'; }).join('') + '</tbody></table>';
    h += '<div class="grid2"><div class="card"><h3>How the value is built</h3><table class="wf"><tbody>' + wf + '</tbody></table></div>' +
      '<div class="card"><h3>Nearest comparables (' + esc(r.a) + ', by size)</h3>' + peers + '<p class="note">These protocols record a trading token, so they sit off the board. Their market multiples are the evidence the ' + mult(r.x) + ' estimate rests on; the fit across all ' + M.n + ' misses a held-out protocol by ×' + M.loo_median_miss_multiple + ' at the median.</p></div></div>';
    var p = r.pl;
    h += '<div class="card"><h3>Farm plan · ' + esc(p.chain) + '</h3><div class="summary">' +
      '<div><b>' + usd(p.cap) + '</b><span>capital at work</span></div><div><b>~' + usd(p.gas) + '</b><span>gas over the plan (est.)</span></div><div><b>' + p.hold + ' days</b><span>holding window</span></div><div><b>' + (p.mins / 60).toFixed(1) + ' h</b><span>hands-on time</span></div><div><b>' + usd(p.rw) + '</b><span>illustrative reward*</span></div></div>' +
      '<ol class="steps">' + p.st.map(function (s) { return '<li><div><p>' + esc(s[0]) + '</p><div class="chips"><span class="chip"><b>Cost</b> ' + esc(s[1]) + '</span><span class="chip"><b>Time</b> ' + esc(s[2]) + '</span></div></div></li>'; }).join('') + '</ol>' +
      '<p class="note">* If ' + (M.assumptions.airdrop_share * 100).toFixed(1) + '% of the implied value went to depositors pro rata to TVL. The snapshot holds no fees, yields or points data, so gas and fees are estimates from the chain\'s fee profile, not quotes.</p></div>';
    app.innerHTML = h;
  }

  // ---------- calibration ----------
  function live() {
    var L = D.live;
    var W = 560, H = 380, P = 44;
    var lo = Math.log(0.004), hi = Math.log(40);
    function sx(v) { return P + (Math.log(v) - lo) / (hi - lo) * (W - P - 12); }
    function sy(v) { return H - P - (Math.log(v) - lo) / (hi - lo) * (H - P - 12); }
    var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="Held-out predicted versus actual market cap to TVL">';
    [0.01, 0.1, 1, 10].forEach(function (t) { svg += '<line class="axis" x1="' + sx(t) + '" x2="' + sx(t) + '" y1="12" y2="' + (H - P) + '"/><line class="axis" x1="' + P + '" x2="' + (W - 12) + '" y1="' + sy(t) + '" y2="' + sy(t) + '"/><text x="' + sx(t) + '" y="' + (H - P + 16) + '" text-anchor="middle">×' + t + '</text><text x="' + (P - 6) + '" y="' + (sy(t) + 4) + '" text-anchor="end">×' + t + '</text>'; });
    svg += '<line class="diag" x1="' + sx(0.004) + '" y1="' + sy(0.004) + '" x2="' + sx(40) + '" y2="' + sy(40) + '"/>';
    L.forEach(function (c) { var a = Math.min(40, Math.max(0.004, c[5])), p = Math.min(40, Math.max(0.004, c[6])); svg += '<circle class="dot' + (Math.abs(Math.log(a / p)) > M.sigma * 1.2816 ? ' hi' : '') + '" cx="' + sx(p).toFixed(1) + '" cy="' + sy(a).toFixed(1) + '" r="4"><title>' + esc(c[0]) + ': actual ' + mult(c[5]) + ', held-out ' + mult(c[6]) + '</title></circle>'; });
    svg += '<text x="' + (W / 2) + '" y="' + (H - 6) + '" text-anchor="middle">predicted with the protocol held out (mcap / TVL)</text><text transform="translate(12 ' + (H / 2) + ') rotate(-90)" text-anchor="middle">actual mcap / TVL</text></svg>';
    var h = '<section class="hero"><div><h1>Calibration: the ' + M.n + ' protocols whose token trades</h1><p class="lede">The model is fitted on these, never on a pre-token row. Each dot is predicted by a fit that never saw it. Dots on the dashed line are exact; orange dots fall outside the 80% band. Trading tokens are kept apart from the board: they are the price list, not the radar.</p></div>' +
      '<div class="kpis"><div class="kpi"><b>' + M.n + '</b><span>comparables (mcap ≥ $1M)</span></div><div class="kpi"><b>' + M.r2 + '</b><span>in-sample R² of ln(mcap/TVL)</span></div><div class="kpi"><b>×' + M.loo_median_miss_multiple + '</b><span>median held-out miss</span></div><div class="kpi"><b>' + Math.round(M.loo_coverage * 100) + '%</b><span>inside the 80% band</span></div></div></section>';
    var miss = L.slice().sort(function (a, b) { return Math.abs(Math.log(b[5] / b[6])) - Math.abs(Math.log(a[5] / a[6])) || (a[0] < b[0] ? -1 : 1); }).slice(0, 6);
    svg += '<h3 style="margin-top:16px">Largest held-out misses</h3><table><tbody>' + miss.map(function (c) { return '<tr><td>' + esc(c[0]) + ' <span class="sub">' + esc(c[1] || '') + '</span></td><td class="n r">actual ' + mult(c[5]) + '</td><td class="n r">model ' + mult(c[6]) + '</td></tr>'; }).join('') + '</tbody></table><p class="note">Misses this large are why the band is wide: a token\'s price carries narrative, supply and unlocks that TVL cannot see. The Huber fit down-weights them instead of chasing them.</p>';
    h += '<div class="grid2"><div class="card">' + svg + '</div><div class="card"><h3>Largest comparables</h3><table><thead><tr><th>Protocol</th><th class="r">TVL</th><th class="r">Mcap</th><th class="r">Actual</th><th class="r">Held-out</th></tr></thead><tbody>' +
      L.slice(0, 14).map(function (c) { return '<tr><td>' + esc(c[0]) + '<div class="sub">' + esc(c[1] || '') + (c[7] > 1 ? ' · TVL of ' + c[7] + ' products sharing the token' : '') + '</div></td><td class="n r">' + usd(c[3]) + '</td><td class="n r">' + usd(c[4]) + '</td><td class="n r">' + mult(c[5]) + '</td><td class="n r">' + mult(c[6]) + '</td></tr>'; }).join('') + '</tbody></table></div></div>';
    app.innerHTML = h;
  }

  // ---------- set aside ----------
  function aside() {
    var counts = {};
    D.aside.forEach(function (a) { counts[a[3]] = (counts[a[3]] || 0) + 1; });
    var h = '<section class="hero"><div><h1>' + D.aside.length + ' protocols with no token on record, set aside</h1><p class="lede">They record no token, but each is a product of an asset that already trades: a receipt, a bridge, an exchange wallet or a versioned release. They are not launches of their own, so they are not ranked. Protocols that only share a brand with a token are kept on the board with a ×' + M.assumptions.family_haircut + ' haircut instead.</p></div><div class="card">' +
      Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; }).map(function (k) { return '<div class="pager"><span>' + esc(k) + '</span><b class="mono">' + counts[k] + '</b></div>'; }).join('') + '</div></section>';
    h += '<div class="tablewrap solo"><table><thead><tr><th>Protocol</th><th>Category</th><th class="r">TVL</th><th>Why it is not a launch</th></tr></thead><tbody>' +
      D.aside.map(function (a) { return '<tr><td class="pname">' + esc(a[0]) + '</td><td class="sub">' + esc(a[1] || '') + '</td><td class="n r">' + usd(a[2]) + '</td><td>' + esc(a[3]) + '</td></tr>'; }).join('') + '</tbody></table></div>';
    app.innerHTML = h;
  }

  // ---------- method ----------
  function method() {
    var A = M.assumptions;
    var h = '<div class="grid2"><div class="prose"><h1>Method</h1>' +
      '<p>The question each row answers: <strong>if this protocol issued a token tomorrow and its record stayed as it is, what would the market likely pay for it?</strong> The only evidence is the snapshot, so the board learns the price of TVL from the protocols in it whose token already trades.</p>' +
      '<h2>1 · Who is on the board</h2><p>A protocol is pre-token when DefiLlama records no gecko id, no symbol and no market cap for it (' + (D.universe - D.token_recorded) + ' of ' + D.universe + '). Receipts and products of trading tokens are set aside by rule, not by name: categories Bridge, Liquid Staking, Liquid Restaking, Restaked BTC, Canonical Bridge and CEX; names ending in a version marker; names with the word wrapped, staked or staking; names starting with an exchange. Every watchlist slug is kept. A protocol whose first name word matches a token-recording protocol, or the chain it runs on, stays on the board with a ×' + A.family_haircut + ' haircut, since its value may accrue to that token.</p>' +
      '<h2>2 · The price of TVL</h2><div class="formula">ln(mcap / TVL) = <em>a</em> + <em>b</em>·ln(TVL / median) + <em>c</em>·ln(1 + years on record) + <em>category group</em> + ε</div>' +
      '<p>Fitted by Huber-weighted least squares (outliers down-weighted) on the ' + M.n + ' protocols with a market cap ≥ $1M, excluding CEX and canonical bridges whose token is a chain or exchange coin. DefiLlama hangs a token\'s market cap on one product while sibling products share its ticker with none, so each market cap is set against the summed TVL of every product that records the same ticker. Category groups are shrunk toward the mean (a ridge worth ' + A.category_shrinkage + ' protocols), so a group with few comparables borrows from the rest. Size is shrunk toward proportional, because TVL is a noisy proxy for scale; the fitted size elasticity is <strong>' + M.size_elasticity + '</strong>: a protocol with twice the TVL is worth about ' + (Math.pow(2, M.size_elasticity)).toFixed(2) + '× as much, not 2×.</p>' +
      '<p>Time on record enters the same equation: among trading tokens, older listings carry lower multiples (coefficient ' + M.age_beta.toFixed(2) + '). A pre-token protocol is priced at its own age, so a protocol that has run years with no token is priced like a mature one; one under ' + A.fresh_days + ' days also takes a ×' + A.fresh_haircut + ' fresh-TVL haircut because its deposits have not yet proved sticky.</p>' +
      '<h2>3 · Momentum and haircuts</h2><ul><li><strong>7-day momentum</strong>: growth is measured against the whole snapshot\'s median week (' + M.centre.market_change_7d.toFixed(1) + '%), clamped to ±' + A.growth_clamp_pct + ' points; half of it is assumed to persist, so the multiplier stays within ×' + A.growth_mult_floor + '–×' + A.growth_mult_cap + '. One week is noisy, and the comparables show no reliable link between it and market cap, so it is a stated adjustment, not a fitted one.</li><li><strong>Pass-through TVL</strong> ×' + A.passthrough_haircut + ' for ' + A.passthrough_categories.join(' and ') + ': their deposits are lent into markets that count them again.</li><li><strong>Dollar products</strong>: a name that is itself a stablecoin ticker is the stablecoin, a token that already trades (set aside, or ×' + A.own_dollar_haircut + ' when on the watchlist); a name carrying one, or a stablecoin wrapper, ×' + A.dollar_issuer_haircut + '.</li><li><strong>Shared brand</strong> ×' + A.family_haircut + ', <strong>fresh TVL</strong> ×' + A.fresh_haircut + ' (above). Rows sharing a brand word with each other are marked as siblings, unpenalised, with the brand total on their pages.</li></ul>' +
      '<h2>4 · Uncertainty</h2><p>Each comparable is re-predicted by a fit that excludes it. The median miss is ×' + M.loo_median_miss_multiple + '; the robust spread of those misses gives the typical 80% band, ×' + M.band_multiple + ' either side, which held ' + Math.round(M.loo_coverage * 100) + '% of the held-out comparables. Each row\'s own band widens with its leverage (how far its size, age and group sit from the comparables) and by a log-spread of ' + A.assumption_sd + ' for each stated haircut it carries, since no comparable tests a haircut. Undated records are imputed the 90th-percentile age of dated comparables (' + M.centre.unk_years + ' years): the undated comparables are the oldest protocols in the index.</p>' +
      '<h2>5 · Farm plans</h2><p>Built from the record: the category picks the action (supply, LP, mint, stake, margin, subscribe), the chain list picks the cheapest listed chain when the first is Ethereum, the fee profile of that chain prices every transaction, the age sets the holding window (90 days under 6 months on record, 60 under 18 months, else 45) and the record adds up to three checks: a test withdrawal for fresh TVL, a staged half-entry when TVL trails the market by 5+ points, a cap check when it leads by 10+, position sizing under 0.1% of thin TVL, vault due diligence for pass-through curators, the existing token for shared brands, the peg for dollar products. Veterans (2+ years with no token) get a two-weekly cadence and a yield-first framing. Gas figures are estimates per chain tier, not quotes; the snapshot carries no yields or points programmes, and no plan claims one exists.</p></div>' +
      '<div><div class="card"><h3>Fitted coefficients</h3><table><tbody><tr><td>Base multiple (median trading token)</td><td class="n r">' + mult(M.base_ratio) + '</td></tr><tr><td>Size elasticity</td><td class="n r">' + M.size_elasticity + '</td></tr><tr><td>Age coefficient</td><td class="n r">' + M.age_beta.toFixed(3) + '</td></tr><tr><td>Median comparable TVL</td><td class="n r">' + usd(M.centre.tvl_usd) + '</td></tr></tbody></table></div>' +
      '<div class="card"><h3>Category groups (shrunk multipliers)</h3><table><thead><tr><th>Group</th><th class="r">Comparables</th><th class="r">Multiplier</th></tr></thead><tbody>' +
      M.categories.map(function (c) { return '<tr><td>' + esc(c.name) + '</td><td class="n r">' + c.n + '</td><td class="n r">' + mult(c.mult) + '</td></tr>'; }).join('') + '</tbody></table></div>' +
      '<div class="card"><h3>Code behind the numbers</h3><p class="lede">main.ts builds this page from the snapshot alone. The valuation code ships beside the page: <a href="src-model.ts.txt">src-model.ts.txt</a> (fitModel, value, setAsideReason, dollarRole, familyOf, peersOf); the generic solver it calls (fitRobust, a Huber/ridge IRLS) lives in lib/stats.ts of the repository. No protocol is named in either.</p></div>' +
      '<div class="card"><h3>What this board does not claim</h3><p class="lede">It does not predict whether or when a token launches, does not know any protocol\'s fees, revenue or users (the snapshot has none), and does not say a protocol has no token, only that DefiLlama records none. Implied values are this board\'s estimate.</p></div></div></div>';
    app.innerHTML = h;
  }

  document.getElementById('meta').innerHTML = 'Snapshot ' + esc(D.as_of) + ' · ' + D.universe + ' protocols · model ' + esc(M.version);
  document.getElementById('foot').textContent = 'Source: ' + D.source + '. Launch Ledger reads the sealed snapshot only; nothing here is fetched.';
  window.addEventListener('hashchange', render);
  render();
})();
