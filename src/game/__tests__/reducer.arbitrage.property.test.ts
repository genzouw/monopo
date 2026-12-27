import * as fc from 'fast-check';
import * as v from 'valibot';
import { describe, expect, it } from 'vitest';
import type { GameAction } from '../actions';
import { BOARD_SPACES } from '../board';
import {
  HOUSE_PRICE_BOOST,
  PRICE_DELTA_PER_SHARE,
  STOCK_INITIAL_PRICE,
  STOCK_MIN_PRICE,
} from '../economy';
import { createInitialGameState, gameReducer } from '../reducer';
import { GameStateSchema } from '../schema';
import { ECONOMY_FACTORS } from '../systems/macroEconomy';
import type { EconomyStatus, GameState } from '../types';

/** 1 回の売買。buy が true なら買う（ローンは借りる、家は建てる）、false なら売る（返す） */
type Trade = {
  kind: 'stock' | 'house' | 'crypto' | 'esg' | 'loan';
  buy: boolean;
  shares: number;
  amount: number;
};

const trade: fc.Arbitrary<Trade> = fc.record({
  kind: fc.constantFrom('stock', 'house', 'crypto', 'esg', 'loan'),
  buy: fc.boolean(),
  shares: fc.integer({ min: 1, max: 5 }),
  amount: fc.integer({ min: 1, max: 300 }),
});

const BROWN_SPACES = BOARD_SPACES.filter((s) => s.color === 'brown');

/** P1 が茶色の物件をすべて持ち、それぞれに houses 軒の家がある状態にする */
function ownBrown(state: GameState, houses: number): GameState {
  const [owner, ...others] = state.players;
  const ids = BROWN_SPACES.map((s) => s.id);
  return {
    ...state,
    players: [{ ...owner!, properties: ids }, ...others],
    propertyStates: {
      ...state.propertyStates,
      ...Object.fromEntries(
        ids.map((id) => [
          id,
          { ownerId: owner!.id, houses, isMortgaged: false },
        ]),
      ),
    },
  };
}

/** 茶色の家をすべて売ったときの受取額 */
function houseValue(state: GameState): number {
  return BROWN_SPACES.reduce(
    (sum, s) =>
      sum + state.propertyStates[s.id]!.houses * Math.floor(s.houseCost! / 2),
    0,
  );
}

function toAction(
  playerId: string,
  { kind, buy, shares, amount }: Trade,
): GameAction {
  switch (kind) {
    case 'stock':
      return { type: buy ? 'BUY_STOCK' : 'SELL_STOCK', color: 'brown', shares };
    case 'house': {
      // 家は均等に建てる・売る決まりのため、どちらの物件も選ばれるようにする
      const { id } = BROWN_SPACES[amount % BROWN_SPACES.length]!;
      return { type: buy ? 'BUILD_HOUSE' : 'SELL_HOUSE', propertyId: id };
    }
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
        fc.integer({ min: 0, max: 5 }),
        fc.array(trade, { minLength: 1, maxLength: 20 }),
        (priceSteps, economyStatus, bubble, houses, trades) => {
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
            ...ownBrown(started, houses),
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
          // 売買で損をすると返しきれないことがあるため、残ったローンを差し引いて比べる。
          // 家は始めから持っていることもあるため、売ったときの受取額を足して比べる
          expect(
            after.money - (after.loanBalance ?? 0) + houseValue(traded),
          ).toBeLessThanOrEqual(before.money + houseValue(initial));
        },
      ),
    );
  });

  it('株を買い、家を建て、株を売り、家を売っても、所持金が増えない', () => {
    const initial = ownBrown(
      gameReducer(createInitialGameState(), {
        type: 'START_GAME',
        playerNames: ['P1', 'P2'],
        playerTokens: ['🐶', '🐱'],
        features: { stocks: true },
      }),
      0,
    );
    const propertyId = BROWN_SPACES[0]!.id;
    const actions: GameAction[] = [
      { type: 'BUY_STOCK', color: 'brown', shares: 10 },
      { type: 'BUILD_HOUSE', propertyId },
      { type: 'SELL_STOCK', color: 'brown', shares: 10 },
      { type: 'SELL_HOUSE', propertyId },
    ];
    const traded = actions.reduce(gameReducer, initial);
    // 株の往復は損得なし。家は $50 で建てて $25 で売る
    expect(traded.players[0]!.money).toBe(1475);
    expect(houseValue(traded)).toBe(0);
    const ended = gameReducer(traded, { type: 'END_TURN' });
    expect(ended.stockMarket).toEqual(initial.stockMarket);
  });

  it('所持金が足りないときは家を建てられない', () => {
    const started = ownBrown(
      gameReducer(createInitialGameState(), {
        type: 'START_GAME',
        playerNames: ['P1', 'P2'],
        playerTokens: ['🐶', '🐱'],
      }),
      0,
    );
    const { id: propertyId, houseCost } = BROWN_SPACES[0]!;
    const withMoney = (money: number): GameState => ({
      ...started,
      players: started.players.map((p, i) => (i === 0 ? { ...p, money } : p)),
    });
    const build: GameAction = { type: 'BUILD_HOUSE', propertyId };
    const short = withMoney(houseCost! - 1);
    expect(gameReducer(short, build)).toBe(short);
    const exact = gameReducer(withMoney(houseCost!), build);
    expect(exact.propertyStates[propertyId]!.houses).toBe(1);
    expect(exact.players[0]!.money).toBe(0);
  });

  it('家を建てた手番の途中で保存しても、再開後の手番の終わりに株価が上がる', () => {
    const started = gameReducer(createInitialGameState(), {
      type: 'START_GAME',
      playerNames: ['P1', 'P2'],
      playerTokens: ['🐶', '🐱'],
      features: { stocks: true },
    });
    const built = gameReducer(ownBrown(started, 0), {
      type: 'BUILD_HOUSE',
      propertyId: BROWN_SPACES[0]!.id,
    });
    const savedState = v.parse(
      GameStateSchema,
      JSON.parse(JSON.stringify(built)),
    );
    const resumed = gameReducer(createInitialGameState(), {
      type: 'RESUME_GAME',
      savedState,
    });
    const ended = gameReducer(resumed, { type: 'END_TURN' });
    expect(ended.stockMarket?.brown?.pricePerShare).toBe(
      STOCK_INITIAL_PRICE + HOUSE_PRICE_BOOST,
    );
  });
});
