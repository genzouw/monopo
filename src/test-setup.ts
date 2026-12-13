import '@testing-library/jest-dom/vitest';
import fc from 'fast-check';
import { afterEach, beforeEach, vi } from 'vitest';

// プロパティテストは既定でシードを固定し、結果をコミットだけで決まるようにする。
// 定期実行（property-explore.yml）は FC_SEED=random で毎回別の入力を探索する。
// 反例の再現は、ログのシードと同じ FC_NUM_RUNS を渡して実行する（回数が少ないと、後半で見つかった反例に届かない）。
// FC_TIME_LIMIT_MS を指定すると、その時間で探索を打ち切って失敗にする。
// 同期のテストは Vitest のタイムアウトでは止まらず、打ち切らないと遅くなった探索がジョブのタイムアウトまで続くため

/**
 * 環境変数の値が正の整数であることを確かめて数値にする。
 * fast-check は numRuns が NaN や 0 だと 1 回も実行せずに成功するため、正の整数以外はエラーにする。
 *
 * @param name - 環境変数の名前（エラーメッセージに使う）
 * @param value - 環境変数の値
 * @returns 正の整数。未指定なら undefined
 */
function readPositiveInt(
  name: string,
  value: string | undefined,
): number | undefined {
  if (value === undefined) return undefined;
  if (!/^[1-9][0-9]*$/.test(value)) {
    throw new Error(`${name} は正の整数で指定する: ${value}`);
  }
  return Number(value);
}

const seed = import.meta.env.FC_SEED as string | undefined;
const numRuns = readPositiveInt(
  'FC_NUM_RUNS',
  import.meta.env.FC_NUM_RUNS as string | undefined,
);
const timeLimit = readPositiveInt(
  'FC_TIME_LIMIT_MS',
  import.meta.env.FC_TIME_LIMIT_MS as string | undefined,
);
fc.configureGlobal({
  ...fc.readConfigureGlobal(),
  ...(seed === 'random' ? {} : { seed: Number(seed ?? 42) }),
  ...(numRuns === undefined ? {} : { numRuns }),
});
// configureGlobal の interruptAfterTimeLimit・markInterruptAsFailure は fast-check 4.10 で非推奨になったため、プラグインで指定する。
// failOnInterrupt を付けないと、打ち切った探索が成功として報告される
if (timeLimit !== undefined) {
  fc.installGlobalPlugin(
    fc.interruptAfterTimeLimit(timeLimit, { failOnInterrupt: true }),
  );
}

// gameReducer に渡す状態を再帰的に凍結し、reducer が入力の状態を書き換えたら TypeError で失敗させる。
// 書き換えは React の再描画漏れや、Strict Mode での二重適用の原因になる。
// このファイルで src/game/reducer を import すると、モックが効かなくなる（Vitest の仕様）。

/**
 * 値がまだ凍結されていないオブジェクト（配列を含む）かを判定する。
 *
 * @param value - 判定する値
 * @returns 未凍結のオブジェクトなら true
 */
function isUnfrozenObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null && !Object.isFrozen(value);
}

/**
 * オブジェクトと、その子のオブジェクト・配列をすべて凍結する。
 *
 * @param value - 凍結する値。プリミティブはそのまま返す
 * @returns 凍結した value
 */
function deepFreeze<T>(value: T): T {
  if (isUnfrozenObject(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

vi.mock('./game/reducer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./game/reducer')>();
  return {
    ...actual,
    gameReducer: (...[state, action]: Parameters<typeof actual.gameReducer>) =>
      actual.gameReducer(deepFreeze(state), action),
  };
});

// テスト中の console.error / console.warn を記録し、1 件でもあればそのテストを失敗させる。
// React の実行時警告（キーの重複、不正な要素の入れ子など）は console.error で出るため、
// 握りつぶさずに CI で検出する。警告を意図的に出すテストは、そのテスト内で
// vi.spyOn(console, 'error').mockImplementation(() => {}) を使って抑止する。
// vi.spyOn ではなく直接差し替えるのは、テスト側の vi.restoreAllMocks() で外れないようにするため
const consoleMessages: string[] = [];
const originalConsole = { error: console.error, warn: console.warn };

beforeEach(() => {
  consoleMessages.length = 0;
  console.error = (...args: unknown[]) => {
    consoleMessages.push(`console.error: ${args.map(String).join(' ')}`);
  };
  console.warn = (...args: unknown[]) => {
    consoleMessages.push(`console.warn: ${args.map(String).join(' ')}`);
  };
});

afterEach(() => {
  console.error = originalConsole.error;
  console.warn = originalConsole.warn;
  const messages = consoleMessages.splice(0);
  if (messages.length > 0) {
    throw new Error(`unexpected console output:\n${messages.join('\n')}`);
  }
});
