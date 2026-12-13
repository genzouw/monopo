import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import {
  render,
  fireEvent,
  screen,
  cleanup,
  act,
} from '@testing-library/react';
import { useReducer } from 'react';
import GameBoard from '../GameBoard';
import { createInitialGameState, gameReducer } from '../../../game/reducer';
import * as random from '../../../game/random';
import type { GameState } from '../../../game/types';

const HINT = '現在さいころをころがしています。';
const ROLLING_LABEL = '🎲 ふっています...';
/** Dice の演出（100ms 間隔で 8 回）が終わるまでの時間 */
const ROLL_ANIMATION_MS = 800;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/**
 * 2 人対戦の開始直後の状態を組み立てるヘルパー。
 *
 * @param inJail - 最初の手番のプレイヤーを刑務所に入れるか
 */
function makeState(inJail: boolean): GameState {
  const base = gameReducer(createInitialGameState(), {
    type: 'START_GAME',
    playerNames: ['たろう', 'はなこ'],
    playerTokens: ['🚗', '🎩'],
  });
  return {
    ...base,
    players: base.players.map((player, index) =>
      index === base.currentPlayerIndex ? { ...player, inJail } : player,
    ),
  };
}

/** 実際の reducer で状態が遷移する GameBoard */
function Harness({ initialState }: { initialState: GameState }) {
  const [state, dispatch] = useReducer(gameReducer, initialState);
  return <GameBoard state={state} dispatch={dispatch} />;
}

/** さいころの目を固定する */
function mockDice(first: number, second: number) {
  const values = [first, second];
  let count = 0;
  vi.spyOn(random, 'getSecureRandomInt').mockImplementation(
    () => values[count++ % 2]!,
  );
}

/** さいころの演出を最後まで進める */
function finishRollAnimation() {
  act(() => {
    vi.advanceTimersByTime(ROLL_ANIMATION_MS);
  });
}

/** 「つぎのひとへ」ボタンを返す。表示されていなければ null */
function queryEndTurnButton() {
  return screen.queryByRole('button', { name: 'つぎのひとへ →' });
}

describe('GameBoard さいころの演出中の表示', () => {
  it('通常のロールでは演出中だけ案内文とボタンの文言を表示する', () => {
    mockDice(1, 2);
    render(<Harness initialState={makeState(false)} />);
    const button = screen.getByRole('button', {
      name: '🎲 さいころをふる！',
    });

    fireEvent.click(button);

    // フォーカスを保つため、同じボタン要素の文言が切り替わること
    expect(button.isConnected).toBe(true);
    expect(button.textContent).toBe(ROLLING_LABEL);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByText(HINT).getAttribute('role')).toBe('status');

    finishRollAnimation();

    expect(screen.queryByText(HINT)).toBeNull();
    expect(screen.queryByText(ROLLING_LABEL)).toBeNull();
  });

  it('刑務所のロールに失敗した演出中はターンを終えられず、次の手番でさいころを振れる', () => {
    mockDice(1, 2);
    render(<Harness initialState={makeState(true)} />);

    fireEvent.click(
      screen.getByRole('button', { name: '🎲 ゾロ目を出して出る' }),
    );

    expect(screen.getByText(HINT)).toBeTruthy();
    expect(screen.getByText(ROLLING_LABEL)).toBeTruthy();
    expect(queryEndTurnButton()).toBeNull();
    expect(screen.queryByRole('button', { name: /いえをたてる/ })).toBeNull();

    finishRollAnimation();

    expect(screen.queryByText(HINT)).toBeNull();
    fireEvent.click(queryEndTurnButton()!);
    const nextButton = screen.getByRole('button', {
      name: '🎲 さいころをふる！',
    });
    expect(nextButton.getAttribute('aria-disabled')).toBe('false');
  });

  it('3回連続ゾロ目の演出中はターンを終えられず、次の手番でさいころを振れる', () => {
    mockDice(2, 2);
    const state = makeState(false);
    render(
      <Harness
        initialState={{ ...state, dice: { ...state.dice, doubles: 2 } }}
      />,
    );

    fireEvent.click(
      screen.getByRole('button', { name: '🎲 さいころをふる！' }),
    );

    expect(screen.getByText(HINT)).toBeTruthy();
    expect(screen.getByText(ROLLING_LABEL)).toBeTruthy();
    expect(queryEndTurnButton()).toBeNull();
    expect(screen.queryByRole('button', { name: /いえをたてる/ })).toBeNull();

    finishRollAnimation();

    expect(screen.queryByText(HINT)).toBeNull();
    fireEvent.click(queryEndTurnButton()!);
    const nextButton = screen.getByRole('button', {
      name: '🎲 さいころをふる！',
    });
    expect(nextButton.getAttribute('aria-disabled')).toBe('false');
  });

  it.each([false, true])(
    '刑務所の 3 回目の失敗で破産すると、演出後に次の手番の操作ができる（次の手番が刑務所内: %s）',
    (nextInJail) => {
      mockDice(1, 2);
      const base = makeState(true);
      const state = gameReducer(base, {
        type: 'START_GAME',
        playerNames: ['たろう', 'はなこ', 'じろう'],
        playerTokens: ['🚗', '🎩', '🐶'],
      });
      render(
        <Harness
          initialState={{
            ...state,
            players: state.players.map((player, index) => {
              if (index === 0) {
                return { ...player, inJail: true, jailTurns: 2, money: 1 };
              }
              if (index === 1) return { ...player, inJail: nextInJail };
              return player;
            }),
          }}
        />,
      );
      const nextRollName = nextInJail
        ? '🎲 ゾロ目を出して出る'
        : '🎲 さいころをふる！';

      fireEvent.click(
        screen.getByRole('button', { name: '🎲 ゾロ目を出して出る' }),
      );

      // 演出中は、手番が移った先のプレイヤーの操作を出さない
      expect(screen.getByText(ROLLING_LABEL)).toBeTruthy();
      expect(
        screen.queryByRole('button', { name: '🎲 ゾロ目を出して出る' }),
      ).toBeNull();

      finishRollAnimation();

      expect(screen.queryByText(ROLLING_LABEL)).toBeNull();
      // 破産でさいころは消えるため、出目は通知に残す
      expect(
        screen.getByText(/1と2がでたよ！たろうははさんしたよ…/),
      ).toBeTruthy();
      const nextButton = screen.getByRole('button', { name: nextRollName });
      expect(nextButton.getAttribute('aria-disabled')).not.toBe('true');
    },
  );
});
