/**
 * テストの設定に使う環境変数を読む関数。
 * 解釈できない値を既定値に置き換えると、意図と違う条件のテストが成功するため、エラーにする。
 */

/**
 * 環境変数の値が正の整数であることを確かめて数値にする。
 * fast-check は numRuns が NaN や 0 だと 1 回も実行せずに成功する。
 *
 * @param name - 環境変数の名前（エラーメッセージに使う）
 * @param value - 環境変数の値
 * @returns 正の整数。未指定なら undefined
 */
export function readPositiveInt(
  name: string,
  value: string | undefined,
): number | undefined {
  if (value === undefined) return undefined;
  // 桁が多すぎる値は Number() で Infinity や丸めた値になるため、安全な整数かも確かめる
  if (!/^[1-9][0-9]*$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new Error(`${name} は正の整数で指定する: ${value}`);
  }
  return Number(value);
}

/**
 * fast-check のシードの指定を読む。
 * fast-check は NaN のシードをエラーにせず 0 として実行するため、整数と random 以外はエラーにする。
 *
 * @param name - 環境変数の名前（エラーメッセージに使う）
 * @param value - 環境変数の値
 * @returns 整数のシードか 'random'。未指定なら undefined
 */
export function readSeed(
  name: string,
  value: string | undefined,
): number | 'random' | undefined {
  if (value === undefined || value === 'random') return value;
  // fast-check がログに出すシードは負の値にもなる
  if (!/^-?[0-9]+$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new Error(`${name} は整数か random で指定する: ${value}`);
  }
  return Number(value);
}
