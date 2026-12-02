// Farm plans. Each plan is built from the protocol's own record (category, chains, TVL, 7-day change,
// age) and the model's valuation; no protocol name is special-cased. The snapshot carries no fees, yields
// or points programmes, so every cost below is an ESTIMATE from the chain's fee profile and is labelled
// so, and no step claims a programme exists.

import type { SnapshotProtocol, Valuation } from './model.ts';
import { ASSUMPTIONS } from './model.ts';

/** One farm step: the action, its cost and time in words, and the same as numbers for the page's running totals. */
export interface Step {
  do: string;
  cost: string;
  time: string;
  /** Estimated out-of-pocket cost in USD (gas and fees; capital is returned at exit and not counted). */
  usd?: number;
  /** Hands-on minutes. */
  min?: number;
}

export interface Plan {
  chain: string;
  fee_tier: string;
  capital_usd: number;
  gas_per_tx_usd: number;
  tx_count: number;
  gas_total_usd: number;
  hold_days: number;
  hands_on_minutes: number;
  indicative_reward_usd: number;
  kind: string;
  steps: Step[];
}

/** Fee tiers: a typical cost per transaction (USD, estimate) and a settlement time. Not from the snapshot. */
const TIERS: Record<string, { gas: number; label: string; settle: string }> = {
  mainnet: { gas: 3, label: 'Ethereum mainnet (est. $1-6 a transaction)', settle: '1-3 minutes' },
  rollup: { gas: 0.05, label: 'rollup (est. under $0.20 a transaction)', settle: 'under a minute' },
  fast: { gas: 0.02, label: 'fast L1 (est. under $0.05 a transaction)', settle: 'seconds' },
  tron: { gas: 1.5, label: 'Tron (est. $1-3 a transfer without staked energy)', settle: 'under a minute' },
  bitcoin: { gas: 2, label: 'Bitcoin L1 (est. $0.50-5 a transaction)', settle: '10-60 minutes' },
  other: { gas: 0.3, label: 'unprofiled chain (assumed under $0.50 a transaction)', settle: 'a few minutes' },
};
const ROLLUPS = /^(base|arbitrum|optimism|ink|unichain|scroll|linea|katana|mantle|blast|zksync|polygon zkevm|world chain|soneium|mode|taiko|plume mainnet|robinhood chain|hemi|bob|corn|morph|starknet|abstract|zircuit|swellchain|lisk|fraxtal|manta|metis|taiko|etherlink|citrea|mezo|bsquared|tac|arc|tempo|stable|plasma|fluent|rayls|pharos)$/i;
const FAST = /^(solana|sui|aptos|binance|bsc|polygon|avalanche|sonic|monad|hyperliquid l1|berachain|sei|ton|near|algorand|stellar|ripple|xrpl evm|flare|core|cronos|gnosis|kava|injective|osmosis|noble|bittensor|cardano|fantom|celo|babylon genesis|xdc|hedera|starknet)$/i;

export function feeTier(chain: string): string {
  if (/^ethereum$/i.test(chain)) return 'mainnet';
  if (/^tron$/i.test(chain)) return 'tron';
  if (/^bitcoin$/i.test(chain)) return 'bitcoin';
  if (ROLLUPS.test(chain)) return 'rollup';
  if (FAST.test(chain)) return 'fast';
  return 'other';
}

/** The chain to farm on: the first-listed chain, unless a cheaper chain is also listed and the first is mainnet. */
function pickChain(p: SnapshotProtocol): { chain: string; note: string } {
  const first = p.chains[0] ?? 'its main chain';
  if (p.chains.length > 1 && feeTier(first) === 'mainnet') {
    const cheap = p.chains.find((c) => feeTier(c) === 'rollup' || feeTier(c) === 'fast');
    if (cheap !== undefined) return { chain: cheap, note: ` (it also runs on ${first}; ${cheap} keeps gas near zero, use ${first} only if the product you want lives there)` };
  }
  return { chain: first, note: p.chains.length > 1 ? ` (DefiLlama lists ${p.chains.length} chains; ${first} is listed first)` : '' };
}

function usd(n: number): string {
  if (n >= 100) return `$${String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
  if (n >= 1) return `$${n.toFixed(n >= 10 ? 0 : 2).replace(/\.00$/, '')}`;
  return `$${n.toFixed(2)}`;
}

function kindOf(category: string | null): string {
  const c = (category ?? '').toLowerCase();
  if (/curator|allocator/.test(c)) return 'vault';
  if (/cdp/.test(c)) return 'cdp';
  if (/collateral/.test(c)) return 'collateral';
  if (/lending/.test(c)) return 'lend';
  if (/dex/.test(c)) return 'dex';
  if (/derivative|perp|option/.test(c)) return 'perp';
  if (/prediction/.test(c)) return 'predict';
  if (/rwa/.test(c)) return 'rwa';
  if (/basis|stable|cedefi/.test(c)) return 'stable';
  if (/restak|staking pool/.test(c)) return 'stake';
  if (/^chain$/.test(c)) return 'chain';
  if (/payment/.test(c)) return 'pay';
  if (/insurance/.test(c)) return 'cover';
  if (/governance/.test(c)) return 'gov';
  if (/otc/.test(c)) return 'otc';
  return 'deposit';
}

interface Action { enter: string; txs: number; operate: string; weekly: string; exit: string; extra?: string }

/** What you actually do in this category: enter, operate (the category's own risk control), repeat, exit. */
function action(kind: string, name: string, chain: string, cap: string): Action {
  switch (kind) {
    case 'collateral':
      return { enter: `Deposit ${cap} of an asset one of ${name}'s collateral vaults on ${chain} accepts, picking a vault whose deposit cap is not full.`, txs: 2, operate: 'Note the withdrawal epoch and the slashing terms of the networks the vault secures; a withdrawal waits for the epoch to end.', weekly: 'check the vault cap and add a small amount', exit: 'request a withdrawal for the next epoch' };
    case 'vault':
      return { enter: `Deposit ${cap} of USDC into the largest stablecoin vault ${name} curates on ${chain}; read its fee and which markets it lends into first.`, txs: 2, operate: 'Each week read the vault\'s allocation page: which markets hold the deposits and their utilisation. Leave if a market you would not use directly takes over 30% of the vault.', weekly: 'top up or rebalance between two of its vaults', exit: 'redeem the vault shares' };
    case 'cdp':
      return { enter: `Deposit collateral worth ${cap} into ${name} on ${chain} and mint its stablecoin at no more than 40% of the collateral value.`, txs: 3, operate: 'Set a price alert at the collateral price that would take the ratio down to 180%, and repay or top up when it fires; liquidation usually costs a 5-15% penalty (estimate).', weekly: 'repay or mint a small amount', exit: 'repay the debt and withdraw the collateral' };
    case 'lend':
      return { enter: `Supply ${cap} of USDC to ${name} on ${chain}; optionally borrow a different asset at no more than 25% loan-to-value.`, txs: 2, operate: 'Keep the health factor above 2.0 if you borrowed, and watch utilisation: above about 90%, withdrawals can wait for borrowers to repay.', weekly: 'add to the supply or repay part of the borrow', exit: 'repay any borrow, then withdraw the supply' };
    case 'dex':
      return { enter: `Add ${cap} of liquidity to one of ${name}'s deepest pools on ${chain}, a stablecoin pair where the chain has one.`, txs: 3, operate: 'If the pool is concentrated-liquidity, set the range about ±1% around the peg for a stable pair (wider for volatile pairs) and re-centre when price leaves it; out of range earns no fees.', weekly: 'make two or three swaps of $25-50', exit: 'remove the liquidity and collect fees' };
    case 'perp':
      return { enter: `Deposit ${cap} of USDC margin on ${name} on ${chain}.`, txs: 2, operate: 'Trade volume, not size: open and close small positions at 1-2x leverage with a stop on each, and read the funding rate before holding overnight. Taker fees usually run 0.02-0.06% of notional (estimate), so $10,000 of weekly volume costs about $2-6.', weekly: 'open and close one small hedged position', exit: 'close every position and withdraw margin' };
    case 'predict':
      return { enter: `Fund ${cap} on ${name} on ${chain} and spread it over three or four liquid markets that resolve inside the plan's window.`, txs: 3, operate: 'Hold each position to resolution or exit when the bid-ask spread is under 2 cents; never put more than a quarter of the stake on one outcome.', weekly: 'place or close one position', exit: 'close open positions and withdraw' };
    case 'rwa':
      return { enter: `Complete ${name}'s onboarding (RWA issuers usually ask for KYC and may set a minimum) and subscribe ${cap} to its shortest-dated product on ${chain}.`, txs: 2, operate: 'Note the NAV date and the redemption window (often T+1 to T+5, estimate) so the redemption lands before the plan ends; KYC review typically takes 1-3 business days.', weekly: 'check the NAV and the next redemption date', exit: 'request redemption at the next window' };
    case 'stable':
      return { enter: `Mint or buy ${cap} of ${name}'s yield-bearing dollar on ${chain} and stake it in the protocol's own staking contract if one is offered.`, txs: 3, operate: 'Check the peg on a DEX before every top-up and the yield source each week (funding, T-bills or LPs); pause top-ups after a week of negative funding.', weekly: 'compound or add a small amount', exit: 'unstake and redeem or sell the dollar' };
    case 'stake':
      return { enter: `Stake ${cap} of the native asset ${name} accepts on ${chain} through its own app.`, txs: 2, operate: 'Note the unbonding period and the slashing terms before committing: unstaking is not instant, so start the exit that many days before you need the funds.', weekly: 'claim and restake rewards', exit: 'start unbonding' };
    case 'chain':
      return { enter: `Bridge ${cap} onto ${chain} through its official bridge and keep about $5 of the native gas token.`, txs: 4, operate: 'Spread use over at least three different applications (a swap, a lend, an LP), since a chain-level programme would see the whole address, not one app.', weekly: 'make a handful of transactions across different apps', exit: 'bridge back through the official bridge' };
    case 'pay':
      return { enter: `Open a channel or a non-custodial wallet on ${name} funded with ${cap}, and route real payments through it.`, txs: 2, operate: 'Keep the channel balanced (inbound and outbound liquidity) so payments route; a closed channel settles on-chain.', weekly: 'send or receive two small payments', exit: 'close the channel cooperatively' };
    case 'cover':
      return { enter: `Provide ${cap} of underwriting capital to ${name} on ${chain}, or buy cover on a position you already hold.`, txs: 2, operate: 'Read which events pay out and the claims process; underwriters can lose capital when a covered event pays.', weekly: 'review the covered pools', exit: 'withdraw after the cover lock ends' };
    case 'gov':
      return { enter: `Deposit ${cap} into ${name}'s earn vault on ${chain}.`, txs: 2, operate: 'Vote in each incentive epoch and note the lock length before committing.', weekly: 'cast one vote or re-lock', exit: 'unlock at the end of the lock' };
    case 'otc':
      return { enter: `Open an account with ${name} (expect KYC) and place one small trade or loan of ${cap} on ${chain}.`, txs: 2, operate: 'Compare the quoted spread with a public venue before each trade; settlement terms decide how fast funds come back.', weekly: 'make one small trade', exit: 'settle open trades and withdraw' };
    default:
      return { enter: `Deposit ${cap} of USDC into ${name}'s main product on ${chain} and keep the receipt token in the same wallet.`, txs: 2, operate: 'Read the product page for lockups or withdrawal queues before depositing more.', weekly: 'make one deposit or withdrawal', exit: 'withdraw and return funds' };
  }
}

/** Capital from the row's own size, floored so gas stays near 1% on expensive chains. */
function capitalFor(tvl: number, tier: string): number {
  const bySize = tvl >= 1e9 ? 5000 : tvl >= 2e8 ? 2500 : tvl >= 5e7 ? 1000 : tvl >= 2e7 ? 500 : 250;
  const floor = tier === 'mainnet' || tier === 'bitcoin' ? 2000 : tier === 'tron' ? 1000 : 0;
  return Math.max(bySize, floor);
}

/** A protocol's farm plan: funding, up to three checks from its own record, entry, the category's own risk control, cadence, exit rule, budget. */
export function farmPlan(p: SnapshotProtocol, v: Valuation, family: string | null = null): Plan {
  const { chain, note } = pickChain(p);
  const tierKey = feeTier(chain);
  const tier = TIERS[tierKey]!;
  const capital = capitalFor(p.tvl_usd, tierKey);
  const age = v.age_days;
  const fresh = v.flags.includes('fresh');
  const gRel = v.growth_rel_pct;
  const falling = gRel <= -5;
  const rising = gRel >= 10;
  const thin = p.tvl_usd < 20_000_000;
  const deep = p.tvl_usd >= 1_000_000_000;
  const veteran = age !== null && age >= 730;
  // Holding window: longest for young records, shorter for veterans; a staged entry adds two weeks.
  const hold = (age === null ? 60 : age < 180 ? 90 : age < 540 ? 60 : 45) + (falling || fresh ? 14 : 0);
  const weeks = Math.ceil(hold / 7);
  const cadence = veteran ? 2 : 1; // weeks between activity
  const actions = Math.ceil(weeks / cadence);
  const kind = kindOf(p.category);
  const cap = usd(capital);
  const half = usd(capital / 2);
  const asset = tierKey === 'bitcoin' ? 'BTC' : tierKey === 'tron' ? 'USDT' : tierKey === 'mainnet' || tierKey === 'rollup' ? 'USDC' : "USDC (or the chain's native coin where USDC is not issued)";
  const a = action(kind, p.name, chain, cap);
  const g = p.change_7d;
  const week = g === null ? 'unreported' : `${g >= 0 ? '+' : ''}${g.toFixed(1)}%`;
  const steps: Step[] = [];
  let txs = 0;
  let minutes = 0;
  const add = (st: Step, t: number, m: number, fee = 0): void => { steps.push({ ...st, usd: Math.round((t * tier.gas + fee) * 100) / 100, min: m }); txs += t; minutes += m; };

  add({
    do: `Set up a fresh wallet used only for ${p.name} and fund it on ${chain}${note}: withdraw ${cap} of ${asset} from an exchange straight to ${chain} where the exchange supports it, otherwise bridge it.`,
    cost: `est. $0-2 exchange withdrawal fee, or ${usd(tier.gas * 2)}-${usd(Math.max(5, tier.gas * 4))} to bridge; fee profile: ${tier.label}`,
    time: `15 minutes; settles in ${tier.settle}`,
  }, 1, 15, 1);

  // Checks that come from this protocol's own record, at most the three that apply.
  const checks: Step[] = [];
  if (fresh) checks.push({ do: `${p.name} has been on record only ${age} days: run the exit once before sizing up. Enter with $20, then ${a.exit}, and only then deposit the rest.`, cost: `~${usd(2 * tier.gas)} of gas for the round trip (est.)`, time: '20 minutes' });
  if (thin) checks.push({ do: `TVL is only ${usdShort(p.tvl_usd)}, so the position is sized at ${cap} (${(capital / p.tvl_usd * 100).toFixed(3)}% of TVL); confirm the pool or vault shows at least 20x that in free liquidity before you enter.`, cost: 'free', time: '10 minutes' });
  if (falling) checks.push({ do: `TVL moved ${week} in the snapshot week, ${Math.abs(gRel).toFixed(0)} points behind the market's median week, so stage the entry: deposit ${half} now and the other ${half} only after a week in which TVL is flat or rising.`, cost: `one extra deposit, ~${usd(tier.gas)} of gas`, time: '10 minutes, one week apart' });
  if (rising) checks.push({ do: `TVL grew ${week} in the snapshot week, ${gRel.toFixed(0)} points ahead of the market: inflows like this can fill deposit caps, so confirm cap headroom before you bridge.`, cost: 'free', time: '5 minutes' });
  if (family !== null) checks.push({ do: `${p.name} shares its brand with ${family}. Any reward may arrive in that existing token rather than a new one, so value it at that token's price, not at this board's implied value.`, cost: 'free', time: '5 minutes' });
  if (v.flags.includes('own-dollar') || v.flags.includes('dollar')) checks.push({ do: `The product is, or wraps, a dollar token: check its peg on a DEX and its redemption terms before minting, and size the position as cash you could see redeem slowly.`, cost: 'free to check', time: '10 minutes' });
  for (const c of checks.slice(0, 3)) add(c, c.cost.includes('gas') ? 2 : 0, parseInt(c.time, 10) || 10);

  add({
    do: falling ? a.enter.split(cap).join(half) : a.enter,
    cost: `${falling ? half : cap} of capital at risk plus ~${usd(a.txs * tier.gas)} of gas for ${a.txs} transactions (est.)`,
    time: kind === 'rwa' || kind === 'otc' ? '20 minutes once onboarding clears' : '20 minutes',
  }, a.txs, 20);

  add({ do: a.operate, cost: 'free; part of running the position', time: '15 minutes up front' }, 0, 15);

  add({
    do: veteran
      ? `Every two weeks, ${a.weekly}. ${p.name} has run ${(age! / 365.25).toFixed(1)} years with no token on record, so treat the position's own return as the point and any token as a bonus.`
      : `Once a week, ${a.weekly} from the same wallet, so the address shows steady use across ${weeks} weeks. The snapshot records no rewards programme; if ${p.name} publishes one, link this wallet, never paying to check.`,
    cost: kind === 'pay' ? 'routing fees of a few cents a payment off-chain (est.)' : `~${usd(tier.gas)} of gas each time, ${usd(actions * tier.gas)} over the plan (est.)`,
    time: `10 minutes, ${actions} times over ${weeks} weeks`,
  }, kind === 'pay' ? 0 : actions, actions * 10);

  const drop = deep ? 15 : thin ? 30 : 25;
  add({
    do: `Exit rule: ${a.exit} if TVL falls more than ${drop}% in one week (the snapshot week was ${week}; ${deep ? 'a large book rarely moves that fast without a reason' : thin ? 'thin books swing, so the bar is wider' : 'a typical bar for its size'}), if an incident is announced, or once a token launches and its claim closes.`,
    cost: `~${usd(2 * tier.gas)} of gas to withdraw and return funds (est.)`,
    time: '15 minutes',
  }, 2, 15);

  const gasTotal = steps.reduce((t, st) => t + (st.usd ?? 0), 0);
  const reward = (capital * ASSUMPTIONS.airdrop_share * v.implied) / p.tvl_usd;
  const rLo = reward / v.band_x;
  const rHi = reward * v.band_x;
  add({
    do: `Budget: about ${usd(gasTotal)} of gas and fees over ${hold} days on ${cap}. If ${p.name} ever gave ${ASSUMPTIONS.airdrop_share * 100}% of this board's implied value (${usdShort(v.implied)}) to depositors pro rata to TVL, ${cap} would earn about ${usd(reward)} (${usd(rLo)}-${usd(rHi)} across the 80% band). ${reward * 1.5 < gasTotal ? 'Gas likely exceeds it: farm only if you want the position anyway.' : 'An illustration of scale, not a forecast.'}`,
    cost: `${usd(gasTotal)} total gas and fees (est.), plus the capital's opportunity cost`,
    time: `${hold} days held; about ${Math.round(minutes / 6) / 10} hours hands-on`,
  }, 0, 0);

  return {
    chain,
    fee_tier: tierKey,
    capital_usd: capital,
    gas_per_tx_usd: tier.gas,
    tx_count: txs,
    gas_total_usd: Math.round(gasTotal * 100) / 100,
    hold_days: hold,
    hands_on_minutes: minutes,
    indicative_reward_usd: Math.round(reward * 100) / 100,
    kind,
    steps,
  };
}

export function usdShort(n: number): string {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(0)}K`;
  return `$${Math.round(n)}`;
}

/** A step as one board.json string: the action, then its cost and time, kept within 20..600 characters. */
export function stepString(s: Step): string {
  let t = `${s.do} Cost: ${s.cost}. Time: ${s.time}.`;
  if (t.length > 600) t = `${t.slice(0, 597).replace(/\s+\S*$/, '')}...`;
  return t;
}
