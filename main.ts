// Launch Ledger: a token launch radar for make.fun's token-radar-01 (Node 22, standard library only).
//
// Reads the sealed DefiLlama snapshot (/input/snapshot.json or --input), prices every protocol that
// records no token with a model calibrated on the protocols whose token already trades (lib/model.ts),
// attaches a costed farm plan (lib/farm.ts), and writes:
//   /output/board.json    the ranked board the gate reads
//   /output/data.js       the same board plus the model's fit, for the static page
//   /output/dashboard/    the page (copied from ./dashboard)
//   /output/screenshots/  copied from ./screenshots
//   /output/dossier.json  written last, with buildDossier from vendor/makefun-board.ts
// No clock, no randomness, no network: two runs write the same bytes.
//
// Locally: mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../token-radar-01-kit/input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ARCHETYPE_NAMES, ASSUMPTIONS, archetype, brandWord, familyOf, fitMarketMultiple, impliedValue, peersOf, recordsToken, splitUniverse, tokenFamilies } from './lib/model.ts';
import type { Snapshot, SnapshotProtocol, Valuation } from './lib/model.ts';
import { farmPlan, stepString } from './lib/farm.ts';
import type { Plan } from './lib/farm.ts';
import { rankStability, round } from './lib/stats.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

function fail(msg: string): never {
  process.stderr.write(`launch ledger: ${msg}\n`);
  process.exit(1);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) fail(`no snapshot at ${inputFile}`);
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snap = JSON.parse(readFileSync(inputFile, 'utf8')) as Snapshot;
if (!Array.isArray(snap.protocols) || !Array.isArray(snap.watchlist)) fail('snapshot has no protocols or watchlist');
const watch = new Set(snap.watchlist);
const bySlug = new Map(snap.protocols.map((p) => [p.slug, p]));

// 1. Fit the market's price of TVL on the protocols whose token trades.
const fit = fitMarketMultiple(snap);
const families = tokenFamilies(snap);

// 2. Split the universe; price and plan every pre-token candidate (every watchlist slug included).
interface Scored { p: SnapshotProtocol; v: Valuation; plan: Plan; family: string | null }
const universe = splitUniverse(snap);
const asides = universe.setAside;
const candidates: Scored[] = [];
for (const p of universe.preToken) {
  if (p.tvl_usd < ASSUMPTIONS.early_min_tvl_usd && !watch.has(p.slug)) continue;
  const family = familyOf(p, families);
  const v = impliedValue(p, fit, snap.as_of, family);
  candidates.push({ p, v, plan: farmPlan(p, v, family), family });
}
for (const slug of snap.watchlist) if (!bySlug.has(slug)) fail(`watchlist slug ${slug} is not in protocols`);
candidates.sort((a, b) => b.v.implied - a.v.implied || (a.p.slug < b.p.slug ? -1 : 1));
// Sibling products: candidates sharing a brand word would most likely share one token, so each row names
// the others and the brand's combined value (no haircut: each row is that product's share).
const brands = new Map<string, Scored[]>();
for (const c of candidates) {
  const w = brandWord(c.p.name);
  if (w !== null) brands.set(w, [...(brands.get(w) ?? []), c]);
}
const siblings = new Map<string, { names: string[]; total: number }>();
for (const group of brands.values()) {
  if (group.length < 2) continue;
  const total = group.reduce((t, c) => t + c.v.implied, 0);
  for (const c of group) {
    siblings.set(c.p.slug, { names: group.filter((o) => o !== c).map((o) => o.p.name), total });
    c.v.flags.push('sibling');
  }
}
// Ranks must never tie upward: nudge exact ties down by a dollar so the order is strict and stable.
for (let i = 1; i < candidates.length; i++) {
  if (candidates[i]!.v.implied >= candidates[i - 1]!.v.implied) candidates[i]!.v.implied = candidates[i - 1]!.v.implied - 1;
}
if (candidates.length < 100) fail(`only ${candidates.length} rows: the gate needs 100`);

// Rank stability: how often each row stays in the top quarter when every value is redrawn from its own band.
const TOP_N = Math.round(candidates.length / 4);
const stability = rankStability(candidates.map((c) => Math.log(c.v.implied)), candidates.map((c) => Math.log(c.v.band_x) / ASSUMPTIONS.band_z), TOP_N);

// 3. board.json
const rows = candidates.map((c, i) => ({
  rank: i + 1,
  slug: c.p.slug,
  name: c.p.name,
  implied_value_usd: c.v.implied,
  implied_low_usd: c.v.low,
  implied_high_usd: c.v.high,
  implied_mcap_to_tvl: c.v.ratio,
  token_status: 'no token on record',
  on_watchlist: watch.has(c.p.slug),
  category: c.p.category,
  archetype: archetype(c.p.category),
  chains: c.p.chains,
  tvl_usd: c.p.tvl_usd,
  change_7d: c.p.change_7d,
  listed_at: c.p.listed_at,
  age_days: c.v.age_days,
  flags: c.v.flags,
  shares_brand_with: c.family,
  sibling_products: siblings.get(c.p.slug)?.names ?? [],
  implied_band_multiple: c.v.band_x,
  rank_stability: { top_quarter_share: stability[i]!.top, rank_p10: stability[i]!.p10, rank_p90: stability[i]!.p90 },
  drivers: c.v.drivers.map((d) => ({ driver: d.label, multiplier: d.mult, fitted: d.fitted, why: d.why })),
  farm: { chain: c.plan.chain, capital_usd: c.plan.capital_usd, gas_total_usd_est: c.plan.gas_total_usd, hold_days: c.plan.hold_days, hands_on_minutes: c.plan.hands_on_minutes },
  farm_steps: c.plan.steps.map(stepString),
}));
for (const r of rows) {
  if (r.farm_steps.length < 3 || r.farm_steps.length > 12) fail(`${r.slug}: ${r.farm_steps.length} farm steps`);
  for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) fail(`${r.slug}: a farm step of ${s.trim().length} characters`);
}
const missing = snap.watchlist.filter((s) => !rows.some((r) => r.slug === s));
if (missing.length > 0) fail(`watchlist not covered: ${missing.join(', ')}`);

const modelCard = {
  version: ASSUMPTIONS.version,
  n: fit.n,
  r2: fit.r2,
  sigma: fit.sigma,
  band_multiple: round(Math.exp(ASSUMPTIONS.band_z * fit.sigma), 2),
  loo_median_miss_multiple: round(Math.exp(fit.loo_median_abs_log), 2),
  loo_coverage: fit.loo_coverage,
  centre: { tvl_usd: Math.round(Math.exp(fit.centre.lnT)), age_years: round(Math.expm1(fit.centre.lnAge), 2), market_change_7d: fit.centre.marketG, unk_years: fit.centre.unkYears },
  base_ratio: round(Math.exp(fit.beta[0]!), 4),
  size_elasticity: round(1 + fit.beta[1]!, 3),
  age_beta: fit.beta[2],
  age_se: fit.age_se,
  loo_without_age: fit.loo_without_age,
  fresh_comparables: fit.fresh_comparables,
  fitted_haircuts: ASSUMPTIONS.fitted_marks.map((m, i) => ({ mark: m, n: fit.mark_counts[m] ?? 0, mult: round(Math.exp(fit.beta[3 + ARCHETYPE_NAMES.length + i]!), 3) })),
  top_n: TOP_N,
  categories: ARCHETYPE_NAMES.map((a, i) => ({ name: a, n: fit.archetype_counts[a] ?? 0, mult: round(Math.exp(fit.beta[3 + i]!), 3) })),
  assumptions: ASSUMPTIONS,
};

const board = {
  radar: 'Launch Ledger',
  as_of: snap.as_of,
  source: snap.source,
  method: `Implied value = TVL x market-implied mcap/TVL. The multiple is a robust regression fitted on ${fit.n} protocols whose token trades (size, time on record, category), then 7-day momentum and stated haircuts. Band: 80% held-out range (x${modelCard.band_multiple} either way).`,
  model: modelCard,
  rows,
};

// 4. data.js for the page: compact keys, everything the board, detail and method views draw.
const page = {
  as_of: snap.as_of,
  source: snap.source,
  floor: snap.floor_usd,
  universe: snap.protocols.length,
  token_recorded: snap.protocols.filter(recordsToken).length,
  watch_n: snap.watchlist.length,
  model: modelCard,
  rows: candidates.map((c, i) => ({
    r: i + 1,
    s: c.p.slug,
    n: c.p.name,
    c: c.p.category,
    a: archetype(c.p.category),
    ch: c.p.chains,
    t: c.p.tvl_usd,
    g: c.p.change_7d,
    d: c.v.age_days,
    l: c.p.listed_at,
    w: watch.has(c.p.slug) ? 1 : 0,
    v: c.v.implied,
    lo: c.v.low,
    hi: c.v.high,
    x: c.v.ratio,
    f: c.v.flags,
    fam: c.family,
    bx: c.v.band_x,
    sib: siblings.get(c.p.slug) ?? null,
    dr: c.v.drivers.map((d) => [d.label, d.mult, d.why, d.fitted ? 1 : 0]),
    rs: [stability[i]!.top, stability[i]!.p10, stability[i]!.p90],
    pe: peersOf(c.p, fit).map((q) => [q.name, q.category, q.tvl_usd, q.mcap_usd, q.ratio]),
    pl: {
      chain: c.plan.chain,
      tier: c.plan.fee_tier,
      cap: c.plan.capital_usd,
      gas: c.plan.gas_total_usd,
      hold: c.plan.hold_days,
      mins: c.plan.hands_on_minutes,
      rw: c.plan.indicative_reward_usd,
      st: c.plan.steps.map((s) => [s.do, s.cost, s.time, s.usd ?? 0, s.min ?? 0]),
    },
  })),
  aside: asides
    .sort((a, b) => b.p.tvl_usd - a.p.tvl_usd || (a.p.slug < b.p.slug ? -1 : 1))
    .map((a) => [a.p.name, a.p.category, a.p.tvl_usd, a.reason]),
  live: fit.comparables.map((c) => [c.name, c.category, c.archetype, c.tvl_usd, c.mcap_usd, c.ratio, c.held_out_ratio, c.products]),
};

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify(board)}\n`);
writeFileSync(join(out, 'data.js'), `window.LEDGER=${JSON.stringify(page)};\n`);

function copyDir(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const names: string[] = [];
  for (const name of readdirSync(from).sort()) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    if (!statSync(src).isFile()) continue;
    copyFileSync(src, join(to, name));
    names.push(name);
  }
  return names;
}
const dash = copyDir(join(here, 'dashboard'), join(out, 'dashboard'));
// Ship the valuation code beside the page as plain text, so a reader of the page (and of the dossier)
// sees the functions behind every number: fitModel, value, setAsideReason, familyOf, dollarRole.
// (lib/stats.ts, the generic Huber/ridge solver, stays out to keep the dossier's source under 64 KB.)
for (const [src, name] of [['lib/model.ts', 'src-model.ts.txt']] as const) {
  copyFileSync(join(here, src), join(out, 'dashboard', name));
  dash.push(name);
}
const shots = copyDir(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) fail(`screenshots/ holds ${shots.length} images: the gate needs 3 (board, detail, filtered)`);

writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, { text_max_bytes: 65_536, screenshots: { max: 4, max_bytes: 524_288 }, dashboard: { max_files: 400, max_bytes: 4_194_304 } }),
);

process.stdout.write(
  `launch ledger: ${snap.protocols.length} protocols; fitted on ${fit.n} trading tokens (held-out median miss x${modelCard.loo_median_miss_multiple}); ` +
    `${rows.length} rows ranked, ${asides.length} set aside; ${dash.length} dashboard files, ${shots.length} screenshots -> ${out}\n`,
);
