// P1 拡張: 経済モデルの純粋関数層
// reducer.ts を肥大化させないため、株式・配当のロジックはここに集約する。
// 既存ゲーム挙動を破壊しないよう、本ファイルの関数はすべて副作用なしの計算関数として実装する。

import type {
  ColorGroup,
  ColorGroupStock,
  EconomyStatus,
  GameState,
  Player,
} from './types';
import {
  applyEconomyFactor,
  isMacroEconomyEnabled,
} from './systems/macroEconomy';
import {
  composeBubblePrice,
  isBehavioralBiasActive,
  isBubbleEffective,
} from './systems/behavioralBias';
import { STOCK_TOTAL_SHARES } from './schema';

export { STOCK_TOTAL_SHARES };

// TODO: balance review — マジックナンバーは将来のバランス調整で見直す
export const STOCK_INITIAL_PRICE = 100;
export const DIVIDEND_RATE_PCT = 10; // 家賃の 10% を株主に配当

// 株価は需要供給モデル: 1株売買ごとに価格を ±PRICE_DELTA_PER_SHARE 変動させる
// （買い = 市場から株が減る = 価格上昇、売り = 市場へ株が戻る = 価格下降）。
// 株価の下限を STOCK_MIN_PRICE で保証することで、暴落時の負値・無料化を回避。
export const PRICE_DELTA_PER_SHARE = 5;
export const STOCK_MIN_PRICE = 10;

// 家・ホテル建設による株価ブースト: 物件価値向上 = そのエリアの株価上昇
// （売却時は下降）。手番の終わりに反映する。子供向けメタファー: 「家をたてたら、おうえんカードが人気に！」
export const HOUSE_PRICE_BOOST = 15;

// 既存のすべての ColorGroup を列挙（types.ts と一致）
export const STOCK_COLOR_GROUPS: ColorGroup[] = [
  'brown',
  'lightblue',
  'pink',
  'orange',
  'red',
  'yellow',
  'green',
  'blue',
  'railroad',
];

export function isStocksEnabled(state: GameState): boolean {
  return state.features?.stocks === true;
}

// 株式市場の初期状態を作成
export function createInitialStockMarket(): Record<
  ColorGroup,
  ColorGroupStock
> {
  const market = {} as Record<ColorGroup, ColorGroupStock>;
  for (const color of STOCK_COLOR_GROUPS) {
    market[color] = {
      color,
      pricePerShare: STOCK_INITIAL_PRICE,
      totalShares: STOCK_TOTAL_SHARES,
      bankShares: STOCK_TOTAL_SHARES,
    };
  }
  return market;
}

// 指定プレイヤーの指定カラーグループにおける株の保有比率（0-1）を返す
// 現在は未使用。株主行動（アクティビスト・プロキシファイト）の拡張（Issue #823）で保有比率の
// 算出元として使う想定のため残している。Knip の未使用 export 検出から除外する。
/** @public */
export function getStockHoldingRatio(
  color: ColorGroup,
  player: Player,
): number {
  const shares = player.stocks?.[color] ?? 0;
  if (shares <= 0) return 0;
  return shares / STOCK_TOTAL_SHARES;
}

// 株価変動: 現在価格に金額デルタを加算し、下限 STOCK_MIN_PRICE でクランプする純粋関数。
// 売買ブーストには `sharesDelta * PRICE_DELTA_PER_SHARE` を、
// 家・ホテル建設ブーストには、その手番の `±HOUSE_PRICE_BOOST` の合計を渡す。
export function calculateNextPrice(
  currentPrice: number,
  priceDelta: number,
): number {
  return Math.max(currentPrice + priceDelta, STOCK_MIN_PRICE);
}

/**
 * 家・ホテルの建設・売却による値動きを、手番の終わりまで保留する。
 * すぐ株価へ反映すると、同じ手番の株の売買と組み合わせて所持金を増やせる。
 * @param stockMarket 現在の株式市場
 * @param color 建設・売却した物件のカラーグループ
 * @param delta 株価の変化額（建設は正、売却は負）
 * @returns 値動きを保留に加えた市場。対象の市場が無ければ元のまま
 */
export function addPendingHouseBoost(
  stockMarket: GameState['stockMarket'],
  color: ColorGroup,
  delta: number,
): GameState['stockMarket'] {
  const market = stockMarket?.[color];
  if (!market) return stockMarket;
  return {
    ...stockMarket,
    [color]: {
      ...market,
      pendingHouseBoost: (market.pendingHouseBoost ?? 0) + delta,
    },
  };
}

/**
 * 保留していた家・ホテルの値動きを株価へ反映し、保留を空にする。
 * @param stockMarket 現在の株式市場
 * @returns 反映後の市場。保留が無ければ元のまま
 */
export function settleHouseBoosts(
  stockMarket: GameState['stockMarket'],
): GameState['stockMarket'] {
  if (!stockMarket) return stockMarket;
  let next = stockMarket;
  for (const market of Object.values(stockMarket)) {
    const { pendingHouseBoost, ...rest } = market;
    if (pendingHouseBoost === undefined) continue;
    next = {
      ...next,
      [market.color]: {
        ...rest,
        pricePerShare: calculateNextPrice(
          market.pricePerShare,
          pendingHouseBoost,
        ),
      },
    };
  }
  return next;
}

// 景気を加味した実効株価を返す純粋関数。
//
// `pricePerShare`（基準価格）は需給・建設のみで変動し景気の影響を受けない素の価格とし、
// 売買・清算・表示で実際に用いる価格はここで景気乗数を掛けて算出する。
// これにより不況・金融危機で下がった株価は、景気回復とともに乗数が戻り
// 自動的に元の水準へ戻る（片道の暴落処理に頼らない対称的な設計）。
// `status` 未指定（macroEconomy 無効）なら基準価格をそのまま返し、既存挙動と完全互換。
export function getEffectiveStockPrice(
  basePrice: number,
  status?: EconomyStatus,
): number {
  if (!status) return basePrice;
  return applyEconomyFactor(basePrice, status);
}

// ゲーム状態から株価評価に用いる景気ステータスを導出する。
// macroEconomy 無効時は `undefined`（景気補正なし）を返す。
export function getPricingEconomyStatus(
  state: GameState,
): EconomyStatus | undefined {
  return isMacroEconomyEnabled(state) ? state.economyStatus : undefined;
}

// 指定した色のバブルが、この手番の買い価格に効くかを返す。
// 機能 OFF（behavioralBias・stocks のいずれか）なら常に false で、既存挙動と完全互換。
// 開始と同じ手番は false（isBubbleEffective）。売り・清算・担保評価はバブルを掛けない
// （side の規約。買い価格だけが buy、それ以外は sell）。
export function isStockBubbleEffective(
  state: GameState,
  color: ColorGroup,
): boolean {
  if (!isBehavioralBiasActive(state.features)) return false;
  return isBubbleEffective(
    state.behavioralBias ?? {},
    color,
    state.turnCount ?? 0,
  );
}

/**
 * 次の 1 株の買い価格（バブル乗数あり）を返す。画面の表示に使う。
 * @param state ゲーム状態
 * @param color 銘柄のカラーグループ
 * @returns 買い価格。市場が無ければ 0
 */
export function getStockBuyPrice(state: GameState, color: ColorGroup): number {
  const market = state.stockMarket?.[color];
  if (!market) return 0;
  return stockBuyPriceAt(state, color, market.pricePerShare);
}

/**
 * 次の 1 株の売り価格を返す。1 株売って下がったあとの基準価格で計算する。
 * 売る前の価格で計算すると、買って上がった分が利益になり、同じ手番の売買だけで所持金を増やせる。
 * @param basePrice 売る前の基準価格
 * @param status 景気ステータス（景気補正が無効なら undefined）
 * @returns 売り価格
 */
export function getStockSellPrice(
  basePrice: number,
  status?: EconomyStatus,
): number {
  return getEffectiveStockPrice(
    calculateNextPrice(basePrice, -PRICE_DELTA_PER_SHARE),
    status,
  );
}

/**
 * 複数の株を売ったときの受取額を返す。1 株売るごとに基準価格が下がるため、合計は 1 株ずつ積み上げる。
 * 手での売却と、所持金がマイナスになったときの自動の換金の両方で使う。
 * @param basePrice 売る前の基準価格
 * @param shares 売る株数
 * @param status 景気ステータス（景気補正が無効なら undefined）
 * @returns 受取額の合計
 */
export function calculateStockSellProceeds(
  basePrice: number,
  shares: number,
  status?: EconomyStatus,
): number {
  let proceeds = 0;
  for (let i = 0; i < shares; i++) {
    const base = calculateNextPrice(basePrice, -i * PRICE_DELTA_PER_SHARE);
    proceeds += getStockSellPrice(base, status);
  }
  return proceeds;
}

/**
 * 指定した基準価格での 1 株の買い価格を返す。
 * @param state ゲーム状態
 * @param color 銘柄のカラーグループ
 * @param basePrice 基準価格
 * @returns 買い価格
 */
function stockBuyPriceAt(
  state: GameState,
  color: ColorGroup,
  basePrice: number,
): number {
  return composeBubblePrice(
    basePrice,
    isStockBubbleEffective(state, color),
    getPricingEconomyStatus(state),
    'buy',
  );
}

// 家賃支払時の配当総額（家賃の DIVIDEND_RATE_PCT%）
export function calculateDividendPool(rentAmount: number): number {
  if (rentAmount <= 0) return 0;
  return Math.floor((rentAmount * DIVIDEND_RATE_PCT) / 100);
}

/**
 * 配当の対象プレイヤーか判定する（破産者・家賃の受取人・支払者は除外）。
 * @param p 判定対象のプレイヤー
 * @param rentRecipientId 家賃を受け取ったプレイヤーの ID（居ない場合は null）
 * @param payerId 家賃を支払ったプレイヤーの ID
 * @returns 配当の対象であれば true
 */
function isDividendEligible(
  p: Player,
  rentRecipientId: string | null,
  payerId: string,
): boolean {
  return !p.isBankrupt && p.id !== rentRecipientId && p.id !== payerId;
}

// 配当配分: 各プレイヤーへの配当額（家賃を受け取った owner と payer は除外）
// rentRecipientId に配当を渡さないことで「自分の物件からの配当を自分が貰う」二重取りを防止する。
// payerId（家賃を支払った人）にも配当を渡さないようにし、支払いと配当が相殺する不自然さを排除する。
export function distributeDividends(
  rentAmount: number,
  color: ColorGroup | undefined,
  rentRecipientId: string | null,
  payerId: string,
  players: Player[],
): Record<string, number> {
  const result: Record<string, number> = {};
  if (!color) return result;
  const pool = calculateDividendPool(rentAmount);
  if (pool <= 0) return result;

  // 持株数の合計（対象プレイヤー内の合計のみで按分する。
  // 銀行株や除外されたプレイヤー保有分は配分対象外。これにより
  // 配当総額が予算 pool を超えない。）
  // 配当は頻繁に発生するため、中間配列を作らず合計と配分の 2 パスで処理する。
  let totalEligibleShares = 0;
  for (const p of players) {
    if (!isDividendEligible(p, rentRecipientId, payerId)) continue;
    totalEligibleShares += p.stocks?.[color] ?? 0;
  }
  if (totalEligibleShares <= 0) return result;

  for (const p of players) {
    if (!isDividendEligible(p, rentRecipientId, payerId)) continue;
    const shares = p.stocks?.[color] ?? 0;
    if (shares <= 0) continue;
    const amount = Math.floor((pool * shares) / totalEligibleShares);
    if (amount > 0) result[p.id] = amount;
  }
  return result;
}

// 株購入の検証＆コスト計算
export type StockBuyValidation =
  { ok: true; cost: number } | { ok: false; reason: StockBuyReason };

export type StockBuyReason =
  | 'STOCKS_DISABLED'
  | 'COLOR_UNKNOWN'
  | 'INVALID_SHARES'
  | 'INSUFFICIENT_BANK_SHARES'
  | 'INSUFFICIENT_FUNDS';

// 株の売買に共通する事前検証（株式機能の有効化・株数・市場の存在）。
// 売買で後続の検証順序が異なるため、共通の先頭 3 段階だけをここへ切り出す。
type StockPrecheckResult =
  | { ok: true; market: ColorGroupStock }
  | {
      ok: false;
      reason: 'STOCKS_DISABLED' | 'INVALID_SHARES' | 'COLOR_UNKNOWN';
    };

function precheckStockTrade(
  state: GameState,
  color: ColorGroup,
  shares: number,
): StockPrecheckResult {
  if (!isStocksEnabled(state)) return { ok: false, reason: 'STOCKS_DISABLED' };
  if (!Number.isInteger(shares) || shares <= 0)
    return { ok: false, reason: 'INVALID_SHARES' };
  const market = state.stockMarket?.[color];
  if (!market) return { ok: false, reason: 'COLOR_UNKNOWN' };
  return { ok: true, market };
}

/**
 * 株の購入を検証し、支払額を返す。1 株買うごとに基準価格が上がるため、合計は 1 株ずつ積み上げる。
 * @param state ゲーム状態
 * @param playerId 購入するプレイヤーの ID
 * @param color 銘柄のカラーグループ
 * @param shares 購入する株数
 * @returns 購入できれば支払額、できなければ理由
 */
export function validateStockBuy(
  state: GameState,
  playerId: string,
  color: ColorGroup,
  shares: number,
): StockBuyValidation {
  const precheck = precheckStockTrade(state, color, shares);
  if (!precheck.ok) return { ok: false, reason: precheck.reason };
  const { market } = precheck;
  if (market.bankShares < shares)
    return { ok: false, reason: 'INSUFFICIENT_BANK_SHARES' };
  const player = state.players.find((p) => p.id === playerId);
  if (!player) return { ok: false, reason: 'COLOR_UNKNOWN' };
  // 1 株ずつ買ったときと同じ合計にする
  let cost = 0;
  for (let i = 0; i < shares; i++) {
    const base = market.pricePerShare + i * PRICE_DELTA_PER_SHARE;
    cost += stockBuyPriceAt(state, color, base);
  }
  if (player.money < cost) return { ok: false, reason: 'INSUFFICIENT_FUNDS' };
  return { ok: true, cost };
}

// 株売却の検証＆獲得額計算
export type StockSellValidation =
  { ok: true; proceeds: number } | { ok: false; reason: StockSellReason };

export type StockSellReason =
  | 'STOCKS_DISABLED'
  | 'COLOR_UNKNOWN'
  | 'INVALID_SHARES'
  | 'INSUFFICIENT_HOLDINGS';

/**
 * 株の売却を検証し、受取額を返す。
 * @param state ゲーム状態
 * @param playerId 売却するプレイヤーの ID
 * @param color 銘柄のカラーグループ
 * @param shares 売却する株数
 * @returns 売却できれば受取額、できなければ理由
 */
export function validateStockSell(
  state: GameState,
  playerId: string,
  color: ColorGroup,
  shares: number,
): StockSellValidation {
  const precheck = precheckStockTrade(state, color, shares);
  if (!precheck.ok) return { ok: false, reason: precheck.reason };
  const { market } = precheck;
  const player = state.players.find((p) => p.id === playerId);
  if (!player) return { ok: false, reason: 'COLOR_UNKNOWN' };
  const owned = player.stocks?.[color] ?? 0;
  if (owned < shares) return { ok: false, reason: 'INSUFFICIENT_HOLDINGS' };
  const proceeds = calculateStockSellProceeds(
    market.pricePerShare,
    shares,
    getPricingEconomyStatus(state),
  );
  return { ok: true, proceeds };
}

// Phase 1.2 / Phase 3-c 拡張: FORCE_BUY の可変乗数計算（3〜5倍）
// 物件の開発度（家・ホテルの数）に応じて買収コストが上昇する。
// 家なし=3倍、ホテル=5倍。ポイズンピル発動時は +FORCE_BUY_POISON_PILL_BONUS の追加ボーナス。
export const FORCE_BUY_MULTIPLIER_MIN = 3;
export const FORCE_BUY_MULTIPLIER_MAX = 5;
export const FORCE_BUY_POISON_PILL_BONUS = 1;

/**
 * FORCE_BUY（強制買収）の可変乗数を計算する。
 *
 * 開発度（家・ホテルの数）に応じて 3〜5 倍へ線形補間し、
 * `poisonPillActive` が true の場合は `FORCE_BUY_POISON_PILL_BONUS`（1）を加算する。
 *
 * @param houses 物件の開発度（0..5）。範囲外は 0/5 にクランプされる。
 * @param poisonPillActive ポイズンピル防衛が発動中か否か。
 */
export function calculateForceBuyMultiplier(
  houses: number,
  poisonPillActive?: boolean,
): number {
  const normalized = Math.max(0, Math.min(houses, 5));
  const base =
    FORCE_BUY_MULTIPLIER_MIN +
    ((FORCE_BUY_MULTIPLIER_MAX - FORCE_BUY_MULTIPLIER_MIN) * normalized) / 5;
  return base + (poisonPillActive ? FORCE_BUY_POISON_PILL_BONUS : 0);
}

/**
 * FORCE_BUY（強制買収）の金額を計算する。画面の表示と reducer の請求で同じ関数を使う。
 *
 * @param price 物件の価格
 * @param houses 物件の開発度（0..5）
 * @param poisonPillActive ポイズンピル防衛が発動中か否か
 * @returns 買い取りの金額（1 未満は切り捨て）
 */
export function calculateForceBuyCost(
  price: number,
  houses: number,
  poisonPillActive?: boolean,
): number {
  return Math.floor(
    price * calculateForceBuyMultiplier(houses, poisonPillActive),
  );
}

/**
 * FORCE_BUY で元の持ち主が受け取る金額を計算する。画面の内訳と reducer の支払いで同じ関数を使う。
 *
 * @param cost 買い取りの金額
 * @param houses 取り壊す開発度（0..5）
 * @param houseCost 家 1 けんの建設費。家を建てられない物件は `undefined`
 * @returns `toOwner` は買い取りの金額からの取り分（6 割）、`houseSellBack` は建設費の半額の払い戻し
 *   （いずれも 1 未満は切り捨て）
 */
export function calculateForceBuyPayout(
  cost: number,
  houses: number,
  houseCost?: number,
): { toOwner: number; houseSellBack: number } {
  return {
    toOwner: Math.floor(cost * 0.6),
    houseSellBack:
      houses > 0 && houseCost !== undefined
        ? Math.floor(houseCost * houses * 0.5)
        : 0,
  };
}
