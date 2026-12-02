// Launch Ledger's value model. One sealed snapshot in, one ranked board out; no protocol is named anywhere.
//
// 1. splitUniverse: token trades (gecko_id or symbol on record) vs pre-token; pre-token products of a
//    trading token (bridges, liquid staking, CEX, versioned, wrapped/staked, own stablecoins) set aside.
// 2. fitMarketMultiple: what the market pays per $ of TVL, learned from the protocols whose token trades:
//    a Huber/ridge regression of ln(mcap / TVL) on size, time on record and a shrunk category effect,
//    each comparable re-predicted with itself held out to measure the error.
// 3. impliedValue: the same equation for each pre-token protocol x 7-day momentum x stated haircuts,
//    with a per-row 80% band.

import { clamp, dot, fitRobust, median, precisionInverse, quantile, robustSigma, round } from './stats.ts';

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's stated assumptions. Every number the page shows as an assumption comes from here. */
export const ASSUMPTIONS = {
  version: 'tvl-multiple-robust-v1',
  comparable_min_mcap_usd: 1_000_000,
  comparable_excluded_categories: ['CEX', 'Canonical Bridge'],
  growth_clamp_pct: 40,
  growth_persistence: 0.5,
  growth_mult_floor: 0.8,
  growth_mult_cap: 1.25,
  size_prior_weight: 100,
  category_shrinkage: 6,
  ratio_floor: 0.01,
  ratio_cap: 3,
  fresh_days: 90,
  fresh_haircut: 0.75,
  family_haircut: 0.35,
  own_dollar_haircut: 0.35,
  dollar_issuer_haircut: 0.6,
  passthrough_haircut: 0.7,
  passthrough_categories: ['Risk Curators', 'Onchain Capital Allocator'],
  band_z: 1.2816,
  assumption_sd: 0.35,
  airdrop_share: 0.075,
  early_min_tvl_usd: 5_000_000,
};

const SET_ASIDE_CATEGORIES: Record<string, string> = {
  Bridge: 'bridge: moves an asset that already trades',
  'Canonical Bridge': "canonical bridge: the chain's own token is the token",
  'Cross Chain Bridge': 'bridge: moves an asset that already trades',
  'Liquid Staking': 'liquid staking: a receipt for a token that already trades',
  'Liquid Restaking': 'liquid restaking: a receipt for a token that already trades',
  'Restaked BTC': 'restaked BTC: a receipt for bitcoin',
  CEX: 'exchange wallet: custody, not a protocol launch',
};
const VERSIONED = /(\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)|[a-z]V\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(binance|coinbase|bybit|kraken|bitget|okx|bitfinex|gemini)\b/i;
/** Generic first words that say nothing about a brand, so they never make two protocols one family. */
const GENERIC_WORDS = new Set(['the', 'pool', 'pools', 'finance', 'protocol', 'money', 'capital', 'network', 'bridge', 'swap', 'liquid', 'yield', 'vault', 'vaults', 'labs', 'staked', 'wrapped', 'staking', 'lending', 'stable', 'token', 'earn', 'chain', 'super', 'smart', 'open', 'meta', 'project']);

/** Category -> archetype, by the words in DefiLlama's category; the order decides overlaps. */
const ARCHETYPES: Array<[string, RegExp]> = [
  ['Credit', /lending|cdp|collateral|borrow/i],
  ['Stable yield', /basis|stable|reserve currency|cedefi|algo/i],
  ['Vaults & curators', /yield|curator|allocator|liquidity manager|farm|index|leveraged/i],
  ['Real-world assets', /\brwa\b/i],
  ['Trading', /dex|derivative|option|prediction|perp|otc|nft|synthetic/i],
  ['Staking & BTC', /stak|restak|btc/i],
  ['Infrastructure', /chain|bridge|payment|privacy|launchpad|locker|governance|\bai\b|insurance|oracle|card/i],
];
export const ARCHETYPE_NAMES = [...ARCHETYPES.map(([n]) => n), 'Other'];

export function archetype(category: string | null): string {
  if (category === null) return 'Other';
  for (const [name, re] of ARCHETYPES) if (re.test(category)) return name;
  return 'Other';
}

const DAY_MS = 86_400_000;
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const d = Math.floor((Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${listedAt}T00:00:00Z`)) / DAY_MS);
  return Number.isFinite(d) ? Math.max(0, d) : null;
}

/** The token a protocol records, as one key: its ticker, else its CoinGecko id. */
export function tokenKey(p: SnapshotProtocol): string | null {
  if (p.symbol !== null) return `s:${p.symbol.toUpperCase()}`;
  if (p.gecko_id !== null) return `g:${p.gecko_id}`;
  return null;
}

export function recordsToken(p: SnapshotProtocol): boolean {
  return p.gecko_id !== null || p.symbol !== null || p.mcap_usd !== null;
}

function firstWord(name: string): string {
  return name.toLowerCase().split(/[\s\-.:_/()]+/).find((w) => w.length > 0) ?? '';
}

/** A word that reads as a dollar ticker: USDD, USDCx, thUSD, avUSD, YUSD. */
const DOLLAR_TICKER = /^[a-z]{0,5}usd[a-z0-9+]{0,3}$/i;

/**
 * 'own' when the whole name is a dollar ticker (the protocol is its own stablecoin, a token that already
 * trades), 'issuer' when the name carries one or the category wraps a stablecoin, else null.
 */
export function dollarRole(p: SnapshotProtocol): 'own' | 'issuer' | null {
  const words = p.name.split(/\s+/);
  if (words.length === 1 && DOLLAR_TICKER.test(words[0]!)) return 'own';
  if (words.some((w) => DOLLAR_TICKER.test(w)) || /stablecoin (wrapper|issuer)|algo-stable/i.test(p.category ?? '')) return 'issuer';
  return null;
}

/** Split the snapshot: protocols whose token trades, pre-token candidates, and pre-token products set aside. */
export function splitUniverse(snapshot: Snapshot): { traded: SnapshotProtocol[]; preToken: SnapshotProtocol[]; setAside: Array<{ p: SnapshotProtocol; reason: string }> } {
  const watch = new Set(snapshot.watchlist);
  const out = { traded: [] as SnapshotProtocol[], preToken: [] as SnapshotProtocol[], setAside: [] as Array<{ p: SnapshotProtocol; reason: string }> };
  for (const p of snapshot.protocols) {
    const reason = recordsToken(p) ? null : setAsideReason(p);
    if (recordsToken(p)) out.traded.push(p);
    else if (reason !== null && !watch.has(p.slug)) out.setAside.push({ p, reason });
    else out.preToken.push(p); // every watchlist slug lands here: the watchlist is the floor
  }
  return out;
}

/** Why a pre-token protocol is not a launch of its own, or null when it is a candidate. */
export function setAsideReason(p: SnapshotProtocol): string | null {
  if (p.category !== null && SET_ASIDE_CATEGORIES[p.category] !== undefined) return SET_ASIDE_CATEGORIES[p.category]!;
  if (VERSIONED.test(p.name)) return 'versioned name: a release of another protocol';
  if (WRAPPED_WORD.test(p.name)) return 'wrapped or staked product in its name';
  if (EXCHANGE_PREFIX.test(p.name)) return "an exchange's product";
  if (dollarRole(p) === 'own') return 'its own stablecoin: the product is a dollar token that already trades';
  return null;
}

/** A protocol's brand word (its first name word, when long and specific enough), or null. */
export function brandWord(name: string): string | null {
  const w = firstWord(name);
  return w.length < 4 || GENERIC_WORDS.has(w) ? null : w;
}

/** The token-recorded protocol whose brand a pre-token protocol shares, if any. */
export function familyOf(p: SnapshotProtocol, tokenFamilies: Map<string, string>): string | null {
  const w = firstWord(p.name);
  if (w.length < 4 || GENERIC_WORDS.has(w)) return null;
  const fam = tokenFamilies.get(w);
  if (fam !== undefined) return fam;
  // Named after a chain it runs on (and not itself a chain): a chain-native product whose value most
  // likely accrues to that chain's own coin.
  if (p.category !== 'Chain') {
    const chain = p.chains.find((c) => firstWord(c) === w);
    if (chain !== undefined) return `the ${chain} chain's own coin`;
  }
  return null;
}

interface Features {
  lnT: number;
  g: number;
  lnAge: number;
  arch: string;
  ageKnown: boolean;
}

export interface Centre {
  lnT: number;
  lnAge: number;
  marketG: number;
  /** Age imputed when DefiLlama gives no listing date: such records are its oldest, so the 90th percentile of known ages. */
  unkYears: number;
}

function features(p: SnapshotProtocol, asOf: string, c: Centre): Features {
  const days = ageDays(asOf, p.listed_at);
  const years = days === null ? c.unkYears : days / 365.25;
  const rawG = p.change_7d === null ? c.marketG : p.change_7d;
  return {
    lnT: Math.log(p.tvl_usd) - c.lnT,
    g: clamp(rawG - c.marketG, -ASSUMPTIONS.growth_clamp_pct, ASSUMPTIONS.growth_clamp_pct) / 100,
    lnAge: Math.log1p(years) - c.lnAge,
    arch: archetype(p.category),
    ageKnown: days !== null,
  };
}

function designRow(f: Features): number[] {
  return [1, f.lnT, f.lnAge, ...ARCHETYPE_NAMES.map((a) => (f.arch === a ? 1 : 0))];
}

/** Ridge penalties: the intercept is free, size is pulled toward proportional (elasticity 1), categories toward the mean. */
function penalties(): number[] {
  return [0, ASSUMPTIONS.size_prior_weight, 0.5, ...ARCHETYPE_NAMES.map(() => ASSUMPTIONS.category_shrinkage)];
}

export interface Comparable {
  slug: string;
  name: string;
  category: string | null;
  archetype: string;
  tvl_usd: number;
  mcap_usd: number;
  change_7d: number | null;
  age_days: number | null;
  ratio: number;
  held_out_ratio: number;
  held_out_miss: number;
  products: number;
}

export interface ModelFit {
  /** Inverse precision of the final fit: a row's leverage x'Vx widens its own band when it sits far from the comparables. */
  V: number[][];
  centre: Centre;
  beta: number[];
  sigma: number;
  n: number;
  r2: number;
  loo_median_abs_log: number;
  loo_coverage: number;
  archetype_counts: Record<string, number>;
  comparables: Comparable[];
  /** Raw evidence for the age term: comparables' median mcap/TVL by listing age (undated = oldest). */
  age_evidence: Array<{ bucket: string; n: number; median_ratio: number }>;
}

/** Learn the market's price of TVL from the protocols whose token trades, with a held-out error check. */
export function fitMarketMultiple(snapshot: Snapshot): ModelFit {
  const asOf = snapshot.as_of;
  // DefiLlama hangs a token's market cap on one product (often an old version) while its other products
  // carry the same symbol with no market cap. Compare the market cap with the TVL of every product that
  // shares the token, or a V2 with a sliver of the TVL looks like a 19x multiple.
  const byToken = new Map<string, SnapshotProtocol[]>();
  for (const p of snapshot.protocols) {
    const k = tokenKey(p);
    if (k !== null) byToken.set(k, [...(byToken.get(k) ?? []), p]);
  }
  const comps: Array<SnapshotProtocol & { products: number }> = snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd >= ASSUMPTIONS.comparable_min_mcap_usd && !ASSUMPTIONS.comparable_excluded_categories.includes(p.category ?? ''))
    .map((p) => {
      const fam = byToken.get(tokenKey(p)!) ?? [p];
      const tvl = fam.reduce((s, q) => s + q.tvl_usd, 0);
      const withG = fam.filter((q) => q.change_7d !== null);
      const gw = withG.reduce((s, q) => s + q.tvl_usd, 0);
      const dates = fam.map((q) => q.listed_at).filter((d): d is string => d !== null).sort();
      return {
        ...p,
        tvl_usd: tvl,
        change_7d: gw > 0 ? withG.reduce((s, q) => s + q.change_7d! * q.tvl_usd, 0) / gw : null,
        listed_at: dates[0] ?? null,
        products: fam.length,
      };
    });
  const allG = snapshot.protocols.filter((p) => p.change_7d !== null).map((p) => p.change_7d!);
  const known = comps.map((p) => ageDays(asOf, p.listed_at)).filter((d): d is number => d !== null).map((d) => d / 365.25);
  const centre: Centre = { lnT: median(comps.map((p) => Math.log(p.tvl_usd))), lnAge: median(known.map(Math.log1p)), marketG: round(median(allG), 4), unkYears: round(quantile(known, 0.9), 2) };
  const F = comps.map((p) => features(p, asOf, centre));
  const X = F.map(designRow);
  const y = comps.map((p) => Math.log(p.mcap_usd! / p.tvl_usd));
  const pen = penalties();
  const fit = fitRobust(X, y, pen);

  // Held-out check: refit without each comparable and predict it.
  const held: number[] = [];
  for (let i = 0; i < comps.length; i++) {
    const Xi = X.filter((_, j) => j !== i);
    const yi = y.filter((_, j) => j !== i);
    const b = fitRobust(Xi, yi, pen, 15).beta;
    held.push(y[i]! - dot(X[i]!, b));
  }
  const sigma = robustSigma(held);
  const z = ASSUMPTIONS.band_z;
  const coverage = held.filter((r) => Math.abs(r) <= z * sigma).length / held.length;
  const my = y.reduce((a, b) => a + b, 0) / y.length;
  const ssTot = y.reduce((a, v) => a + (v - my) ** 2, 0);
  const ssRes = fit.residuals.reduce((a, r) => a + r * r, 0);
  const counts: Record<string, number> = {};
  for (const f of F) counts[f.arch] = (counts[f.arch] ?? 0) + 1;

  const comparables: Comparable[] = comps.map((p, i) => ({
    slug: p.slug,
    name: p.name,
    category: p.category,
    archetype: F[i]!.arch,
    tvl_usd: p.tvl_usd,
    mcap_usd: p.mcap_usd!,
    change_7d: p.change_7d,
    age_days: ageDays(asOf, p.listed_at),
    ratio: round(p.mcap_usd! / p.tvl_usd, 4),
    held_out_ratio: round(Math.exp(y[i]! - held[i]!), 4),
    held_out_miss: round(held[i]!, 4),
    products: p.products,
  }));
  comparables.sort((a, b) => b.mcap_usd - a.mcap_usd || (a.slug < b.slug ? -1 : 1));

  return {
    centre,
    beta: fit.beta.map((v) => round(v, 6)),
    V: precisionInverse(X, fit.weights, pen),
    sigma: round(sigma, 4),
    n: comps.length,
    r2: round(1 - ssRes / ssTot, 4),
    loo_median_abs_log: round(median(held.map(Math.abs)), 4),
    loo_coverage: round(coverage, 4),
    archetype_counts: counts,
    comparables,
    age_evidence: ([['under 1y', 0, 365], ['1-3y', 365, 1095], ['3y+ or undated', 1095, 1e9]] as const).map(([bucket, lo, hi]) => {
      const r = comparables.filter((c) => (c.age_days ?? 1e8) >= lo && (c.age_days ?? 1e8) < hi).map((c) => c.ratio);
      return { bucket, n: r.length, median_ratio: round(median(r), 3) };
    }),
  };
}

export interface Valuation {
  implied: number;
  band_x: number;
  low: number;
  high: number;
  ratio: number;
  base_ratio: number;
  /** Multiplicative drivers, in display order; their product with TVL x base_ratio is the implied value. */
  drivers: Array<{ key: string; label: string; mult: number; why: string }>;
  flags: string[];
  age_days: number | null;
  growth_rel_pct: number;
}

/** A pre-token protocol's implied token value: TVL x fitted multiple x momentum x haircuts, with its band. */
export function impliedValue(p: SnapshotProtocol, fit: ModelFit, asOf: string, family: string | null): Valuation {
  const A = ASSUMPTIONS;
  const f = features(p, asOf, fit.centre);
  const x = designRow(f);
  const b = fit.beta;
  const archIdx = 3 + ARCHETYPE_NAMES.indexOf(f.arch);
  const growthMult = clamp(1 + A.growth_persistence * f.g, A.growth_mult_floor, A.growth_mult_cap);
  const days = ageDays(asOf, p.listed_at);
  const drivers: Valuation['drivers'] = [
    { key: 'size', label: 'Size', mult: Math.exp(b[1]! * f.lnT), why: `TVL is ${fmtX(Math.exp(f.lnT))} the comparables' median` },
    { key: 'age', label: 'Time with no token', mult: Math.exp(b[2]! * f.lnAge), why: days === null ? `no listing date on record: ${fit.centre.unkYears} years assumed (undated records are DefiLlama's oldest)` : `${days} days on record with no token` },
    { key: 'category', label: 'Category', mult: Math.exp(b[archIdx]!), why: `${f.arch}, from ${fit.archetype_counts[f.arch] ?? 0} trading comparables, shrunk to the mean` },
  ];
  drivers.push({ key: 'growth', label: '7-day momentum', mult: growthMult, why: `${signed(f.g * 100)} pts vs the market's ${signed(fit.centre.marketG)}% week; half of it assumed to persist` });
  const flags: string[] = [];
  if (days !== null && days < A.fresh_days) {
    drivers.push({ key: 'fresh', label: 'Fresh TVL', mult: A.fresh_haircut, why: `on record under ${A.fresh_days} days: TVL not yet proven sticky` });
    flags.push('fresh');
  }
  if (A.passthrough_categories.includes(p.category ?? '')) {
    drivers.push({ key: 'passthrough', label: 'Pass-through TVL', mult: A.passthrough_haircut, why: 'curated deposits are also counted at the markets they are lent into; the curator keeps a fee, not the yield' });
    flags.push('pass-through');
  }
  if (family !== null) {
    drivers.push({ key: 'family', label: 'Shares a brand', mult: A.family_haircut, why: family.startsWith('the ') ? `named after the chain it runs on: value may accrue to ${family}` : `shares its name with ${family}, which records a token: value may accrue to that token` });
    flags.push('family');
  }
  const dollar = dollarRole(p);
  if (dollar !== null) {
    const own = dollar === 'own';
    drivers.push({ key: 'dollar', label: 'Dollar product', mult: own ? A.own_dollar_haircut : A.dollar_issuer_haircut, why: own ? 'the name is a stablecoin ticker: the product already trades as a dollar token, and a separate token is not implied' : 'issues or wraps a stablecoin: part of the value is captured by a dollar token that already trades' });
    flags.push(own ? 'own-dollar' : 'dollar');
  }
  if (days === null) flags.push('age-unknown');
  let ratio = Math.exp(dot(x, b));
  for (const d of drivers.slice(3)) ratio *= d.mult;
  ratio = clamp(ratio, A.ratio_floor, A.ratio_cap);
  const implied = Math.max(1, Math.round(p.tvl_usd * ratio));
  // Per-row band: the held-out spread, widened by the row's leverage (distance from the comparables) and
  // by each stated assumption it leans on, since a haircut is a judgement no comparable has tested.
  const h = dot(x, fit.V.map((row) => dot(row, x)));
  const judged = drivers.length - 4 + (days === null ? 1 : 0);
  const sd = Math.sqrt(fit.sigma ** 2 * (1 + h) + judged * A.assumption_sd ** 2);
  const spread = Math.exp(A.band_z * sd);
  return {
    implied,
    low: Math.max(1, Math.round(implied / spread)),
    high: Math.round(implied * spread),
    ratio: round(ratio, 5),
    band_x: round(spread, 2),
    base_ratio: round(Math.exp(b[0]!), 5),
    drivers: drivers.map((d) => ({ ...d, mult: round(d.mult, 4) })),
    flags,
    age_days: days,
    growth_rel_pct: round(f.g * 100, 2),
  };
}

function fmtX(x: number): string {
  return x >= 10 ? `${Math.round(x)}x` : `${x.toFixed(2)}x`;
}
function signed(x: number): string {
  return `${x >= 0 ? '+' : ''}${x.toFixed(1)}`;
}

/** The token-recorded protocols' first name words, for the family check. */
export function tokenFamilies(snapshot: Snapshot): Map<string, string> {
  const m = new Map<string, string>();
  const sorted = [...snapshot.protocols].filter(recordsToken).sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1));
  for (const p of sorted) {
    const w = firstWord(p.name);
    if (w.length >= 4 && !GENERIC_WORDS.has(w) && !m.has(w)) m.set(w, `${p.name}${p.symbol ? ` (${p.symbol})` : ''}`);
  }
  return m;
}

/** Nearest trading comparables in the same archetype by size, for the detail view. */
export function peersOf(p: SnapshotProtocol, fit: ModelFit, k = 4): Array<{ name: string; category: string | null; tvl_usd: number; mcap_usd: number; ratio: number }> {
  const arch = archetype(p.category);
  let pool = fit.comparables.filter((c) => c.archetype === arch);
  if (pool.length < k) pool = fit.comparables;
  const lt = Math.log(p.tvl_usd);
  return [...pool]
    .sort((a, b) => Math.abs(Math.log(a.tvl_usd) - lt) - Math.abs(Math.log(b.tvl_usd) - lt) || (a.slug < b.slug ? -1 : 1))
    .slice(0, k)
    .map((c) => ({ name: c.name, category: c.category, tvl_usd: c.tvl_usd, mcap_usd: c.mcap_usd, ratio: c.ratio }));
}

export { quantile };
