import { describe, it, expect, afterEach } from 'vitest';
import { render, fireEvent, screen, cleanup } from '@testing-library/react';
import { useReducer } from 'react';
import GameBoard from '../GameBoard';
import { createInitialGameState, gameReducer } from '../../../game/reducer';
import { loadGame, saveGame } from '../../../game/storage';
import type { GameState } from '../../../game/types';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

/** 実際の reducer で状態が遷移する GameBoard */
function Harness({ initialState }: { initialState: GameState }) {
  const [state, dispatch] = useReducer(gameReducer, initialState);
  return <GameBoard state={state} dispatch={dispatch} />;
}

describe('GameBoard 移動中の保存データからの再開', () => {
  it('出目の分だけ駒が進み、つぎのひとへ手番を渡せる', () => {
    const started = gameReducer(createInitialGameState(), {
      type: 'START_GAME',
      playerNames: ['たろう', 'はなこ'],
      playerTokens: ['🚗', '🎩'],
    });
    // 出目の合計 10 で、何も起きないマス（刑務所の見学）に止まる
    saveGame({
      ...started,
      dice: { values: [4, 6], doubles: 0, rolled: true },
      turnPhase: 'moving',
    });

    const resumed = gameReducer(createInitialGameState(), {
      type: 'RESUME_GAME',
      savedState: loadGame()!,
    });
    expect(resumed.players[0]!.position).toBe(10);

    render(<Harness initialState={resumed} />);
    fireEvent.click(screen.getByRole('button', { name: 'つぎのひとへ →' }));

    expect(
      screen.getByRole('button', { name: '🎲 さいころをふる！' }),
    ).toBeDefined();
  });
});
