// Farm plans. Each plan is built from the protocol's own record (category, chains, TVL, 7-day change,
// age) and the model's valuation; no protocol name is special-cased. The snapshot carries no fees, yields
// or points programmes, so every cost below is an ESTIMATE from the chain's fee profile and is labelled
// so, and no step claims a programme exists.

import type { SnapshotProtocol, Valuation } from './model.ts';
import { ASSUMPTIONS } from './model.ts';

export interface Step {
  do: string;
  cost: string;
  time: string;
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

/** The category's entry action, its transactions and the weekly action that keeps the wallet active. */
function action(kind: string, name: string, chain: string, cap: string, asset: string): { enter: string; txs: number; weekly: string; extra?: string } {
  switch (kind) {
    case 'collateral':
      return { enter: `Deposit ${cap} of an asset one of ${name}'s collateral vaults on ${chain} accepts, picking a vault whose deposit cap is not full; note its withdrawal epoch before you commit.`, txs: 2, weekly: 'check the vault cap and add a small amount' };
    case 'vault':
      return { enter: `Deposit ${cap} of USDC into the largest stablecoin vault ${name} curates on ${chain}; before signing, read which markets the vault lends into and its fee.`, txs: 2, weekly: 'top up or rebalance between two of its vaults' };
    case 'cdp':
      return { enter: `Deposit collateral worth ${cap} into ${name} on ${chain} and mint its stablecoin at no more than 40% of the collateral value, so a 50% price drop does not liquidate you.`, txs: 3, weekly: 'repay or mint a small amount' };
    case 'lend':
      return { enter: `Supply ${cap} of USDC to ${name} on ${chain}; optionally borrow a different asset at no more than 25% loan-to-value, since lenders that also borrow are often weighted more.`, txs: 2, weekly: 'add to the supply or repay part of the borrow' };
    case 'dex':
      return { enter: `Swap and add ${cap} of liquidity to one of ${name}'s deepest pools on ${chain}; a stablecoin pair, where the chain has one, keeps impermanent loss near zero.`, txs: 3, weekly: 'make two or three swaps of $25-50' };
    case 'perp':
      return { enter: `Deposit ${cap} of USDC margin on ${name} on ${chain}; trade volume, not size: open and close small positions at 1-2x leverage and keep taker fees in view.`, txs: 2, weekly: 'open and close one small hedged position', extra: 'Taker fees on perps usually run 0.02-0.06% of notional (estimate), so $10,000 of weekly volume costs about $2-6.' };
    case 'predict':
      return { enter: `Fund ${cap} on ${name} on ${chain} and spread it over three or four liquid markets rather than one bet.`, txs: 3, weekly: 'place or close one position' };
    case 'rwa':
      return { enter: `Complete ${name}'s onboarding (real-world asset issuers usually ask for KYC and may set a minimum) and subscribe ${cap} to its shortest-dated product on ${chain}.`, txs: 2, weekly: 'check the NAV and the redemption window', extra: 'KYC review typically takes 1-3 business days (estimate); redemptions can settle T+1 or slower.' };
    case 'stable':
      return { enter: `Mint or buy ${cap} of ${name}'s yield-bearing dollar on ${chain} and stake it in the protocol's own staking contract if one is offered.`, txs: 3, weekly: 'compound or add a small amount', extra: 'Basis and synthetic dollars carry funding-rate and depeg risk: check the peg on a DEX before every top-up.' };
    case 'stake':
      return { enter: `Stake ${cap} of the native asset ${name} accepts on ${chain} through its own app, and note the unbonding period before you commit.`, txs: 2, weekly: 'restake rewards' };
    case 'chain':
      return { enter: `Bridge ${cap} onto ${chain} through its official bridge, then use two or three of its applications (a swap, a lend and an LP).`, txs: 4, weekly: 'make a handful of transactions across different apps' };
    case 'pay':
      return { enter: `Open a payment channel or use a non-custodial wallet on ${name} funded with ${cap}, and route real payments through it.`, txs: 2, weekly: 'send or receive two small payments' };
    case 'cover':
      return { enter: `Provide ${cap} of underwriting capital to ${name} on ${chain}, or buy cover on a position you already hold.`, txs: 2, weekly: 'review the covered pools' };
    case 'gov':
      return { enter: `Deposit ${cap} into ${name}'s earn vault on ${chain} and take part in the incentive votes it runs.`, txs: 2, weekly: 'cast one vote or re-lock' };
    case 'otc':
      return { enter: `Open an account with ${name} (expect KYC) and place one small trade or loan of ${cap} on ${chain}.`, txs: 2, weekly: 'make one small trade' };
    default:
      return { enter: `Deposit ${cap} of USDC into ${name}'s main product on ${chain} and keep the receipt token in the same wallet.`, txs: 2, weekly: 'make one deposit or withdrawal' };
  }
}

export function farmPlan(p: SnapshotProtocol, v: Valuation): Plan {
  const { chain, note } = pickChain(p);
  const tierKey = feeTier(chain);
  const tier = TIERS[tierKey]!;
  const capital = tierKey === 'mainnet' || tierKey === 'bitcoin' ? 2000 : tierKey === 'tron' ? 1000 : 500;
  const age = v.age_days;
  const hold = age === null ? 60 : age < 180 ? 90 : age < 540 ? 60 : 45;
  const weeks = Math.ceil(hold / 7);
  const kind = kindOf(p.category);
  const cap = usd(capital);
  const asset = tierKey === 'bitcoin' ? 'BTC' : tierKey === 'tron' ? 'USDT' : tierKey === 'mainnet' || tierKey === 'rollup' ? 'USDC' : "USDC (or the chain's native coin where USDC is not issued)";
  const a = action(kind, p.name, chain, cap, tierKey === 'bitcoin' ? 'BTC' : 'USDC');
  const txCount = 1 + a.txs + weeks + 2;
  const gasTotal = txCount * tier.gas;
  const reward = (capital * ASSUMPTIONS.airdrop_share * v.implied) / p.tvl_usd;
  const g = p.change_7d;
  const minutes = 15 + 20 + weeks * 10 + 15 + 10;
  const steps: Step[] = [
    {
      do: `Set up a fresh wallet used only for ${p.name} and fund it on ${chain}${note}: withdraw ${cap} of ${asset} from an exchange straight to ${chain} where the exchange supports it, otherwise bridge it.`,
      cost: `est. $0-2 exchange withdrawal fee, or ${usd(tier.gas * 2)}-${usd(Math.max(5, tier.gas * 4))} to bridge; fee profile: ${tier.label}`,
      time: `15 minutes; settles in ${tier.settle}`,
    },
    {
      do: a.enter + (a.extra ? ` ${a.extra}` : ''),
      cost: `${cap} of capital at risk plus ~${usd(a.txs * tier.gas)} of gas for ${a.txs} transactions`,
      time: kind === 'rwa' || kind === 'otc' ? '20 minutes once onboarding clears' : '20 minutes',
    },
    {
      do: `Once a week, ${a.weekly} from the same wallet, so the address shows steady use across ${weeks} weekly snapshots rather than a single deposit.`,
      cost: `~${usd(tier.gas)} of gas a week, ${usd(weeks * tier.gas)} over the plan`,
      time: `10 minutes a week for ${weeks} weeks`,
    },
    {
      do: `Check ${p.name}'s own site and announcements for a points, quest or referral page and register the wallet if one exists. The snapshot records no programme and no token for ${p.name}, so treat any reward as unconfirmed.`,
      cost: 'free; never pay a fee or sign an approval to "check eligibility"',
      time: '10 minutes, then a minute each week',
    },
    {
      do: `Exit rule: withdraw if ${p.name}'s TVL falls more than 25% in one week (the snapshot week was ${g === null ? 'unreported' : `${g >= 0 ? '+' : ''}${g.toFixed(1)}%`}), if the contracts or team announce an incident, or once a token launches and the claim closes.`,
      cost: `~${usd(2 * tier.gas)} of gas to withdraw and return funds`,
      time: '15 minutes',
    },
    {
      do: `Budget and break-even: about ${usd(gasTotal)} of gas over ${hold} days on ${cap} at work. If ${p.name} ever gave ${Math.round(ASSUMPTIONS.airdrop_share * 1000) / 10}% of this board's implied value (${usdShort(v.implied)}) to depositors pro rata to TVL, ${cap} would earn about ${usd(reward)}; that is an illustration of scale, not a forecast.`,
      cost: `${usd(gasTotal)} total gas (est.), plus the capital's opportunity cost`,
      time: `${hold} days held; about ${Math.round(minutes / 6) / 10} hours hands-on`,
    },
  ];
  return {
    chain,
    fee_tier: tierKey,
    capital_usd: capital,
    gas_per_tx_usd: tier.gas,
    tx_count: txCount,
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
