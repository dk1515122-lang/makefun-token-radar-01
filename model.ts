/**
 * Token Radar's radar-2 model.
 *
 * Every number is derived from the sealed DefiLlama snapshot at runtime. The model has no clock,
 * no randomness and no per-protocol special cases: the same functions score every protocol, and
 * ties are broken by slug so two runs produce the same board.
 */

/** One protocol exactly as the sealed snapshot records it: ten fields, no more and no fewer. */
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

/** The sealed snapshot: its date, source, comparison floor, protocol records and watchlist. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export const MODEL_VERSION = 'radar-2';

export const SNAPSHOT_PROTOCOL_FIELDS = [
  'slug',
  'name',
  'category',
  'chains',
  'tvl_usd',
  'change_7d',
  'mcap_usd',
  'listed_at',
  'gecko_id',
  'symbol',
] as const;

const SNAPSHOT_FIELDS = ['as_of', 'source', 'floor_usd', 'protocols', 'watchlist'] as const;

/** Categories whose protocols are products of an asset that already trades, not new tokens. */
export const EXCLUDED_CATEGORIES = [
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
] as const;

/** Exchange names that mark a protocol as an exchange product when they begin its name. */
export const EXCHANGE_PREFIXES = [
  'Binance',
  'Coinbase',
  'Bybit',
  'Kraken',
  'Bitget',
  'OKX',
  'Bitfinex',
  'Gemini',
] as const;

/** Five phantom peers at the global median keep thin categories from becoming loud outliers. */
export const PHANTOM_PEERS = 5;

/** The complete radar-2 constant set; the dashboard shows this object as the sandbox note. */
export const MODEL_CONSTANTS = {
  phantom_peers: PHANTOM_PEERS,
  multiple_min: 0.05,
  multiple_max: 1.0,
  global_share_denominator: 758,
  growth_clamp_min_pct: -30,
  growth_clamp_max_pct: 60,
  growth_weight: 0.5,
  maturity_floor: 0.6,
  maturity_cap_days: 1095,
  maturity_age_weight: 0.4,
  unknown_age_days: 365,
  breadth_step: 0.02,
  breadth_chain_cap: 10,
  likelihood_floor: 0.6,
  likelihood_span: 0.4,
  likelihood_full_share: 0.35,
  risk_unseasoned_multiplier: 0.8,
  risk_unseasoned_age_below_days: 90,
  risk_unseasoned_tvl_at_least_usd: 500_000_000,
  risk_leveraged_multiplier: 0.9,
  risk_leveraged_categories: ['Basis Trading', 'Derivatives', 'Leveraged Farming'],
  peer_range_min_category_peers: 3,
} as const;

/** The universe rule, including the limitation that parentProtocol is absent from the snapshot. */
export const UNIVERSE_RULES = {
  pre_token_test: 'mcap_usd, gecko_id and symbol are all null',
  excluded_categories: EXCLUDED_CATEGORIES,
  wrapped_or_staked_words: ['wrapped', 'staked', 'staking'],
  version_marker_pattern: 'a space followed by V2, v2, 2.0 or the like at the end of the name',
  exchange_prefixes: EXCHANGE_PREFIXES,
  parent_protocol_note: 'parentProtocol is not in the snapshot, so it cannot be checked',
} as const;

/** Gas assumed for one action on a protocol's primary (first-listed) chain. */
export const GAS_TABLE = [
  { networks: ['Ethereum'], cost: '$8' },
  { networks: ['Solana'], cost: '$0.05' },
  { networks: ['Base', 'Arbitrum', 'Optimism'], cost: '$0.50' },
  { networks: ['other L2s'], cost: '$1' },
  { networks: ['other chains'], cost: '$2' },
] as const;

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const SLUG_PATTERN = /^\S{1,128}$/;
const VERSION_MARKER = / (?:v\d+(?:\.\d+)?|\d+\.\d+)$/i;
const WRAPPED_OR_STAKED = /\b(?:wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(?:Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;

type JsonObject = Record<string, unknown>;

function snapshotError(path: string, message: string): never {
  throw new Error(`snapshot: ${path} ${message}`);
}

function asObject(value: unknown, path: string): JsonObject {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    snapshotError(path, 'must be an object');
  }
  return value as JsonObject;
}

function exactKeys(object: JsonObject, keys: readonly string[], path: string): void {
  const actual = Object.keys(object).sort();
  const wanted = keys.slice().sort();
  if (actual.length !== wanted.length) {
    snapshotError(path, `must have exactly ${wanted.length} fields (${wanted.join(', ')}); found ${actual.length}`);
  }
  for (let index = 0; index < wanted.length; index += 1) {
    if (actual[index] !== wanted[index]) {
      snapshotError(path, `must have exactly the fields ${wanted.join(', ')}; found ${actual.join(', ')}`);
    }
  }
}

function stringField(object: JsonObject, key: string, path: string): string {
  const value = object[key];
  if (typeof value !== 'string' || value.trim() === '') snapshotError(`${path}.${key}`, 'must be a non-empty string');
  return value;
}

function nullableStringField(object: JsonObject, key: string, path: string): string | null {
  const value = object[key];
  if (value === null) return null;
  if (typeof value !== 'string' || value.trim() === '') snapshotError(`${path}.${key}`, 'must be a non-empty string or null');
  return value;
}

function finiteNumberField(object: JsonObject, key: string, path: string): number {
  const value = object[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) snapshotError(`${path}.${key}`, 'must be a finite number');
  return value;
}

function nullableNumberField(object: JsonObject, key: string, path: string): number | null {
  const value = object[key];
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) snapshotError(`${path}.${key}`, 'must be a finite number or null');
  return value;
}

/** A date at UTC midnight as a whole day number, or null when the text is not a real calendar date. */
export function dateToDayNumber(value: string): number | null {
  const match = DATE_PATTERN.exec(value);
  if (match === null) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const millis = Date.UTC(year, month - 1, day);
  const date = new Date(millis);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return Math.floor(millis / 86_400_000);
}

function dateStringField(object: JsonObject, key: string, path: string): string {
  const value = stringField(object, key, path);
  if (dateToDayNumber(value) === null) snapshotError(`${path}.${key}`, 'must be a YYYY-MM-DD calendar date');
  return value;
}

function nullableDateStringField(object: JsonObject, key: string, path: string): string | null {
  const value = nullableStringField(object, key, path);
  if (value !== null && dateToDayNumber(value) === null) snapshotError(`${path}.${key}`, 'must be a YYYY-MM-DD calendar date or null');
  return value;
}

function chainsField(object: JsonObject, key: string, path: string): string[] {
  const value = object[key];
  if (!Array.isArray(value)) snapshotError(`${path}.${key}`, 'must be an array of chain names');
  const chains: string[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const chain = value[index];
    if (typeof chain !== 'string' || chain.trim() === '') snapshotError(`${path}.${key}[${index}]`, 'must be a non-empty string');
    chains.push(chain);
  }
  return chains;
}

function protocolAt(value: unknown, path: string): SnapshotProtocol {
  const object = asObject(value, path);
  exactKeys(object, SNAPSHOT_PROTOCOL_FIELDS, path);
  const slug = stringField(object, 'slug', path);
  if (!SLUG_PATTERN.test(slug)) snapshotError(`${path}.slug`, 'must be 1 to 128 characters with no whitespace');
  const tvl = finiteNumberField(object, 'tvl_usd', path);
  if (tvl < 0) snapshotError(`${path}.tvl_usd`, 'must not be negative');
  const mcap = nullableNumberField(object, 'mcap_usd', path);
  return {
    slug,
    name: stringField(object, 'name', path),
    category: nullableStringField(object, 'category', path),
    chains: chainsField(object, 'chains', path),
    tvl_usd: tvl,
    change_7d: nullableNumberField(object, 'change_7d', path),
    mcap_usd: mcap,
    listed_at: nullableDateStringField(object, 'listed_at', path),
    gecko_id: nullableStringField(object, 'gecko_id', path),
    symbol: nullableStringField(object, 'symbol', path),
  };
}

/**
 * Parse and strictly validate the sealed snapshot. Missing fields, unknown fields, wrong types and
 * duplicate slugs are refused rather than silently repaired.
 */
export function parseSnapshot(text: string): Snapshot {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`snapshot: not valid JSON: ${detail}`);
  }
  const root = asObject(parsed, 'root');
  exactKeys(root, SNAPSHOT_FIELDS, 'root');
  const asOf = dateStringField(root, 'as_of', 'root');
  const source = stringField(root, 'source', 'root');
  const floor = finiteNumberField(root, 'floor_usd', 'root');
  if (floor <= 0) snapshotError('root.floor_usd', 'must be positive');

  const rawProtocols = root.protocols;
  if (!Array.isArray(rawProtocols) || rawProtocols.length === 0) snapshotError('root.protocols', 'must be a non-empty array');
  const protocols: SnapshotProtocol[] = [];
  const slugs = new Set<string>();
  for (let index = 0; index < rawProtocols.length; index += 1) {
    const protocol = protocolAt(rawProtocols[index], `root.protocols[${index}]`);
    if (slugs.has(protocol.slug)) snapshotError(`root.protocols[${index}].slug`, `duplicates ${protocol.slug}`);
    slugs.add(protocol.slug);
    protocols.push(protocol);
  }

  const rawWatchlist = root.watchlist;
  if (!Array.isArray(rawWatchlist)) snapshotError('root.watchlist', 'must be an array of slugs');
  const watchlist: string[] = [];
  const watched = new Set<string>();
  for (let index = 0; index < rawWatchlist.length; index += 1) {
    const slug = rawWatchlist[index];
    if (typeof slug !== 'string' || slug.trim() === '') snapshotError(`root.watchlist[${index}]`, 'must be a non-empty slug');
    if (watched.has(slug)) snapshotError(`root.watchlist[${index}]`, `duplicates ${slug}`);
    if (!slugs.has(slug)) snapshotError(`root.watchlist[${index}]`, `names unknown protocol ${slug}`);
    watched.add(slug);
    watchlist.push(slug);
  }

  return { as_of: asOf, source, floor_usd: floor, protocols, watchlist };
}

/** One category's evidence, computed from the snapshot's live peers. */
export interface CategoryCalibration {
  category: string | null;
  all_in_category: number;
  live_peers_n: number;
  raw_median: number | null;
  shrunk_multiple: number;
  likelihood: number;
  p25: number | null;
  p75: number | null;
}

/** The global reference that every thin category is shrunk toward. */
export interface GlobalCalibration {
  total_protocols: number;
  live_peers_n: number;
  share_global: number;
  median_multiple: number;
  p25: number;
  p75: number;
}

/** The full calibration table and its global anchor. */
export interface CalibrationTable {
  global: GlobalCalibration;
  categories: CategoryCalibration[];
}

export interface BoardModel {
  multiple: number;
  multiple_peers_n: number;
  multiple_raw_median: number | null;
  growth_pct: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  likelihood: number;
  breadth_multiplier: number;
  risk_multiplier: number;
  risk_reasons: string[];
  peer_low_usd: number;
  peer_high_usd: number;
  peer_range_source: 'category' | 'global';
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number;
  implied_value_usd: number;
  token_status: 'pre-token';
  watchlist: boolean;
  model: BoardModel;
  farm_steps: string[];
}

export interface LiveRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number;
  mcap_tvl: number | null;
  change_7d: number | null;
  listed_at: string | null;
  token_status: 'live';
}

export interface SetAsideRow {
  slug: string;
  name: string;
  category: string | null;
  reason: string;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  total_protocols: number;
  pre_token_loose: number;
  board_size: number;
  watchlist_size: number;
  watchlist_covered: number;
  set_aside_size: number;
  live_size: number;
  watchlist: string[];
  model: {
    version: string;
    constants: typeof MODEL_CONSTANTS;
    universe: typeof UNIVERSE_RULES;
    gas_table: typeof GAS_TABLE;
  };
  calibration_global: GlobalCalibration;
  calibration: CategoryCalibration[];
  rows: BoardRow[];
  live: LiveRow[];
  set_aside: SetAsideRow[];
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/** Median of a copy of the values, averaging the two middle values when the count is even. */
export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle] as number;
  return ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2;
}

/** The rank-indexed percentile used by the design: sorted[floor(p * n)], with no interpolation. */
export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.floor(p * sorted.length)));
  return sorted[index] as number;
}

/** A protocol is live evidence when the snapshot records a market cap and positive TVL. */
export function isLiveToken(protocol: SnapshotProtocol): boolean {
  return protocol.mcap_usd !== null && protocol.tvl_usd > 0;
}

/** Market cap divided by TVL for live evidence; null when the market cap is absent or TVL is zero. */
export function marketToTvl(protocol: SnapshotProtocol): number | null {
  if (protocol.mcap_usd === null || protocol.tvl_usd <= 0) return null;
  return protocol.mcap_usd / protocol.tvl_usd;
}

/**
 * Calibrate every category from the snapshot's own live peers. A category multiple is the median
 * mcap/TVL of its live peers, shrunk toward the global median with five phantom peers and clamped
 * to [0.05, 1.0]. Likelihood is the category's token-bearing share, shrunk the same way.
 */
export function calibrateCategories(snapshot: Snapshot): CalibrationTable {
  const live = snapshot.protocols.filter(isLiveToken);
  const ratios = live.map((protocol) => marketToTvl(protocol) as number);
  const globalMedian = median(ratios);
  const globalP25 = percentile(ratios, 0.25);
  const globalP75 = percentile(ratios, 0.75);
  if (globalMedian === null || globalP25 === null || globalP75 === null) {
    throw new Error('radar: the snapshot has no live-token evidence to calibrate from');
  }
  const shareGlobal = live.length / snapshot.protocols.length;

  const byCategory = new Map<string | null, SnapshotProtocol[]>();
  for (const protocol of snapshot.protocols) {
    const rows = byCategory.get(protocol.category);
    if (rows === undefined) byCategory.set(protocol.category, [protocol]);
    else rows.push(protocol);
  }

  const categories: CategoryCalibration[] = [];
  const categoryNames = [...byCategory.keys()].sort((a, b) => {
    if (a === b) return 0;
    if (a === null) return -1;
    if (b === null) return 1;
    return a < b ? -1 : a > b ? 1 : 0;
  });
  for (const category of categoryNames) {
    const rows = byCategory.get(category) as SnapshotProtocol[];
    const categoryLive = rows.filter(isLiveToken);
    const categoryRatios = categoryLive.map((protocol) => marketToTvl(protocol) as number);
    const n = categoryLive.length;
    const rawMedian = median(categoryRatios);
    const shrunk = n > 0 ? (n * (rawMedian as number) + PHANTOM_PEERS * globalMedian) / (n + PHANTOM_PEERS) : globalMedian;
    const shrunkShare = (n + PHANTOM_PEERS * shareGlobal) / (rows.length + PHANTOM_PEERS);
    categories.push({
      category,
      all_in_category: rows.length,
      live_peers_n: n,
      raw_median: rawMedian,
      shrunk_multiple: clamp(shrunk, 0.05, 1.0),
      likelihood: 0.6 + 0.4 * Math.min(1, shrunkShare / 0.35),
      p25: percentile(categoryRatios, 0.25),
      p75: percentile(categoryRatios, 0.75),
    });
  }

  return {
    global: {
      total_protocols: snapshot.protocols.length,
      live_peers_n: live.length,
      share_global: shareGlobal,
      median_multiple: globalMedian,
      p25: globalP25,
      p75: globalP75,
    },
    categories,
  };
}

function calibrationFor(table: CalibrationTable, category: string | null): CategoryCalibration {
  const found = table.categories.find((row) => row.category === category);
  if (found !== undefined) return found;
  const shareGlobal = table.global.share_global;
  return {
    category,
    all_in_category: 0,
    live_peers_n: 0,
    raw_median: null,
    shrunk_multiple: table.global.median_multiple,
    likelihood: 0.6 + 0.4 * Math.min(1, shareGlobal / 0.35),
    p25: null,
    p75: null,
  };
}

/** A protocol is pre-token when market cap, CoinGecko id and ticker symbol are all absent. */
export function isPreToken(protocol: SnapshotProtocol): boolean {
  return protocol.mcap_usd === null && protocol.gecko_id === null && protocol.symbol === null;
}

export function hasVersionMarker(name: string): boolean {
  return VERSION_MARKER.test(name);
}

export function hasWrappedOrStakedWord(name: string): boolean {
  return WRAPPED_OR_STAKED.test(name);
}

export function hasExchangePrefix(name: string): boolean {
  return EXCHANGE_PREFIX.test(name);
}

export function categoryIsExcluded(category: string | null): boolean {
  if (category === null) return false;
  return (EXCLUDED_CATEGORIES as readonly string[]).includes(category);
}

/**
 * The strict 198-style board rule: pre-token, category not a bridge/staking wrapper/CEX, no whole
 * word wrapped/staked/staking in the name, no whole-word version marker, no exchange prefix.
 */
export function isRankable(protocol: SnapshotProtocol): boolean {
  return (
    isPreToken(protocol) &&
    !categoryIsExcluded(protocol.category) &&
    !hasWrappedOrStakedWord(protocol.name) &&
    !hasVersionMarker(protocol.name) &&
    !hasExchangePrefix(protocol.name)
  );
}

/**
 * Why a pre-token protocol sits outside the ranked board, for the transparency list. Versioned
 * pools and CEX products are outside the loose 289 universe itself, so this returns null for them.
 */
export function setAsideReason(protocol: SnapshotProtocol): string | null {
  if (!isPreToken(protocol)) return null;
  if (protocol.category === 'CEX' || hasVersionMarker(protocol.name)) return null;
  if (isRankable(protocol)) return null;
  if (protocol.category === 'Bridge' || protocol.category === 'Canonical Bridge') return 'bridge';
  if (protocol.category === 'Liquid Staking' || protocol.category === 'Liquid Restaking') return 'liquid staking';
  if (protocol.category === 'Restaked BTC' || hasWrappedOrStakedWord(protocol.name)) return 'wrapped or staked product';
  if (hasExchangePrefix(protocol.name)) return 'exchange product';
  return null;
}

/** Whole days from a protocol's listing date to the snapshot date; null when the date is unknown. */
export function ageDays(protocol: SnapshotProtocol, asOf: string): number | null {
  if (protocol.listed_at === null) return null;
  const listed = dateToDayNumber(protocol.listed_at);
  const today = dateToDayNumber(asOf);
  if (listed === null || today === null) return null;
  return today - listed;
}

/** Age used by the formula: an unknown listing date is a stated 365-day assumption. */
export function effectiveAgeDays(protocol: SnapshotProtocol, asOf: string): number {
  const age = ageDays(protocol, asOf);
  return age === null ? MODEL_CONSTANTS.unknown_age_days : age;
}

/**
 * Decompose one protocol's model. The same function scores every protocol; no name is special-cased.
 * The growth clamp is [-30, 60] percent, maturity saturates at 1095 days, breadth is capped at ten
 * chains, and risk applies only the two named rules.
 */
export function modelFactors(protocol: SnapshotProtocol, calibration: CalibrationTable, asOf: string): BoardModel {
  const category = calibrationFor(calibration, protocol.category);
  const n = category.live_peers_n;
  const multiple = category.shrunk_multiple;
  const rawChange = protocol.change_7d ?? 0;
  const growthPct = clamp(rawChange, MODEL_CONSTANTS.growth_clamp_min_pct, MODEL_CONSTANTS.growth_clamp_max_pct);
  const growthMultiplier = 1 + (growthPct / 100) * MODEL_CONSTANTS.growth_weight;
  const age = effectiveAgeDays(protocol, asOf);
  const maturityMultiplier =
    MODEL_CONSTANTS.maturity_floor +
    (Math.max(0, Math.min(age, MODEL_CONSTANTS.maturity_cap_days)) / MODEL_CONSTANTS.maturity_cap_days) *
      MODEL_CONSTANTS.maturity_age_weight;
  const breadthMultiplier = 1 + MODEL_CONSTANTS.breadth_step * Math.min(protocol.chains.length, MODEL_CONSTANTS.breadth_chain_cap);

  let riskMultiplier = 1;
  const riskReasons: string[] = [];
  if (age < MODEL_CONSTANTS.risk_unseasoned_age_below_days && protocol.tvl_usd >= MODEL_CONSTANTS.risk_unseasoned_tvl_at_least_usd) {
    riskMultiplier *= MODEL_CONSTANTS.risk_unseasoned_multiplier;
    riskReasons.push('unseasoned scale (age under 90 days and TVL at least $500M): x0.8');
  }
  if (protocol.category !== null && (MODEL_CONSTANTS.risk_leveraged_categories as readonly string[]).includes(protocol.category)) {
    riskMultiplier *= MODEL_CONSTANTS.risk_leveraged_multiplier;
    riskReasons.push('leveraged category: x0.9');
  }

  const useCategoryPeers = n >= MODEL_CONSTANTS.peer_range_min_category_peers;
  const lowRatio = useCategoryPeers ? (category.p25 as number) : calibration.global.p25;
  const highRatio = useCategoryPeers ? (category.p75 as number) : calibration.global.p75;

  return {
    multiple,
    multiple_peers_n: n,
    multiple_raw_median: category.raw_median,
    growth_pct: growthPct,
    growth_multiplier: growthMultiplier,
    maturity_multiplier: maturityMultiplier,
    likelihood: category.likelihood,
    breadth_multiplier: breadthMultiplier,
    risk_multiplier: riskMultiplier,
    risk_reasons: riskReasons,
    peer_low_usd: Math.round(protocol.tvl_usd * lowRatio),
    peer_high_usd: Math.round(protocol.tvl_usd * highRatio),
    peer_range_source: useCategoryPeers ? 'category' : 'global',
  };
}

export interface ScoredProtocol {
  implied_value_usd: number;
  model: BoardModel;
}

/** The integer implied value and every multiplier that produced it. */
export function scoreProtocol(protocol: SnapshotProtocol, calibration: CalibrationTable, asOf: string): ScoredProtocol {
  const model = modelFactors(protocol, calibration, asOf);
  const unrounded =
    protocol.tvl_usd *
    model.multiple *
    model.growth_multiplier *
    model.maturity_multiplier *
    model.likelihood *
    model.breadth_multiplier *
    model.risk_multiplier;
  return { implied_value_usd: Math.max(1, Math.round(unrounded)), model };
}

/** The model's implied launch value in whole dollars, always at least 1. */
export function impliedValue(protocol: SnapshotProtocol, calibration: CalibrationTable, asOf: string): number {
  return scoreProtocol(protocol, calibration, asOf).implied_value_usd;
}

const OTHER_L2_CHAINS = new Set([
  'polygon',
  'polygon zkevm',
  'arbitrum nova',
  'starknet',
  'linea',
  'scroll',
  'mantle',
  'blast',
  'metis',
  'mode',
  'manta',
  'zora',
  'taiko',
  'boba',
  'lisk',
  'unichain',
  'ink',
  'soneium',
  'world chain',
  'op_bnb',
  'fraxtal',
  'kroma',
  'morph',
  'megaeth',
  'abstract',
  'apechain',
  'swellchain',
  'corn',
  'bob',
  'plume mainnet',
  'sophon',
  'zircuit',
  'x layer',
]);

/** Cash to put at risk for one farm, by TVL tier from the design. */
export function capitalTier(tvlUsd: number): number {
  if (tvlUsd >= 5_000_000_000) return 250;
  if (tvlUsd >= 1_000_000_000) return 150;
  if (tvlUsd >= 100_000_000) return 100;
  return 50;
}

/** One action's gas assumption on the protocol's primary chain. */
export function gasForChain(chain: string): string {
  const key = chain.toLowerCase();
  if (key === 'ethereum') return '$8';
  if (key === 'solana') return '$0.05';
  if (key === 'base' || key === 'arbitrum' || key === 'optimism') return '$0.50';
  if (OTHER_L2_CHAINS.has(key) || key.includes('zk') || key.includes('rollup')) return '$1';
  return '$2';
}

/** Days to hold a position, by the protocol's effective age. */
export function holdDays(age: number): number {
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

function categoryAction(protocol: SnapshotProtocol, capital: number): string {
  const category = (protocol.category ?? 'uncategorized').toLowerCase();
  if (category.includes('bridge')) return `bridge $${capital} of assets`;
  if (category.includes('staking') || category.includes('restaking')) return `stake $${capital} of the native asset`;
  if (category.includes('lend') || category.startsWith('cdp') || category.includes('collateral')) {
    return `supply $${capital} as collateral`;
  }
  if (category.includes('prediction')) return `fund a $${capital} position and take one market position`;
  if (category.includes('curator') || category.includes('allocator')) return `deposit $${capital} into the protocol's vault`;
  if (category.includes('stable')) return `mint or deposit $${capital} of the stable asset`;
  if (category.includes('rwa')) return `mint $${capital} of the yield-bearing RWA asset`;
  if (category.includes('insurance')) return `buy $${capital} of cover`;
  if (
    category.includes('perp') ||
    category.includes('derivative') ||
    category.includes('basis') ||
    category.includes('leveraged') ||
    category.includes('option') ||
    category.includes('synthetic')
  ) {
    return `deposit $${capital} of margin and place a small hedge`;
  }
  if (category.includes('dex') || category.includes('yield') || category.includes('farm') || category.includes('liquidity')) {
    return `provide $${capital} of liquidity`;
  }
  return `deposit $${capital} of USDC`;
}

/**
 * Six deterministic farm steps built only from the protocol's own record: a TVL capital tier, gas
 * for the primary chain, hold days from age, the category action map, a points-hygiene rule and a
 * farm log. Every step states both Cost and Time and stays within 20..600 characters.
 */
export function farmSteps(protocol: SnapshotProtocol, asOf: string): string[] {
  const capital = capitalTier(protocol.tvl_usd);
  const primaryChain = protocol.chains[0] ?? 'unknown';
  const gas = gasForChain(primaryChain);
  const age = effectiveAgeDays(protocol, asOf);
  const hold = holdDays(age);
  const action = categoryAction(protocol, capital);
  return [
    'Create a fresh wallet for this farm and store its seed phrase offline; never reuse a wallet that holds unrelated funds. Cost: $0. Time: 10 minutes.',
    `Use ${protocol.name} on ${primaryChain} to ${action}. Cost: $${capital} position plus ${gas} of gas. Time: 20 minutes.`,
    `Repeat one qualifying ${protocol.category ?? 'uncategorized'} action weekly for four weeks to build a clean protocol-native record. Cost: ${gas} gas per week. Time: 15 minutes per week.`,
    `Hold the position for at least ${hold} days and keep it in the same wallet. Cost: $0 in fees beyond position risk. Time: ${hold} days.`,
    `Claim points only from the protocol's own points page, never pay to claim, and ignore unsolicited links. Cost: $0 unless a claim is on-chain, then about ${gas}. Time: 10 minutes.`,
    'Keep a farm log of dates, actions, transaction hashes, costs and screenshots for every step. Cost: $0. Time: 5 minutes.',
  ];
}

/** The live-token table: top 24 by market cap, never mixed into the ranked board, CEX excluded. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((protocol) => isLiveToken(protocol) && protocol.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd as number) - (a.mcap_usd as number) || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, 24)
    .map((protocol, index) => ({
      rank: index + 1,
      slug: protocol.slug,
      name: protocol.name,
      category: protocol.category,
      chains: protocol.chains.slice(),
      tvl_usd: protocol.tvl_usd,
      mcap_usd: protocol.mcap_usd as number,
      mcap_tvl: marketToTvl(protocol),
      change_7d: protocol.change_7d,
      listed_at: protocol.listed_at,
      token_status: 'live',
    }));
}

/** The 91 pre-token protocols kept off the board, each with one transparency reason. */
export function setAsideRows(snapshot: Snapshot): SetAsideRow[] {
  const rows: SetAsideRow[] = [];
  for (const protocol of snapshot.protocols) {
    const reason = setAsideReason(protocol);
    if (reason !== null) rows.push({ slug: protocol.slug, name: protocol.name, category: protocol.category, reason });
  }
  return rows.sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
}

/**
 * Build the ranked board: every strictly rankable protocol, ranks 1..N by implied value, with ties
 * broken by slug ascending.
 */
export function buildBoard(snapshot: Snapshot, calibration: CalibrationTable = calibrateCategories(snapshot)): BoardRow[] {
  const watched = new Set(snapshot.watchlist);
  const rows: BoardRow[] = snapshot.protocols.filter(isRankable).map((protocol) => {
    const scored = scoreProtocol(protocol, calibration, snapshot.as_of);
    return {
      rank: 0,
      slug: protocol.slug,
      name: protocol.name,
      category: protocol.category,
      chains: protocol.chains.slice(),
      tvl_usd: protocol.tvl_usd,
      change_7d: protocol.change_7d,
      mcap_usd: protocol.mcap_usd,
      listed_at: protocol.listed_at,
      age_days: effectiveAgeDays(protocol, snapshot.as_of),
      implied_value_usd: scored.implied_value_usd,
      token_status: 'pre-token',
      watchlist: watched.has(protocol.slug),
      model: scored.model,
      farm_steps: farmSteps(protocol, snapshot.as_of),
    };
  });
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  for (let index = 0; index < rows.length; index += 1) rows[index]!.rank = index + 1;
  return rows;
}

/** Build the ranked board and the full data object the dashboard reads. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const calibration = calibrateCategories(snapshot);
  const board = buildBoard(snapshot, calibration);

  const boardSlugs = new Set(board.map((row) => row.slug));
  const covered = snapshot.watchlist.filter((slug) => boardSlugs.has(slug)).length;
  const preTokenLoose = snapshot.protocols.filter(
    (protocol) => isPreToken(protocol) && protocol.category !== 'CEX' && !hasVersionMarker(protocol.name),
  ).length;
  const live = liveRows(snapshot);
  const setAside = setAsideRows(snapshot);
  if (preTokenLoose !== board.length + setAside.length) {
    throw new Error(
      `radar: universe drift: ${preTokenLoose} loose pre-token protocols but ${board.length} ranked plus ${setAside.length} set aside`,
    );
  }
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    total_protocols: snapshot.protocols.length,
    pre_token_loose: preTokenLoose,
    board_size: board.length,
    watchlist_size: snapshot.watchlist.length,
    watchlist_covered: covered,
    set_aside_size: setAside.length,
    live_size: live.length,
    watchlist: snapshot.watchlist.slice(),
    model: {
      version: MODEL_VERSION,
      constants: MODEL_CONSTANTS,
      universe: UNIVERSE_RULES,
      gas_table: GAS_TABLE,
    },
    calibration_global: calibration.global,
    calibration: calibration.categories,
    rows: board,
    live,
    set_aside: setAside,
  };
  return { board, radar };
}

/** The static dashboard's data file: one global assignment and a trailing newline. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}

/**
 * A gate-shaped self-check. Returns null when the board has full watchlist coverage, ranks 1..N,
 * non-increasing and not-all-equal implied values, and 3..12 farm steps of 20..600 characters.
 */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (!Array.isArray(board)) return 'board is not an array';
  if (board.length < 100 || board.length > 4000) return `board holds ${board.length} rows, outside the gate's 100..4000`;

  const expected = new Set(snapshot.protocols.filter(isRankable).map((protocol) => protocol.slug));
  const seen = new Set<string>();
  let previous = Number.POSITIVE_INFINITY;
  for (let index = 0; index < board.length; index += 1) {
    const row = board[index] as BoardRow;
    if (row.rank !== index + 1) return `row ${index + 1} has rank ${String(row.rank)}, not ${index + 1}`;
    if (!SLUG_PATTERN.test(row.slug)) return `row ${index + 1} has an invalid slug: ${String(row.slug)}`;
    if (seen.has(row.slug)) return `row ${index + 1} repeats slug ${row.slug}`;
    seen.add(row.slug);
    if (!expected.has(row.slug)) return `row ${index + 1} (${row.slug}) is not strictly rankable`;
    if (row.token_status !== 'pre-token') return `row ${index + 1} (${row.slug}) is not marked pre-token`;
    if (!Number.isSafeInteger(row.implied_value_usd) || row.implied_value_usd <= 0) {
      return `row ${index + 1} (${row.slug}) has a non-positive or non-integer implied value`;
    }
    if (row.implied_value_usd > previous) return `row ${index + 1} (${row.slug}) breaks the non-increasing implied order`;
    previous = row.implied_value_usd;
    if (!Array.isArray(row.farm_steps) || row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `row ${index + 1} (${row.slug}) has ${Array.isArray(row.farm_steps) ? row.farm_steps.length : 'no'} farm steps, outside 3..12`;
    }
    for (let step = 0; step < row.farm_steps.length; step += 1) {
      const text = row.farm_steps[step];
      if (typeof text !== 'string' || text.length < 20 || text.length > 600) {
        return `row ${index + 1} (${row.slug}) farm step ${step + 1} is outside 20..600 characters`;
      }
      if (!text.includes('Cost:') || !text.includes('Time:')) {
        return `row ${index + 1} (${row.slug}) farm step ${step + 1} lacks Cost or Time`;
      }
    }
  }

  const covered = snapshot.watchlist.filter((slug) => seen.has(slug)).length;
  if (covered !== snapshot.watchlist.length) {
    const missing = snapshot.watchlist.filter((slug) => !seen.has(slug));
    return `watchlist coverage is ${covered}/${snapshot.watchlist.length}; missing ${missing.join(', ')}`;
  }
  if (seen.size !== expected.size) {
    const missing = [...expected].filter((slug) => !seen.has(slug));
    return `board holds ${seen.size} of ${expected.size} strictly rankable protocols; missing ${missing.join(', ')}`;
  }
  if (board.length > 1 && board.every((row) => row.implied_value_usd === (board[0] as BoardRow).implied_value_usd)) {
    return 'every implied value is equal; the board is not a ranking';
  }
  return null;
}
