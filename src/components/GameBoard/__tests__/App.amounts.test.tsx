import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import App from '../../../App';
import { createInitialGameState, gameReducer } from '../../../game/reducer';
import { getCurrentPlayer } from '../../../game/rules';
import { loadGame, saveGame } from '../../../game/storage';
import type { GameState, Player, PropertyState } from '../../../game/types';

const BASE = gameReducer(createInitialGameState(), {
  type: 'START_GAME',
  playerNames: ['P1', 'P2'],
  playerTokens: ['🚗', '🎩'],
  features: { stocks: true, insurance: true },
});
const [P1, P2] = BASE.players.map((p) => p.id) as [string, string];

/**
 * 2 人で始めた直後の状態から、手番のプレイヤー・フェーズ・物件の持ち主を変えた状態を作る。
 *
 * @param turnPhase - 画面を開いたときのフェーズ
 * @param player - 手番のプレイヤーに重ねる値
 * @param owned - 物件 ID ごとの持ち主と家の数
 * @returns 保存データにする状態
 */
function stateAt(
  turnPhase: GameState['turnPhase'],
  player: Partial<Player>,
  owned: Record<string, [ownerId: string, houses: number]> = {},
): GameState {
  const states: Record<string, PropertyState> = {};
  for (const [id, [ownerId, houses]] of Object.entries(owned)) {
    states[id] = { ownerId, houses, isMortgaged: false };
  }
  return {
    ...BASE,
    turnPhase,
    propertyStates: { ...BASE.propertyStates, ...states },
    players: BASE.players.map((p) => ({
      ...p,
      ...(p.id === P1 ? player : {}),
      properties: Object.keys(states).filter(
        (id) => states[id]?.ownerId === p.id,
      ),
    })),
  };
}

/**
 * 指定した物件でポイズンピルを発動中にした状態を作る。
 * 画面からは発動できないが、保存データは発動中の物件を持てる。
 *
 * @param state - 元にする状態。`id` の物件に持ち主がいること
 * @param id - 発動中にする物件 ID
 * @returns 保存データにする状態
 */
function withPoisonPill(state: GameState, id: string): GameState {
  const property = state.propertyStates[id];
  if (!property) throw new Error(`物件の状態がありません: ${id}`);
  return {
    ...state,
    propertyStates: {
      ...state.propertyStates,
      [id]: { ...property, poisonPillActive: true },
    },
  };
}

/** 保存データから、手番のプレイヤーの所持金を読む。App は状態が変わるたびに保存する */
function savedMoney(): number {
  const saved = loadGame();
  if (!saved) throw new Error('保存データを復元できません');
  return getCurrentPlayer(saved).money;
}

/** 名前がパターンに合う最初のボタンを押す */
function press(name: RegExp): void {
  const [first] = screen.getAllByRole('button', { name });
  if (first) fireEvent.click(first);
}

/** 画面の文章から、パターンの 1 つ目の括弧に当たる金額を読む */
function shownAmount(pattern: RegExp): number {
  const amount = pattern.exec(document.body.textContent)?.[1];
  if (amount === undefined) throw new Error(`金額がありません: ${pattern}`);
  return Number(amount.replaceAll(',', ''));
}

const browns = (houses: number): Record<string, [string, number]> => ({
  mediterranean: [P1, houses],
  baltic: [P1, houses],
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

// ゲームロジックを広く通るため多くのミュータントで走ることになるので、Stryker では対象から外す
describe.skipIf(import.meta.env.STRYKER_MUTATOR_WORKER !== undefined)(
  '画面に出した金額と、ボタンを押して動く所持金が一致する',
  () => {
    it.each<{
      name: string;
      state: GameState;
      open?: RegExp;
      shown: RegExp;
      button: RegExp;
      sign: 1 | -1;
    }>([
      {
        name: '物件の購入',
        state: stateAt('action', { position: 1 }),
        shown: /\$([\d,]+)で買う/,
        button: /で買う/,
        sign: -1,
      },
      {
        name: '買い取り（家なし）',
        state: stateAt('forceBuy', { position: 1 }, { mediterranean: [P2, 0] }),
        shown: /\$([\d,]+)で買いとる/,
        button: /で買いとる/,
        sign: -1,
      },
      {
        name: '買い取り（ホテル）',
        state: stateAt('forceBuy', { position: 1 }, { mediterranean: [P2, 5] }),
        shown: /\$([\d,]+)で買いとる/,
        button: /で買いとる/,
        sign: -1,
      },
      {
        name: '買い取り（ポイズンピル）',
        state: withPoisonPill(
          stateAt('forceBuy', { position: 1 }, { mediterranean: [P2, 0] }),
          'mediterranean',
        ),
        shown: /\$([\d,]+)で買いとる/,
        button: /で買いとる/,
        sign: -1,
      },
      {
        name: '税金',
        state: stateAt('action', { position: 4 }),
        shown: /ぜいきんをはらう（\$([\d,]+)）/,
        button: /ぜいきんをはらう/,
        sign: -1,
      },
      {
        name: '刑務所の罰金',
        state: stateAt('roll', { position: 10, inJail: true }),
        shown: /\$([\d,]+)はらって出る/,
        button: /はらって出る/,
        sign: -1,
      },
      {
        name: '家の建設',
        state: stateAt('build', {}, browns(0)),
        shown: /たてるコスト: \$([\d,]+)/,
        button: /^たてる$/,
        sign: -1,
      },
      {
        name: '家の売却',
        state: stateAt('sell', {}, browns(1)),
        shown: /家を売る: \+\$([\d,]+)/,
        button: /^家を売る$/,
        sign: 1,
      },
      {
        name: '株の購入',
        state: stateAt('stock', {}),
        shown: /かうとき: \$([\d,]+)/,
        button: /^かう/,
        sign: -1,
      },
      {
        name: '株の売却',
        state: stateAt('stock', { stocks: { brown: 1 } }),
        shown: /うるとき: \$([\d,]+)/,
        button: /^うる/,
        sign: 1,
      },
      {
        name: '保険の加入',
        state: stateAt('roll', {}, browns(0)),
        open: /ほけん/,
        shown: /入る（\$([\d,]+)）/,
        button: /^入る/,
        sign: -1,
      },
    ])('$name', ({ state, open, shown, button, sign }) => {
      saveGame(state);
      render(<App />);
      press(/つづき/);
      if (open) press(open);
      const amount = shownAmount(shown);
      const before = savedMoney();
      press(button);
      expect(savedMoney() - before).toBe(sign * amount);
    });

    it('買い取りの提示とダイアログの金額が一致し、その金額を払えるなら押せる', () => {
      // 価格 $100 の物件に止まる。所持金は 3 倍の $300 に足り、5 倍の $500 には足りない
      const moving: GameState = {
        ...stateAt(
          'moving',
          { position: 4, money: 350 },
          { oriental: [P2, 0] },
        ),
        dice: { values: [1, 1], doubles: 0, rolled: true },
      };
      saveGame(gameReducer(moving, { type: 'FINISH_MOVING' }));
      render(<App />);
      press(/つづき/);
      expect(shownAmount(/\$([\d,]+)で買いとる/)).toBe(
        shownAmount(/\$([\d,]+)で[\d.]+ばいがいする/),
      );
      expect(
        screen.getByRole('button', { name: /で買いとる/ }),
      ).not.toHaveAttribute('aria-disabled', 'true');
    });
  },
);
