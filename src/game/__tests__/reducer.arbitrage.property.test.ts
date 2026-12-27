import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { GameAction } from '../actions';
import { PRICE_DELTA_PER_SHARE, STOCK_MIN_PRICE } from '../economy';
import { createInitialGameState, gameReducer } from '../reducer';
import { ECONOMY_FACTORS } from '../systems/macroEconomy';
import type { EconomyStatus, GameState } from '../types';

/** 1 回の売買。buy が true なら買う（ローンは借りる）、false なら売る（返す） */
type Trade = {
  kind: 'stock' | 'crypto' | 'esg' | 'loan';
  buy: boolean;
  shares: number;
  amount: number;
};

const trade: fc.Arbitrary<Trade> = fc.record({
  kind: fc.constantFrom('stock', 'crypto', 'esg', 'loan'),
  buy: fc.boolean(),
  shares: fc.integer({ min: 1, max: 5 }),
  amount: fc.integer({ min: 1, max: 300 }),
});

function toAction(
  playerId: string,
  { kind, buy, shares, amount }: Trade,
): GameAction {
  switch (kind) {
    case 'stock':
      return { type: buy ? 'BUY_STOCK' : 'SELL_STOCK', color: 'brown', shares };
    case 'crypto':
      return buy ? { type: 'BUY_CRYPTO', amount } : { type: 'SELL_CRYPTO' };
    case 'esg':
      return buy ? { type: 'BUY_ESG', amount } : { type: 'SELL_ESG', index: 0 };
    case 'loan':
      return buy
        ? { type: 'TAKE_LOAN', playerId, amount, loanType: 'fixed' }
        : { type: 'REPAY_LOAN', playerId, amount };
  }
}

/** 手番のプレイヤーが、株・暗号資産・ESG をすべて売り、返せるならローンをすべて返す */
function unwind(state: GameState): GameState {
  const { id, stocks, esgHoldings } = state.players[0]!;
  let next = gameReducer(state, { type: 'SELL_CRYPTO' });
  for (let i = 0; i < (stocks?.brown ?? 0); i++)
    next = gameReducer(next, { type: 'SELL_STOCK', color: 'brown', shares: 1 });
  for (let i = 0; i < (esgHoldings?.length ?? 0); i++)
    next = gameReducer(next, { type: 'SELL_ESG', index: 0 });
  const amount = next.players[0]!.loanBalance ?? 0;
  return gameReducer(next, { type: 'REPAY_LOAN', playerId: id, amount });
}

describe('同じ手番の中の売買', () => {
  it('買ったものをすべて手放したとき、所持金が始めより増えない', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: STOCK_MIN_PRICE / PRICE_DELTA_PER_SHARE, max: 60 }),
        fc.constantFrom(...(Object.keys(ECONOMY_FACTORS) as EconomyStatus[])),
        fc.boolean(),
        fc.array(trade, { minLength: 1, maxLength: 20 }),
        (priceSteps, economyStatus, bubble, trades) => {
          const started = gameReducer(createInitialGameState(), {
            type: 'START_GAME',
            playerNames: ['P1', 'P2'],
            playerTokens: ['🐶', '🐱'],
            features: {
              stocks: true,
              loan: true,
              altAssets: true,
              macroEconomy: true,
              behavioralBias: true,
            },
          });
          const initial: GameState = {
            ...started,
            economyStatus,
            // バブルは、始まった手番の次の手番から買い価格に効く
            turnCount: 1,
            behavioralBias: bubble
              ? { brown: { recent: [], bubbleStartedTurn: 0 } }
              : {},
            stockMarket: {
              ...started.stockMarket,
              brown: {
                ...started.stockMarket!.brown!,
                pricePerShare: priceSteps * PRICE_DELTA_PER_SHARE,
              },
            },
          };
          const before = initial.players[0]!;
          const traded = trades.reduce(
            (state, t) => gameReducer(state, toAction(before.id, t)),
            initial,
          );
          const after = unwind(traded).players[0]!;
          expect(after.stocks?.brown).toBeUndefined();
          expect(after.esgHoldings).toBeUndefined();
          expect(after.cryptoHolding).toBeUndefined();
          // 売買で損をすると返しきれないことがあるため、残ったローンを差し引いて比べる
          expect(after.money - (after.loanBalance ?? 0)).toBeLessThanOrEqual(
            before.money,
          );
        },
      ),
    );
  });
});
