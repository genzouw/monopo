import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import GameBoard from '../GameBoard';
import { createInitialGameState, gameReducer } from '../../../game/reducer';
import type { GameState } from '../../../game/types';

afterEach(() => {
  cleanup();
});

/**
 * メッセージ欄の検証用に、指定した文章を持つゲーム状態を組み立てる。
 * @param message メッセージ欄に表示する文章
 * @returns 検証用のゲーム状態。
 */
function makeMessageState(message: string): GameState {
  const base = gameReducer(createInitialGameState(), {
    type: 'START_GAME',
    playerNames: ['たろう', 'はなこ'],
    playerTokens: ['🚗', '🎩'],
  });
  return { ...base, message };
}

/**
 * 指定した文章を表示しているメッセージ欄を取得する。
 * @param message 欄に表示している文章
 * @returns メッセージ欄の要素。
 */
function getMessageBox(message: string): HTMLElement {
  return screen.getByText(message).closest<HTMLElement>('[role="status"]')!;
}

describe('GameBoard のメッセージ欄', () => {
  it('キーボードでスクロールできるようにフォーカスを受け付ける', () => {
    render(<GameBoard state={makeMessageState('通知')} dispatch={() => {}} />);
    expect(getMessageBox('通知')).toHaveAttribute('tabindex', '0');
  });

  it('文章が変わったらスクロール位置を先頭に戻す', () => {
    const { rerender } = render(
      <GameBoard state={makeMessageState('前の通知')} dispatch={() => {}} />,
    );
    const box = getMessageBox('前の通知');
    box.scrollTop = 20;

    rerender(
      <GameBoard state={makeMessageState('次の通知')} dispatch={() => {}} />,
    );

    expect(box.scrollTop).toBe(0);
  });
});

describe('GameBoard の売却ダイアログ', () => {
  it('強制売却では、覆われるメッセージ欄の通知をダイアログ内にも表示する', () => {
    const state: GameState = {
      ...makeMessageState('配当が支払われました。'),
      turnPhase: 'forceSell',
    };
    render(<GameBoard state={state} dispatch={() => {}} />);
    expect(screen.getByRole('dialog')).toHaveTextContent(
      '配当が支払われました。',
    );
  });

  it('任意の売却では、通知をダイアログに表示しない', () => {
    const state: GameState = {
      ...makeMessageState('配当が支払われました。'),
      turnPhase: 'sell',
    };
    render(<GameBoard state={state} dispatch={() => {}} />);
    expect(screen.getByRole('dialog')).not.toHaveTextContent(
      '配当が支払われました。',
    );
  });
});
