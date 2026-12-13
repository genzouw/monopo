// P3 拡張: 新アセットクラス（暗号資産・スタートアップVC・ESG投資）の純粋関数層
// economy.ts と同様に副作用なしで実装する。reducer.ts は本ファイルの関数を呼ぶだけの薄いラッパーに徹する。

import { mulberry32, hashString, boxMuller } from '../random';
import type { CryptoHolding, ESGHolding, VCInvestment } from '../types';

// ── 暗号資産（対数正規分布モデル） ──

export const CRYPTO_INITIAL_PRICE = 1000;
export const CRYPTO_DRIFT = 0.0;
export const CRYPTO_SIGMA = 0.3;
export const CRYPTO_MIN_RATIO = 0.1; // 初期価格の 10%
export const CRYPTO_MAX_RATIO = 10.0; // 初期価格の 1000%
// ゲームごとのシード（GameState.cryptoSeed）が取る値の上限。mulberry32 のシードと同じ 32 ビット符号なし整数
export const CRYPTO_SEED_MAX = 0xffff_ffff;

/**
 * ゲームごとのシード・ターン番号・プレイヤー ID を組み合わせたシードで、次の価格を計算する。
 * 同じゲームの中では値動きが再現され、ゲームが変わればシードが変わるため値動きも変わる。
 * new_price = current_price * exp(drift + σ * Z), Z ~ N(0,1)
 *
 * @param currentPrice - 現在の価格
 * @param initialPrice - 購入時の価格（上下限の基準）
 * @param turn - 次のターン番号
 * @param playerId - 保有者のプレイヤー ID
 * @param gameSeed - ゲームごとのシード（`GameState.cryptoSeed`）
 * @returns 上下限で丸めた次の価格
 */
export function calculateNextCryptoPrice(
  currentPrice: number,
  initialPrice: number,
  turn: number,
  playerId: string,
  gameSeed: number,
): number {
  const seed = (turn * 1_000_003 + hashString(playerId)) ^ gameSeed;
  const rng = mulberry32(seed);
  const u1 = rng();
  const u2 = rng();
  const z = boxMuller(u1, u2);
  const raw = currentPrice * Math.exp(CRYPTO_DRIFT + CRYPTO_SIGMA * z);
  const minPrice = Math.round(initialPrice * CRYPTO_MIN_RATIO);
  const maxPrice = Math.round(initialPrice * CRYPTO_MAX_RATIO);
  return Math.max(minPrice, Math.min(maxPrice, Math.round(raw)));
}

// 暗号資産購入: 投資額から保有ユニット数を計算して CryptoHolding を返す
export function buyCrypto(amount: number, currentPrice: number): CryptoHolding {
  const units = amount / currentPrice;
  return { units, initialPrice: currentPrice, currentPrice };
}

// 暗号資産売却: 保有ユニット × 現在価格を返す（整数に丸める）
export function sellCrypto(holding: CryptoHolding): number {
  return Math.floor(holding.units * holding.currentPrice);
}

// ── スタートアップ投資（VC） ──

export const VC_MATURITY_TURNS = 5; // 投資から5ターン後に判定

export type VCResolutionType = 'unicorn' | 'bankrupt' | 'partial';

export type VCResolution = {
  type: VCResolutionType;
  payout: number; // 返ってくる金額（0 = 全額消失）
};

// サイコロ2個の合計から VC 投資結果を判定する
// ≥10: ユニコーン（10倍）、≤2: 倒産（全額消失）、3-9: ±50%（7以上で+50%、6以下で-50%）
export function resolveVCInvestment(
  investedAmount: number,
  diceSum: number,
): VCResolution {
  if (diceSum >= 10) {
    return { type: 'unicorn', payout: investedAmount * 10 };
  }
  if (diceSum <= 2) {
    return { type: 'bankrupt', payout: 0 };
  }
  const payout =
    diceSum >= 7
      ? Math.round(investedAmount * 1.5)
      : Math.round(investedAmount * 0.5);
  return { type: 'partial', payout };
}

// VC が満期かどうかを判定
export function isVCMatured(
  investment: VCInvestment,
  currentTurn: number,
): boolean {
  return currentTurn - investment.investedTurn >= VC_MATURITY_TURNS;
}

// ── ESG投資 ──

export const ESG_DIVIDEND_RATE = 0.05; // 毎 ESG_DIVIDEND_INTERVAL ターンに 5%
export const ESG_DIVIDEND_INTERVAL = 10; // 10ターンごとに配当
// TODO (Phase 2-b): 保有 1 件につき課税所得から 500 控除
// 結線は genzouw/monopo#675 で行う。マージ後に @public を外す。
// それまでは Knip の未使用 export 検出から除外する。
/** @public */
export const ESG_TAX_DEDUCTION_PER_HOLDING = 500;

// ESG 配当額を計算（端数切り捨て）
export function calculateESGDividend(holding: ESGHolding): number {
  return Math.floor(holding.amount * ESG_DIVIDEND_RATE);
}

/**
 * ESG 配当を支払うターンかを返す。
 *
 * @param turnsHeld 購入してから経過したターン数。
 * @returns ESG_DIVIDEND_INTERVAL ターンごとに true。
 */
export function isESGDividendTurn(turnsHeld: number): boolean {
  return turnsHeld > 0 && turnsHeld % ESG_DIVIDEND_INTERVAL === 0;
}
