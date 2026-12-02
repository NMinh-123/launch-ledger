// Small, deterministic statistics for the radar's value model: no randomness, no clock, no dependencies.
//
// fitRobust() is a ridge-penalised Huber regression solved by iteratively reweighted least squares with a
// fixed number of passes, so the same inputs always give the same coefficients to the last bit.

/** Solve A x = b for a small dense system by Gaussian elimination with partial pivoting. */
export function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r]![col]!) > Math.abs(M[pivot]![col]!)) pivot = r;
    if (pivot !== col) [M[col], M[pivot]] = [M[pivot]!, M[col]!];
    const p = M[col]![col]!;
    if (Math.abs(p) < 1e-12) throw new Error('singular system in solve()');
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r]![col]! / p;
      if (f === 0) continue;
      for (let c = col; c <= n; c++) M[r]![c]! -= f * M[col]![c]!;
    }
  }
  return M.map((row, i) => row[n]! / row[i]!);
}

/** (X'WX + diag(penalty))^-1, column by column: the coefficient covariance up to the residual variance. */
export function precisionInverse(X: number[][], w: number[], penalty: number[]): number[][] {
  const p = penalty.length;
  const A = Array.from({ length: p }, (_, j) => Array.from({ length: p }, (_, k) => (j === k ? penalty[j]! : 0)));
  X.forEach((x, i) => { for (let j = 0; j < p; j++) for (let k = 0; k < p; k++) A[j]![k]! += w[i]! * x[j]! * x[k]!; });
  const cols = Array.from({ length: p }, (_, j) => solve(A, Array.from({ length: p }, (_, k) => (k === j ? 1 : 0))));
  return cols.map((_, j) => cols.map((c) => round(c[j]!, 8)));
}

export function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

export function quantile(xs: number[], q: number): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo]! + (s[hi]! - s[lo]!) * (pos - lo);
}

/** Robust spread: 1.4826 x the median absolute deviation, which equals the SD for normal residuals. */
export function robustSigma(xs: number[]): number {
  const m = median(xs);
  return 1.4826 * median(xs.map((x) => Math.abs(x - m)));
}

export interface Fit {
  beta: number[];
  residuals: number[];
  weights: number[];
}

/**
 * Huber regression with a ridge penalty per coefficient (penalty[j] = 0 leaves it free).
 * X rows include the intercept column. HUBER_K is in units of the robust residual scale.
 */
export function fitRobust(X: number[][], y: number[], penalty: number[], passes = 25, HUBER_K = 1.345): Fit {
  const n = y.length;
  const p = X[0]!.length;
  let w = new Array<number>(n).fill(1);
  let beta = new Array<number>(p).fill(0);
  for (let pass = 0; pass < passes; pass++) {
    const A = Array.from({ length: p }, () => new Array<number>(p).fill(0));
    const b = new Array<number>(p).fill(0);
    for (let i = 0; i < n; i++) {
      const xi = X[i]!;
      const wi = w[i]!;
      for (let j = 0; j < p; j++) {
        b[j]! += wi * xi[j]! * y[i]!;
        for (let k = 0; k < p; k++) A[j]![k]! += wi * xi[j]! * xi[k]!;
      }
    }
    for (let j = 0; j < p; j++) A[j]![j]! += penalty[j]!;
    beta = solve(A, b);
    const r = y.map((yi, i) => yi - dot(X[i]!, beta));
    const s = Math.max(robustSigma(r), 1e-6);
    w = r.map((ri) => {
      const u = Math.abs(ri) / s;
      return u <= HUBER_K ? 1 : HUBER_K / u;
    });
  }
  const residuals = y.map((yi, i) => yi - dot(X[i]!, beta));
  return { beta, residuals, weights: w };
}

export function dot(a: number[], b: number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!;
  return s;
}

/** Fixed-precision rounding so floating noise never leaks into the output bytes. */
export function round(x: number, digits = 4): number {
  const f = 10 ** digits;
  return Math.round(x * f) / f;
}

export function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

/** A seeded PRNG (mulberry32): the same seed gives the same stream, so simulations stay byte-identical. */
export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Rank stability: redraw every row's log value from its own band (independent normal errors, which
 * overstates churn where model errors are shared) and count where each row lands.
 * Returns, per row, the share of draws in the top `topN` and its 10th/90th-percentile rank.
 */
export function rankStability(logValues: number[], sds: number[], topN: number, draws = 1000, seed = 20261114): Array<{ top: number; p10: number; p90: number }> {
  const n = logValues.length;
  const rand = prng(seed);
  const ranks: number[][] = logValues.map(() => []);
  const topHits = new Array<number>(n).fill(0);
  const idx = logValues.map((_, i) => i);
  for (let d = 0; d < draws; d++) {
    const v = logValues.map((lv, i) => {
      const u1 = Math.max(rand(), 1e-12);
      const u2 = rand();
      return lv + sds[i]! * Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    });
    idx.sort((a, b) => v[b]! - v[a]! || a - b);
    idx.forEach((row, r) => { ranks[row]!.push(r + 1); if (r < topN) topHits[row]!++; });
  }
  return ranks.map((rs, i) => ({ top: round(topHits[i]! / draws, 3), p10: Math.round(quantile(rs, 0.1)), p90: Math.round(quantile(rs, 0.9)) }));
}
