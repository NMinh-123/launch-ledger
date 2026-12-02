// Launch Ledger page. Reads window.LEDGER (written by main.ts into ../data.js); every view is a URL hash:
// #/board?..., #/p/<slug>, #/live, #/aside, #/method. No framework, no network.
(function () {
  'use strict';
  var D = window.LEDGER, app = document.getElementById('app');
  if (!D) return;
  var M = D.model, A = M.assumptions, ROWS = D.rows, BY = {};
  ROWS.forEach(function (r) { BY[r.s] = r; });
  var WL = ROWS.filter(function (r) { return r.w; }).length;

  // ---------- formatting ----------
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function usd(n) {
    if (n == null) return '–';
    var a = Math.abs(n);
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(a >= 1e8 ? 0 : 1) + 'M';
    if (a >= 1e3) return '$' + (n / 1e3).toFixed(a >= 1e4 ? 0 : 1).replace(/\.0$/, '') + 'K';
    return '$' + (a >= 10 ? n.toFixed(0) : n.toFixed(2));
  }
  function pct(g) { return g == null ? '<span class="sub">n/a</span>' : '<span class="' + (g >= 0 ? 'up' : 'down') + '">' + (g >= 0 ? '+' : '−') + Math.abs(g).toFixed(1) + '%</span>'; }
  function age(d) { if (d == null) return '<span class="sub">undated</span>'; if (d < 60) return d + 'd'; if (d < 730) return Math.round(d / 30.44) + ' mo'; return (d / 365.25).toFixed(1) + ' y'; }
  function mult(x) { return '×' + (x >= 10 ? x.toFixed(0) : x >= 1 ? x.toFixed(2) : x.toFixed(3)); }
  function hrs(m) { return m < 60 ? m + ' min' : (m / 60).toFixed(1) + ' h'; }
  function share(x) { return Math.round(x * 100) + '%'; }
  // Flag codes: one short code per adjustment, explained in the legend and on hover.
  var FLAG = { 'pass-through': ['PT', 'Pass-through TVL (fitted haircut)'], fresh: ['F', 'Fresh TVL, under 90 days (stated haircut)'], family: ['B', 'Shares a brand with a traded token or its chain (stated haircut)'], 'own-dollar': ['$', 'Its own stablecoin (stated haircut)'], dollar: ['$i', 'Stablecoin issuer (fitted)'], sibling: ['S', 'Sibling rows share a brand'], 'age-unknown': ['U', 'Undated: oldest-record age imputed'] };
  function codes(r) { return r.f.map(function (f) { return '<abbr class="code' + (f === 'family' || f === 'own-dollar' ? ' warn' : '') + '" title="' + FLAG[f][1] + '">' + FLAG[f][0] + '</abbr>'; }).join(''); }
  function scope(r) { return r.w ? '<abbr class="pill w" title="On the house watchlist (TVL ≥ $' + D.floor / 1e6 + 'M)">W</abbr>' : '<abbr class="pill e" title="Early radar: below the $' + D.floor / 1e6 + 'M floor">E</abbr>'; }
  var TIERS = [[5e7, 'Tier 1', '$50M+'], [2e7, 'Tier 2', '$20–50M'], [5e6, 'Tier 3', '$5–20M'], [0, 'Tier 4', 'under $5M']];
  function tier(v) { for (var i = 0; i < TIERS.length; i++) if (v >= TIERS[i][0]) return i; return 3; }
  // one log scale for every band on the board
  var LMIN = Math.log(Math.min.apply(null, ROWS.map(function (r) { return r.lo; }))), LMAX = Math.log(Math.max.apply(null, ROWS.map(function (r) { return r.hi; })));
  function pos(v) { return ((Math.log(v) - LMIN) / (LMAX - LMIN) * 100).toFixed(1); }
  function bar(r, cls) { return '<div class="' + cls + '" title="80% band ' + usd(r.lo) + '–' + usd(r.hi) + ' (×' + r.bx + ' either way)"><i style="left:' + pos(r.lo) + '%;width:' + (pos(r.hi) - pos(r.lo)).toFixed(1) + '%"></i><b style="left:' + pos(r.v) + '%"></b>'; }

  // The value formula, stated once and drawn on the board and the method page.
  var FORMULA = '<code>implied value = <em>TVL</em> × ' + mult(M.base_ratio) + ' base × size × <em>time with no token</em> × category × <em>7-day growth</em> × haircuts</code>';

  // ---------- routing ----------
  var state = { q: '', a: '', ch: '', scope: 'all', grow: '', hide: '', min: '', sort: 'r', dir: 'asc' };
  var DEF = { scope: 'all', sort: 'r', dir: 'asc' };
  function parse() {
    var h = location.hash.replace(/^#\/?/, ''), q = h.indexOf('?'), params = {};
    if (q >= 0) h.slice(q + 1).split('&').forEach(function (kv) { var p = kv.split('='); if (p[0]) params[decodeURIComponent(p[0])] = decodeURIComponent(p[1] || ''); });
    return { path: (q < 0 ? h : h.slice(0, q)) || 'board', params: params };
  }
  function setHash() {
    var p = Object.keys(state).filter(function (k) { return state[k] && state[k] !== DEF[k]; }).map(function (k) { return k + '=' + encodeURIComponent(state[k]); });
    history.replaceState(null, '', '#/board' + (p.length ? '?' + p.join('&') : ''));
    boardView();
  }
  function render() {
    var r = parse(), tab = r.path.split('/')[0];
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
  var chainN = {};
  ROWS.forEach(function (r) { r.ch.forEach(function (c) { chainN[c] = (chainN[c] || 0) + 1; }); });
  var chains = Object.keys(chainN).filter(function (c) { return chainN[c] >= 3; }).sort(function (a, b) { return chainN[b] - chainN[a] || (a < b ? -1 : 1); });
  var KEY = { r: function (r) { return r.r; }, n: function (r) { return r.n.toLowerCase(); }, t: function (r) { return r.t; }, g: function (r) { return r.g == null ? -1e9 : r.g; }, d: function (r) { return r.d == null ? 1e9 : r.d; }, v: function (r) { return r.v; }, rs: function (r) { return r.rs[0]; } };
  var COLS = [['r', 'Rank', ''], ['n', 'Protocol', ''], ['t', 'TVL', 'r'], ['g', '7-day', 'r'], ['d', 'No token for', 'r'], ['v', 'Implied value', ''], ['rs', 'Stays top ¼', 'r'], ['', 'Farm plan · capital · cost · days', '']];

  /** The rows the current filters keep, in the current sort order. */
  function filtered() {
    var q = state.q.toLowerCase(), min = +state.min * 1e6 || 0, k = KEY[state.sort] || KEY.r, s = state.dir === 'asc' ? 1 : -1;
    return ROWS.filter(function (r) {
      return (state.scope !== 'watch' || r.w) && (state.scope !== 'early' || !r.w) && (!state.a || r.a === state.a) && (!state.ch || r.ch.indexOf(state.ch) >= 0) &&
        (!state.grow || (r.g != null && r.g > M.centre.market_change_7d)) && r.t >= min &&
        (!state.hide || !r.f.some(function (f) { return f === 'family' || f === 'pass-through' || f === 'own-dollar'; })) &&
        (!q || (r.n + ' ' + (r.c || '') + ' ' + r.ch.join(' ')).toLowerCase().indexOf(q) >= 0);
    }).sort(function (a, b) { var x = k(a), y = k(b); return (x < y ? -1 : x > y ? 1 : 0) * s || a.r - b.r; });
  }
  function isFiltered() { return Object.keys(state).some(function (k) { return k !== 'sort' && k !== 'dir' && state[k] && state[k] !== DEF[k]; }); }

  function chips() {
    var c = [];
    if (state.scope !== 'all') c.push(state.scope === 'watch' ? 'Watchlist only' : 'Early radar only');
    if (state.a) c.push('Group: ' + state.a);
    if (state.ch) c.push('Chain: ' + state.ch);
    if (state.grow) c.push('7-day TVL beat the market (' + M.centre.market_change_7d.toFixed(1) + '%)');
    if (+state.min) c.push('TVL ≥ $' + state.min + 'M');
    if (state.hide) c.push('Haircut rows hidden');
    if (state.q) c.push('Search: “' + state.q + '”');
    if (state.sort !== 'r') c.push('Sorted by ' + COLS.filter(function (x) { return x[0] === state.sort; })[0][1] + (state.dir === 'asc' ? ' ↑' : ' ↓'));
    return c.length ? '<div class="active"><b>Active filters</b>' + c.map(function (t) { return '<span class="chip on">' + esc(t) + '</span>'; }).join('') + '<a href="#/board" id="clear">Clear all</a></div>' : '';
  }

  function boardView() {
    var rows = filtered(), fil = isFiltered(), grouped = state.sort === 'r' || state.sort === 'v', last = -1;
    var h = '<section class="hero"><div><h1>' + ROWS.length + ' pre-token protocols, ranked by implied value</h1>' +
      '<p class="lede">Every protocol in the ' + D.as_of + ' DefiLlama snapshot that records no token and is not a product of a token that trades, priced at the multiple the market pays the ' + M.n + ' protocols whose token does. Read the rank and tier first: dollar figures carry an 80% band of about ×' + M.band_multiple + '.</p></div>' +
      '<div class="kpis"><div class="kpi hl"><b>' + WL + ' / ' + D.watch_n + '</b><span>watchlist protocols on the board, marked <abbr class="pill w">W</abbr></span></div><div class="kpi"><b>' + ROWS.length + '</b><span>pre-token rows ranked; ' + (ROWS.length - WL) + ' early <abbr class="pill e">E</abbr> below $' + D.floor / 1e6 + 'M</span></div><div class="kpi"><b>' + M.n + '</b><span>token trades: the comparables, not ranked</span></div><div class="kpi"><b>×' + M.loo_median_miss_multiple + '</b><span>median held-out miss</span></div></div></section>' +
      '<div class="formula">' + FORMULA + '<span>fitted on ' + M.n + ' traded tokens · <a href="#/method">method</a></span></div>' +
      '<div class="split"><span class="on"><b>' + ROWS.length + '</b> pre-token · ranked below</span><a href="#/live"><b>' + M.n + '</b> token trades · comparables →</a><a href="#/aside"><b>' + D.aside.length + '</b> product of a trading token · set aside →</a><span class="sub">' + D.universe + ' protocols ≥ $5M TVL in the snapshot</span></div>' +
      '<div class="filters" role="search"><label class="field">Search<input type="search" id="fq" placeholder="Name, category or chain" value="' + esc(state.q) + '"></label>' +
      '<label class="field">Category group<select id="fa"><option value="">All groups</option>' + archs.map(function (a) { return '<option' + (a === state.a ? ' selected' : '') + '>' + esc(a) + '</option>'; }).join('') + '</select></label>' +
      '<label class="field">Chain<select id="fc"><option value="">All chains</option>' + chains.map(function (c) { return '<option' + (c === state.ch ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select></label>' +
      '<label class="field">Min TVL<select id="fm">' + [['', 'Any'], ['20', '$20M'], ['50', '$50M'], ['100', '$100M'], ['500', '$500M']].map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === state.min ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label>' +
      '<div class="field">Scope<div class="seg" id="fs">' + [['all', 'All'], ['watch', 'Watchlist'], ['early', 'Early radar']].map(function (s) { return '<button type="button" data-v="' + s[0] + '"' + (state.scope === s[0] ? ' class="on"' : '') + '>' + s[1] + '</button>'; }).join('') + '</div></div>' +
      '<label class="field check"><input type="checkbox" id="fg"' + (state.grow ? ' checked' : '') + '> 7-day TVL beat the market</label>' +
      '<label class="field check"><input type="checkbox" id="fh"' + (state.hide ? ' checked' : '') + '> Hide haircut rows</label>' +
      '<span class="count"><b>' + rows.length + '</b> of ' + ROWS.length + '</span></div>' + chips();
    h += '<div class="tablewrap"><table class="board"><thead><tr>' + COLS.map(function (c) {
      if (!c[0]) return '<th>' + c[1] + '</th>';
      var on = state.sort === c[0];
      return '<th class="sort ' + c[2] + (on ? ' on' : '') + '" data-k="' + c[0] + '" aria-sort="' + (on ? (state.dir === 'asc' ? 'ascending' : 'descending') : 'none') + '">' + c[1] + (on ? (state.dir === 'asc' ? ' ↑' : ' ↓') : '') + '</th>';
    }).join('') + '</tr></thead><tbody>' + (rows.length ? '' : '<tr><td colspan="8" class="empty">No protocol matches these filters.</td></tr>');
    rows.forEach(function (r, i) {
      var t = tier(r.v);
      if (grouped && t !== last) { last = t; h += '<tr class="tier"><td colspan="8">' + TIERS[t][1] + ' · implied ' + TIERS[t][2] + '</td></tr>'; }
      h += '<tr data-s="' + esc(r.s) + '" class="' + (r.w ? 'wl' : 'er') + '"><td class="rank">' + (fil ? '<b>' + (i + 1) + '</b><span title="Global rank">#' + r.r + '</span>' : '<b>' + r.r + '</b>') + '</td>' +
        '<td>' + scope(r) + '<a class="pname" href="#/p/' + encodeURIComponent(r.s) + '">' + esc(r.n) + '</a>' + codes(r) + '<div class="sub">' + esc(r.c || 'Uncategorised') + ' · ' + esc(r.ch[0] || '') + (r.ch.length > 1 ? ' +' + (r.ch.length - 1) : '') + '</div></td>' +
        '<td class="n r">' + usd(r.t) + '</td><td class="n r">' + pct(r.g) + '</td><td class="n r">' + age(r.d) + '</td>' +
        '<td class="vcell"><span class="val">' + usd(r.v) + '</span>' + bar(r, 'band') + '</div></td>' +
        '<td class="n r"><span class="odds" style="--p:' + share(r.rs[0]) + '">' + share(r.rs[0]) + '</span></td>' +
        '<td class="farm">' + esc(r.pl.chain) + ' · ' + usd(r.pl.cap) + ' · ~' + usd(r.pl.gas) + ' · ' + r.pl.hold + 'd</td></tr>';
    });
    app.innerHTML = h + '</tbody></table></div><p class="legend"><abbr class="pill w">W</abbr> watchlist <abbr class="pill e">E</abbr> early radar · codes: <b>PT</b> pass-through, <b>$i</b> stablecoin issuer (fitted) · <b>F</b> fresh, <b>B</b> shared brand, <b>$</b> own stablecoin (stated) · <b>S</b> sibling, <b>U</b> undated · <b>Stays top ¼</b>: share of ' + '1,000 redraws from each row\'s band that keep it in the top ' + M.top_n + ' · bar: 80% band on one log scale' + (fil ? ' · rank shows place in this filter, then the global #' : '') + '</p>';
    bind();
  }

  function bind() {
    var t, $ = function (id) { return document.getElementById(id); };
    $('fq').addEventListener('input', function (e) { clearTimeout(t); var v = e.target.value; t = setTimeout(function () { state.q = v; setHash(); var i = $('fq'); i.focus(); i.setSelectionRange(v.length, v.length); }, 120); });
    [['fa', 'a'], ['fc', 'ch'], ['fm', 'min']].forEach(function (p) { $(p[0]).addEventListener('change', function (e) { state[p[1]] = e.target.value; setHash(); }); });
    [['fg', 'grow'], ['fh', 'hide']].forEach(function (p) { $(p[0]).addEventListener('change', function (e) { state[p[1]] = e.target.checked ? '1' : ''; setHash(); }); });
    document.querySelectorAll('#fs button').forEach(function (b) { b.addEventListener('click', function () { state.scope = b.getAttribute('data-v'); setHash(); }); });
    if ($('clear')) $('clear').addEventListener('click', function (e) { e.preventDefault(); Object.keys(state).forEach(function (k) { state[k] = DEF[k] || ''; }); setHash(); });
    document.querySelectorAll('th.sort').forEach(function (th) {
      th.addEventListener('click', function () {
        var k = th.getAttribute('data-k');
        if (state.sort === k) state.dir = state.dir === 'asc' ? 'desc' : 'asc'; else { state.sort = k; state.dir = k === 'r' || k === 'n' ? 'asc' : 'desc'; }
        setHash();
      });
    });
    app.querySelector('tbody').addEventListener('click', function (e) { var tr = e.target.closest('tr[data-s]'); if (tr && !e.target.closest('a')) location.hash = '#/p/' + encodeURIComponent(tr.getAttribute('data-s')); });
  }

  // ---------- detail ----------
  function detail(slug) {
    var r = BY[slug];
    if (!r) { app.innerHTML = '<p class="empty">No row for “' + esc(slug) + '”. <a href="#/board">Back to the board</a></p>'; return; }
    var prev = ROWS[r.r - 2], next = ROWS[r.r], ageRow = r.dr.filter(function (d) { return d[0] === 'Time with no token'; })[0];
    var judged = r.dr.filter(function (d) { return !d[3] && d[0] !== '7-day momentum'; }).length + (r.d == null ? 1 : 0);
    var h = '<div class="crumbs"><a href="#/board">← Board</a>' + (prev ? '<a href="#/p/' + encodeURIComponent(prev.s) + '">↑ ' + esc(prev.n) + '</a>' : '') + (next ? '<a href="#/p/' + encodeURIComponent(next.s) + '">↓ ' + esc(next.n) + '</a>' : '') + '</div>' +
      '<section class="dhead"><div><div class="rankline"><b>#' + r.r + '</b> of ' + ROWS.length + ' · ' + TIERS[tier(r.v)][1] + ' · ' + scope(r) + (r.w ? ' watchlist' : ' early radar') + ' · ' + esc(r.a) + codes(r) + '</div><h1>' + esc(r.n) + '</h1>' +
      '<p class="facts">' + esc(r.c || 'Uncategorised') + ' · ' + r.ch.length + ' chain' + (r.ch.length > 1 ? 's' : '') + ' · TVL <b>' + usd(r.t) + '</b> · 7-day ' + pct(r.g) + ' <span class="sub">(market ' + M.centre.market_change_7d.toFixed(1) + '%)</span> · no token for <b>' + age(r.d) + '</b>' + (r.l ? ' <span class="sub">since ' + r.l + '</span>' : '') + '</p></div>' +
      '<div class="big"><h3>Implied value</h3><span class="val">' + usd(r.v) + '</span><span class="sub">' + mult(r.x) + ' TVL · stays top ¼ in ' + share(r.rs[0]) + ' of redraws</span></div></section>';
    var wf = '<tr><td>TVL</td><td class="n r">' + usd(r.t) + '</td><td></td><td class="sub">from the snapshot</td></tr><tr><td>× base multiple</td><td class="n r">' + mult(M.base_ratio) + '</td><td></td><td class="sub">median traded token per $ of TVL</td></tr>';
    r.dr.forEach(function (d) { wf += '<tr><td>× ' + esc(d[0]) + ' <span class="kind ' + (d[3] ? 'fit' : '') + '">' + (d[3] ? 'fitted' : 'stated') + '</span></td><td class="n r">' + mult(d[1]) + '</td><td class="w"><div class="bar ' + (d[1] >= 1 ? 'pos' : 'neg') + '" style="width:' + Math.min(100, Math.abs(Math.log(d[1])) * 60).toFixed(0) + '%"></div></td><td class="sub">' + esc(d[2]) + '</td></tr>'; });
    wf += '<tr class="total"><td>= Implied value</td><td class="n r">' + usd(r.v) + '</td><td></td><td class="sub">clamped to ×0.01–×3 of TVL</td></tr>';
    h += '<div class="grid2"><div class="card"><h3>How the value is built</h3><table class="wf"><tbody>' + wf + '</tbody></table>' +
      '<p class="note"><b>Time with no token (' + (ageRow ? mult(ageRow[1]) : '') + ').</b> On the ' + M.n + ' traded tokens, with size and category held fixed, the coefficient on ln(1 + years) is ' + M.age_beta.toFixed(2) + ' ± ' + M.age_se + ' (1 SE): younger listings trade a little richer, but the evidence is weak (held-out miss ×' + M.loo_median_miss_multiple + ' with the term, ×' + M.loo_without_age.toFixed(2) + ' without), so it is shrunk toward zero. A long run with no token earns no premium here.</p></div>' +
      '<div class="card"><h3>How sure</h3>' + bar(r, 'gbar') + '<span style="left:' + pos(r.lo) + '%">' + usd(r.lo) + '</span><span class="mid" style="left:' + pos(r.v) + '%">' + usd(r.v) + '</span><span style="left:' + pos(r.hi) + '%">' + usd(r.hi) + '</span></div>' +
      '<p class="lede"><b>Rank:</b> in 1,000 redraws of every row from its own band, this row stays in the top ' + M.top_n + ' in ' + share(r.rs[0]) + ' of draws; 8 in 10 draws place it between #' + r.rs[1] + ' and #' + r.rs[2] + '. <b>Dollars:</b> 80% band ' + usd(r.lo) + '–' + usd(r.hi) + ' (×' + r.bx + (judged > 0 ? ', widened by ' + judged + ' stated assumption' + (judged > 1 ? 's' : '') : '') + ').</p>' +
      (r.sib ? '<p class="note">Sibling rows: ' + esc(r.sib.names.join(', ')) + '. One token would likely cover the brand; together they imply ' + usd(r.sib.total) + '.</p>' : '') +
      '<table class="peers"><thead><tr><th>Nearest traded (' + esc(r.a) + ')</th><th class="r">TVL</th><th class="r">Mcap</th><th class="r">Mcap/TVL</th></tr></thead><tbody>' +
      r.pe.map(function (p) { return '<tr><td>' + esc(p[0]) + '</td><td class="n r">' + usd(p[2]) + '</td><td class="n r">' + usd(p[3]) + '</td><td class="n r">' + mult(p[4]) + '</td></tr>'; }).join('') + '</tbody></table></div></div>';
    app.innerHTML = h + farmTable(r);
  }

  /** The farm plan as a cost/time table with running totals; the plan's last step is its budget line. */
  function farmTable(r) {
    var p = r.pl, steps = p.st.slice(0, -1), last = p.st[p.st.length - 1], $ = 0, m = 0;
    var rows = steps.map(function (s, i) {
      $ += s[3]; m += s[4];
      return '<tr><td class="rank">' + (i + 1) + '</td><td>' + esc(s[0]) + '</td><td class="n r">' + usd(s[3]) + '<div class="sub">' + esc(s[1]) + '</div></td><td class="n r" title="' + esc(s[2]) + '">' + hrs(s[4]) + '</td><td class="n r">' + usd($) + '</td><td class="n r">' + hrs(m) + '</td></tr>';
    }).join('');
    return '<div class="card"><h3>Farm plan · ' + esc(p.chain) + ' · ' + usd(p.cap) + ' capital (sized from TVL, returned at exit)</h3><table class="plan"><thead><tr><th>#</th><th>What to do</th><th class="r">Cost (est.)</th><th class="r">Time</th><th class="r">Running $</th><th class="r">Running time</th></tr></thead><tbody>' + rows +
      '<tr class="total"><td></td><td>' + esc(last[0]) + '</td><td class="n r">' + usd($) + '</td><td class="n r">' + hrs(m) + '</td><td class="n r" colspan="2">' + p.hold + ' days held</td></tr></tbody></table>' +
      '<p class="sub">Costs are gas and fees estimated from the chain\'s fee tier, not quotes; the snapshot holds no yields or points data, and no step claims a programme exists.</p></div>';
  }

  // ---------- calibration ----------
  function live() {
    var L = D.live, W = 560, H = 380, P = 44, lo = Math.log(0.004), hi = Math.log(40);
    function sx(v) { return P + (Math.log(Math.min(40, Math.max(0.004, v))) - lo) / (hi - lo) * (W - P - 12); }
    function sy(v) { return H - P - (Math.log(Math.min(40, Math.max(0.004, v))) - lo) / (hi - lo) * (H - P - 12); }
    var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="Held-out predicted versus actual mcap to TVL">';
    [0.01, 0.1, 1, 10].forEach(function (t) { svg += '<line class="axis" x1="' + sx(t) + '" x2="' + sx(t) + '" y1="12" y2="' + (H - P) + '"/><line class="axis" x1="' + P + '" x2="' + (W - 12) + '" y1="' + sy(t) + '" y2="' + sy(t) + '"/><text x="' + sx(t) + '" y="' + (H - P + 16) + '" text-anchor="middle">×' + t + '</text><text x="' + (P - 6) + '" y="' + (sy(t) + 4) + '" text-anchor="end">×' + t + '</text>'; });
    svg += '<line class="diag" x1="' + sx(0.004) + '" y1="' + sy(0.004) + '" x2="' + sx(40) + '" y2="' + sy(40) + '"/>';
    L.forEach(function (c) { svg += '<circle class="dot' + (Math.abs(Math.log(c[5] / c[6])) > M.sigma * 1.2816 ? ' hi' : '') + '" cx="' + sx(c[6]).toFixed(1) + '" cy="' + sy(c[5]).toFixed(1) + '" r="4"><title>' + esc(c[0]) + ': actual ' + mult(c[5]) + ', held-out ' + mult(c[6]) + '</title></circle>'; });
    svg += '<text x="' + W / 2 + '" y="' + (H - 6) + '" text-anchor="middle">predicted with the protocol held out (mcap / TVL)</text><text transform="translate(12 ' + H / 2 + ') rotate(-90)" text-anchor="middle">actual mcap / TVL</text></svg>';
    var h = '<section class="hero"><div><h1>The ' + M.n + ' protocols whose token trades</h1><p class="lede">They are the price list, not the radar: the model is fitted on them and never ranks them. Each dot is predicted by a fit that never saw it; orange dots fall outside the 80% band.</p></div>' +
      '<div class="kpis"><div class="kpi"><b>' + M.n + '</b><span>comparables (mcap ≥ $1M)</span></div><div class="kpi"><b>' + M.r2 + '</b><span>in-sample R²</span></div><div class="kpi"><b>×' + M.loo_median_miss_multiple + '</b><span>median held-out miss</span></div><div class="kpi"><b>' + share(M.loo_coverage) + '</b><span>inside the 80% band</span></div></div></section>';
    h += '<div class="grid2"><div class="card">' + svg + '</div><div class="card"><h3>Largest comparables</h3><table><thead><tr><th>Protocol</th><th class="r">TVL</th><th class="r">Mcap</th><th class="r">Actual</th><th class="r">Held-out</th></tr></thead><tbody>' +
      L.slice(0, 14).map(function (c) { return '<tr><td>' + esc(c[0]) + '<div class="sub">' + esc(c[1] || '') + (c[7] > 1 ? ' · TVL of ' + c[7] + ' products sharing the ticker' : '') + '</div></td><td class="n r">' + usd(c[3]) + '</td><td class="n r">' + usd(c[4]) + '</td><td class="n r">' + mult(c[5]) + '</td><td class="n r">' + mult(c[6]) + '</td></tr>'; }).join('') + '</tbody></table></div></div>';
    app.innerHTML = h;
  }

  // ---------- set aside ----------
  function aside() {
    var n = {};
    D.aside.forEach(function (a) { n[a[3]] = (n[a[3]] || 0) + 1; });
    app.innerHTML = '<section class="hero"><div><h1>' + D.aside.length + ' pre-token protocols set aside</h1><p class="lede">They record no token, but each is a product of an asset that already trades: a receipt, a bridge, an exchange wallet, a versioned release or a stablecoin. Rows that only share a brand stay on the board with a haircut.</p></div><div class="card">' +
      Object.keys(n).sort(function (a, b) { return n[b] - n[a]; }).map(function (k) { return '<div class="pager"><span>' + esc(k) + '</span><b class="mono">' + n[k] + '</b></div>'; }).join('') + '</div></section>' +
      '<div class="tablewrap solo"><table><thead><tr><th>Protocol</th><th>Category</th><th class="r">TVL</th><th>Why it is not a launch</th></tr></thead><tbody>' +
      D.aside.map(function (a) { return '<tr><td class="pname">' + esc(a[0]) + '</td><td class="sub">' + esc(a[1] || '') + '</td><td class="n r">' + usd(a[2]) + '</td><td>' + esc(a[3]) + '</td></tr>'; }).join('') + '</tbody></table></div>';
  }

  // ---------- method ----------
  function method() {
    var fh = M.fitted_haircuts.map(function (f) { return (f.mark === 'passthrough' ? 'pass-through TVL' : 'stablecoin issuer') + ' ' + mult(f.mult) + ' (fitted from n=' + f.n + ')'; }).join(', ');
    app.innerHTML = '<div class="grid2"><div class="prose"><h1>Method</h1><div class="formula">' + FORMULA + '</div>' +
      '<p>Each row answers: <b>if this protocol issued a token and its record stayed as it is, what would the market likely pay?</b></p>' +
      '<h2>1 · Who is on the board</h2><p>splitUniverse: pre-token means no gecko id, no symbol, no market cap (' + (D.universe - D.token_recorded) + ' of ' + D.universe + '). Set aside by rule, never by name: Bridge, Liquid (Re)staking, Restaked BTC, Canonical Bridge, CEX; version-marked names; wrapped/staked/staking names; exchange prefixes; names that are a stablecoin ticker. Every watchlist slug stays.</p>' +
      '<h2>2 · The price of TVL</h2><p>fitMarketMultiple: Huber-weighted ridge regression of ln(mcap / TVL) on ln(TVL), ln(1 + years on record), a category group and two haircut indicators, fitted on ' + M.n + ' traded tokens (mcap ≥ $1M, no CEX or canonical bridge), each mcap set against the summed TVL of every product sharing its ticker. Size elasticity <b>' + M.size_elasticity + '</b>. Age coefficient ' + M.age_beta.toFixed(2) + ' ± ' + M.age_se + '; held-out miss ×' + M.loo_median_miss_multiple + ' with it, ×' + M.loo_without_age.toFixed(2) + ' without, so it is ridge-shrunk (weight ' + A.age_prior_weight + ', chosen among four by held-out spread). Undated records take the 90th-percentile age (' + M.centre.unk_years + ' y).</p>' +
      '<h2>3 · Haircuts</h2><p>Fitted where traded comparables exist, shrunk toward ×1 (ridge ' + A.mark_shrinkage + '): ' + fh + '. Stated where none can measure them: fresh TVL ×' + A.fresh_haircut + ' (only ' + M.fresh_comparables + ' traded listing is under ' + A.fresh_days + ' days); shared brand or own chain ×' + A.family_haircut + ' (no traded protocol trades apart from its parent brand, so there is nothing to compare); own stablecoin ×' + A.own_dollar_haircut + ' (structural: the product is the token); 7-day momentum, half of the gap to the market\'s ' + M.centre.market_change_7d.toFixed(1) + '% week, within ×' + A.growth_mult_floor + '–×' + A.growth_mult_cap + ' (one week shows no link to mcap).</p>' +
      '<h2>4 · Uncertainty and rank</h2><p>Every comparable is re-predicted without itself: median miss ×' + M.loo_median_miss_multiple + ', typical 80% band ×' + M.band_multiple + ' (held ' + share(M.loo_coverage) + '). A row\'s band widens with its leverage and by ' + A.assumption_sd + ' log-sd per stated haircut. Rank stability redraws every row from its band 1,000 times with a fixed seed; independent draws overstate churn, since model errors are partly shared.</p>' +
      '<h2>5 · Farm plans</h2><p>farmPlan: capital from TVL ($250 under $20M up to $5,000 over $1B; at least $2,000 on Ethereum or Bitcoin so gas stays near 1%); the category picks the entry, its own risk control and its exit; the chain\'s fee tier prices each step; the record adds up to three checks. Costs are estimates, not quotes.</p></div>' +
      '<div><div class="card"><h3>Category groups (shrunk)</h3><table><thead><tr><th>Group</th><th class="r">n</th><th class="r">Multiplier</th></tr></thead><tbody>' +
      M.categories.map(function (c) { return '<tr><td>' + esc(c.name) + '</td><td class="n r">' + c.n + '</td><td class="n r">' + mult(c.mult) + '</td></tr>'; }).join('') + '</tbody></table></div>' +
      '<div class="card"><h3>Code behind the numbers</h3><p class="lede">The model ships beside this page as <a href="src-model.ts.txt">src-model.ts.txt</a>: splitUniverse, setAsideReason, dollarRole, familyOf, fitMarketMultiple, impliedValue. It names no protocol. It does not predict a launch or know fees, revenue or users; "no token" means DefiLlama records none.</p></div></div></div>';
  }

  document.getElementById('meta').innerHTML = 'Snapshot ' + esc(D.as_of) + ' · ' + D.universe + ' protocols · model ' + esc(M.version);
  document.getElementById('foot').textContent = 'Source: ' + D.source + '. Launch Ledger reads the sealed snapshot only; nothing here is fetched.';
  window.addEventListener('hashchange', render);
  render();
})();
