import * as fc from 'fast-check';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../../../App';
import { createInitialGameState, gameReducer } from '../../../game/reducer';
import * as random from '../../../game/random';
import { saveGame } from '../../../game/storage';
import { MAX_PLAYERS, MIN_PLAYERS, TOKENS } from '../../../game/types';
import { readPositiveInt } from '../../../test-env';

/** さいころ（0.8 秒）と駒の移動（最大 12 マス × 0.3 秒 + 0.2 秒）が終わる時間 */
const SETTLE_MS = 6000;

// 1 回が重いため、軽いプロパティテスト用の FC_NUM_RUNS とは別に指定する
const PROGRESS_RUNS =
  readPositiveInt(
    'FC_PROGRESS_RUNS',
    import.meta.env.FC_PROGRESS_RUNS as string | undefined,
  ) ?? 20;

function mockGameRandom(seed: number): void {
  const next = random.mulberry32(seed);
  vi.spyOn(random, 'getSecureRandomInt').mockImplementation(
    (min, max) => min + Math.floor(next() * (max - min + 1)),
  );
  vi.spyOn(random, 'getSecureRandom').mockImplementation(next);
}

/** 画面を開き、保存データの続きから始める */
function openAndResume(): void {
  render(<App />);
  fireEvent.click(screen.getByRole('button', { name: /つづき/ }));
}

/** 押せるボタン。ダイアログの表示中はその中だけを対象とし、ふだんはミュート・マス・プレイヤー欄（aria-label つき）を除く */
function operableButtons(): HTMLButtonElement[] {
  const dialog = [
    ...document.querySelectorAll<HTMLElement>('[role="dialog"]'),
  ].at(-1);
  const selector = dialog ? 'button' : 'button:not([aria-label])';
  return [
    ...(dialog ?? document).querySelectorAll<HTMLButtonElement>(selector),
  ].filter((b) => !b.disabled && b.getAttribute('aria-disabled') !== 'true');
}

/** ダイアログ外でゲームを進めるボタンの文言。「いえをたてる」などの副次的な操作は含めない */
const PROGRESS_LABEL =
  /さいころをふる|カードをひく|ぜいきんをはらう|つぎのひとへ|もういちどあそぶ/;

/** ゲームを進められるか。ダイアログの表示中は、その中に押せるボタンがあればよい */
function canProgress(): boolean {
  const buttons = operableButtons();
  return document.querySelector('[role="dialog"]')
    ? buttons.length > 0
    : buttons.some((b) => PROGRESS_LABEL.test(b.textContent));
}

function settle(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

/** 演出が終わっても操作できなければ失敗とする。演出中は操作できなくてよい */
function expectCanProgress(log: string[]): void {
  if (!canProgress()) settle(SETTLE_MS);
  expect({ log, progress: canProgress() }).toEqual({ log, progress: true });
}

function resetAll(): void {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
}

const step = fc.record({
  // 先頭のボタン（さいころ・つぎのひとへ など）を選びやすくし、手番を進める
  pick: fc.oneof(fc.constant(0), fc.nat({ max: 1000 })),
  // 演出の途中の操作と再読み込みも試すため、次の操作までの時間を変える
  waitMs: fc.oneof(fc.integer({ min: 0, max: 1000 }), fc.constant(SETTLE_MS)),
  reload: fc.oneof(
    { weight: 8, arbitrary: fc.constant(false) },
    { weight: 2, arbitrary: fc.constant(true) },
  ),
});
const features = fc.record({
  stocks: fc.boolean(),
  macroEconomy: fc.boolean(),
  insurance: fc.boolean(),
  loan: fc.boolean(),
  behavioralBias: fc.boolean(),
});

afterEach(resetAll);

// 実行が遅く、ゲームロジックを広く通るため多くのミュータントで走ることになるので、Stryker では対象から外す
describe.skipIf(import.meta.env.STRYKER_MUTATOR_WORKER !== undefined)(
  '画面操作によるゲームの進行',
  () => {
    it(
      'どの操作列のあとも、ゲームを進める操作ができる',
      async () => {
        await fc.assert(
          fc.property(
            fc.integer({ min: 0, max: 0xffffffff }),
            fc.integer({ min: MIN_PLAYERS, max: MAX_PLAYERS }),
            features,
            fc.array(step, { minLength: 20, maxLength: 80 }),
            (seed, count, flags, steps) => {
              vi.useFakeTimers();
              mockGameRandom(seed);
              saveGame(
                gameReducer(createInitialGameState(), {
                  type: 'START_GAME',
                  playerNames: TOKENS.slice(0, count).map(
                    (_, i) => `P${i + 1}`,
                  ),
                  playerTokens: TOKENS.slice(0, count),
                  features: flags,
                }),
              );
              openAndResume();
              const log: string[] = [];
              for (const { pick, waitMs, reload } of steps) {
                expectCanProgress(log);
                const buttons = operableButtons();
                const button = buttons[pick % buttons.length]!;
                if (button.textContent === 'もういちどあそぶ') return;
                log.push(button.textContent);
                fireEvent.click(button);
                settle(waitMs);
                if (!reload || screen.queryByText('もういちどあそぶ')) continue;
                log.push(`再読み込み(${waitMs}ms 後)`);
                cleanup();
                openAndResume();
              }
              // 最後の操作のあとも進められることを確かめる
              expectCanProgress(log);
            },
          ),
          {
            numRuns: PROGRESS_RUNS,
            // 試行ごとに初期化する。ファイル先頭の afterEach はテストの終了時にしか動かない
            plugins: [fc.afterEach(resetAll)],
          },
        );
      },
      PROGRESS_RUNS * 6000,
    );
  },
);
