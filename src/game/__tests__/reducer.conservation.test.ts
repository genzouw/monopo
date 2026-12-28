import * as fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameAction } from '../actions';
import * as randomModule from '../random';
import { createInitialGameState, gameReducer } from '../reducer';
import { loadGame, saveGame } from '../storage';
import type { ColorGroup, GameState } from '../types';
import { MAX_PLAYERS, MIN_PLAYERS, TOKENS } from '../types';

/** 1 手の選び方。pick で操作を、target で物件・相手・銘柄を、amount で金額を決める */
type Step = { pick: number; target: number; amount: number };

/** 手番の間に画面から行える、手番を進めない操作 */
function sideActions(state: GameState, step: Step): GameAction[] {
  const player = state.players[state.currentPlayerIndex]!;
  const others = state.players.filter((p) => p !== player && !p.isBankrupt);
  const target = others[step.target % others.length]!;
  const propertyId = player.properties[step.target % player.properties.length];
  return [
    { type: 'OPEN_STOCK_DIALOG' },
    { type: 'OPEN_ALT_ASSET_DIALOG' },
    // 今は画面に寄付の操作は無いが、pendingDonation の保存と復元を確かめるために含める
    { type: 'DONATE', playerId: player.id, amount: step.amount },
    { type: 'OPEN_BUILD_DIALOG' },
    { type: 'OPEN_SELL_DIALOG' },
    { type: 'OPEN_TRADE_DIALOG', targetPlayerId: target.id },
    {
      type: 'TAKE_LOAN',
      playerId: player.id,
      amount: step.amount,
      loanType: 'fixed',
    },
    { type: 'REPAY_LOAN', playerId: player.id, amount: step.amount },
    ...(propertyId === undefined
      ? []
      : [
          { type: 'BUY_INSURANCE', propertyId } as const,
          { type: 'CANCEL_INSURANCE', propertyId } as const,
        ]),
  ];
}

/** いまのフェーズで画面から送られるアクションの候補（GameBoard.tsx の表示条件をもとにする） */
function availableActions(state: GameState, step: Step): GameAction[] {
  const player = state.players[state.currentPlayerIndex]!;
  const propertyId = player.properties[step.target % player.properties.length];
  switch (state.turnPhase) {
    case 'roll':
      return player.inJail
        ? [
            { type: 'PAY_JAIL_FINE' },
            { type: 'ROLL_FOR_JAIL' },
            { type: 'USE_JAIL_CARD' },
          ]
        : [{ type: 'ROLL_DICE' }, ...sideActions(state, step)];
    case 'moving':
      return [{ type: 'FINISH_MOVING' }];
    case 'action': {
      if (state.currentCard) return [{ type: 'DISMISS_CARD' }];
      const space = state.board[player.position]!;
      if (space.type === 'tax') return [{ type: 'PAY_TAX' }];
      if (space.type === 'chance' || space.type === 'communityChest')
        return [{ type: 'DRAW_CARD' }];
      return [
        // 所持金が足りないとき、画面の購入ボタンは押せない
        ...(player.money >= (space.price ?? 0)
          ? [{ type: 'BUY_PROPERTY' } as const]
          : []),
        { type: 'DECLINE_PURCHASE' },
      ];
    }
    case 'auction': {
      const auction = state.auction!;
      const bid = auction.currentBid + step.amount;
      const bidder = state.players[auction.activePlayerIndex]!;
      return [
        { type: 'PASS_AUCTION' },
        ...(bid <= bidder.money
          ? [{ type: 'PLACE_BID', amount: bid } as const]
          : []),
      ];
    }
    case 'stock': {
      const colors = Object.keys(state.stockMarket ?? {}) as ColorGroup[];
      const color = colors[step.target % colors.length]!;
      return [
        { type: 'BUY_STOCK', color, shares: 1 },
        { type: 'SELL_STOCK', color, shares: 1 },
        { type: 'CLOSE_STOCK_DIALOG' },
      ];
    }
    case 'altAsset':
      return [
        { type: 'CLOSE_ALT_ASSET_DIALOG' },
        { type: 'BUY_CRYPTO', amount: step.amount },
        { type: 'SELL_CRYPTO' },
        { type: 'INVEST_VC', amount: step.amount },
        { type: 'BUY_ESG', amount: step.amount },
        { type: 'SELL_ESG', index: 0 },
      ];
    case 'build': {
      const cost = state.board.find((s) => s.id === propertyId)?.houseCost;
      return [
        { type: 'CLOSE_BUILD_DIALOG' },
        ...(propertyId === undefined || player.money < (cost ?? 0)
          ? []
          : [{ type: 'BUILD_HOUSE', propertyId } as const]),
        ...(propertyId === undefined
          ? []
          : [{ type: 'SELL_HOUSE', propertyId } as const]),
      ];
    }
    case 'sell':
    case 'forceSell':
      return [
        ...(state.turnPhase === 'sell'
          ? [{ type: 'CLOSE_SELL_DIALOG' } as const]
          : []),
        ...(propertyId === undefined
          ? []
          : [
              { type: 'SELL_HOUSE', propertyId } as const,
              { type: 'SELL_PROPERTY', propertyId } as const,
            ]),
      ];
    case 'trade': {
      const partner = state.players.find(
        (p) => p.id === state.trade!.toPlayerId,
      )!;
      return [
        { type: 'CLOSE_TRADE_DIALOG' },
        {
          type: 'PROPOSE_TRADE',
          offer: {
            fromPlayerId: player.id,
            toPlayerId: partner.id,
            offerProperties: player.properties.slice(0, step.target % 3),
            offerMoney: step.amount,
            offerJailCards: 0,
            requestProperties: partner.properties.slice(0, step.pick % 3),
            requestMoney: 0,
            requestJailCards: 0,
          },
        },
      ];
    }
    case 'tradeConfirm':
      return [{ type: 'ACCEPT_TRADE' }, { type: 'REJECT_TRADE' }];
    case 'forceBuy':
      return [{ type: 'FORCE_BUY' }, { type: 'DECLINE_FORCE_BUY' }];
    case 'bankrupt':
      return [{ type: 'DECLARE_BANKRUPTCY', creditorId: null }];
    // landed には、この操作の範囲では入らない
    case 'landed':
    case 'endTurn':
      return [{ type: 'END_TURN' }, ...sideActions(state, step)];
  }
}

/** 物件の持ち主の二重管理が一致し、株の枚数の合計が発行数と一致し、破産者が株を持たないことを確かめる */
function expectConserved(state: GameState, log: GameAction[]): void {
  const recent = log.slice(-5);
  const byPlayer = state.players.flatMap((p) =>
    p.properties.map((id) => `${id}:${p.id}`),
  );
  const byProperty = Object.entries(state.propertyStates).flatMap(([id, s]) =>
    s.ownerId === null ? [] : [`${id}:${s.ownerId}`],
  );
  expect({ recent, owners: byPlayer.sort() }).toEqual({
    recent,
    owners: byProperty.sort(),
  });
  const bankruptHolders = state.players.filter(
    (p) => p.isBankrupt && Object.keys(p.stocks ?? {}).length > 0,
  );
  expect({ recent, bankruptHolders }).toEqual({ recent, bankruptHolders: [] });
  for (const market of Object.values(state.stockMarket ?? {})) {
    const held = state.players.reduce(
      (sum, p) => sum + (p.stocks?.[market.color] ?? 0),
      0,
    );
    expect({
      recent,
      color: market.color,
      total: market.bankShares + held,
    }).toEqual({ recent, color: market.color, total: market.totalShares });
  }
}

/** 保存して読み戻しても、復元できて値が変わらないことを確かめる */
function expectRestorable(state: GameState, log: GameAction[]): void {
  if (state.phase !== 'playing') return;
  const recent = log.slice(-5);
  localStorage.clear();
  saveGame(state);
  // JSON は -0 を 0 に変え undefined の項目を落とすが、ゲームには影響しないため、期待値も JSON を通して比べる
  const expected: unknown = JSON.parse(JSON.stringify(state));
  expect({ recent, restored: loadGame() }).toEqual({
    recent,
    restored: expected,
  });
}

const step = fc.record({
  // 先頭の候補（手番を進める操作）を選びやすくする
  pick: fc.oneof(fc.constant(0), fc.nat({ max: 1000 })),
  target: fc.nat({ max: 1000 }),
  amount: fc.integer({ min: 1, max: 300 }),
});

afterEach(() => {
  vi.restoreAllMocks();
});

// 1 回の操作列が長く、多くのミュータントで走ることになるため、Stryker では対象から外す
describe.skipIf(import.meta.env.STRYKER_MUTATOR_WORKER !== undefined)(
  'gameReducer の保存則',
  () => {
    it('ランダムな操作列のどの時点でも、物件の持ち主と株の枚数がずれず、保存と復元もできる', async () => {
      await fc.assert(
        fc.property(
          fc.integer({ min: 0, max: 0xffffffff }),
          fc.integer({ min: MIN_PLAYERS, max: MAX_PLAYERS }),
          fc.boolean(),
          fc.boolean(),
          fc.array(step, { minLength: 300, maxLength: 600 }),
          (seed, count, loan, extensions, steps) => {
            const next = randomModule.mulberry32(seed);
            vi.spyOn(randomModule, 'getSecureRandomInt').mockImplementation(
              (min, max) => min + Math.floor(next() * (max - min + 1)),
            );
            vi.spyOn(randomModule, 'getSecureRandom').mockImplementation(next);
            let state = gameReducer(createInitialGameState(), {
              type: 'START_GAME',
              playerNames: TOKENS.slice(0, count).map((_, i) => `P${i + 1}`),
              playerTokens: TOKENS.slice(0, count),
              features: {
                stocks: true,
                insurance: true,
                loan,
                altAssets: extensions,
                macroEconomy: extensions,
                creditScore: extensions,
                progressiveTax: extensions,
                behavioralBias: extensions,
              },
            });
            const log: GameAction[] = [];
            for (const s of steps) {
              if (state.phase !== 'playing') break;
              const actions = availableActions(state, s);
              const action = actions[s.pick % actions.length]!;
              log.push(action);
              state = gameReducer(state, action);
              expectConserved(state, log);
              // 保存と復元は 1 手ごとに行うと遅いため、一部の手だけで確かめる
              if (s.target % 50 === 0) expectRestorable(state, log);
            }
            vi.restoreAllMocks();
          },
        ),
        // 操作列が長く縮小に時間がかかるため、縮小せずに最初の反例を出す
        { endOnFailure: true },
      );
    }, 90_000);
  },
);

/** 起こるはずのルールと、起きたことを見分ける条件 */
const RULES: Record<string, (state: GameState) => boolean> = {
  保険ありの火災: (s) => s.message.includes('保険で$'),
  保険なしの火災: (s) => s.message.includes('保険なしでスクラップ'),
  保険料の徴収: (s) => /の保険料\$\d+を徴収/.test(s.message),
  'VC の大成功': (s) => s.message.includes('大成功（10倍）'),
  'ESG の配当': (s) => s.message.includes('ESG投資の配当金'),
  強制的な買い取り: (s) => s.message.includes('ばいがいしたよ'),
};

// 多くのミュータントで走ることになるため、Stryker では対象から外す
describe.skipIf(import.meta.env.STRYKER_MUTATOR_WORKER !== undefined)(
  'ルールの発生',
  () => {
    it('一覧のルールが、ランダムに進めたゲームのどこかで起きる', async () => {
      const occurred = new Set<string>();
      await fc.assert(
        fc.property(
          fc.integer({ min: 0, max: 0xffffffff }),
          fc.integer({ min: MIN_PLAYERS, max: MAX_PLAYERS }),
          fc.array(step, { minLength: 300, maxLength: 600 }),
          (seed, count, steps) => {
            const next = randomModule.mulberry32(seed);
            vi.spyOn(randomModule, 'getSecureRandomInt').mockImplementation(
              (min, max) => min + Math.floor(next() * (max - min + 1)),
            );
            vi.spyOn(randomModule, 'getSecureRandom').mockImplementation(next);
            let state = gameReducer(createInitialGameState(), {
              type: 'START_GAME',
              playerNames: TOKENS.slice(0, count).map((_, i) => `P${i + 1}`),
              playerTokens: TOKENS.slice(0, count),
              features: {
                stocks: true,
                insurance: true,
                loan: true,
                altAssets: true,
                macroEconomy: true,
                creditScore: true,
                progressiveTax: true,
                behavioralBias: true,
              },
            });
            for (const s of steps) {
              if (state.phase !== 'playing') break;
              // 寄付は画面から行えないため、寄付でしか起きないルールを数えないように除く
              const actions = availableActions(state, s).filter(
                (a) => a.type !== 'DONATE',
              );
              state = gameReducer(state, actions[s.pick % actions.length]!);
              for (const [name, hasOccurred] of Object.entries(RULES)) {
                if (hasOccurred(state)) occurred.add(name);
              }
            }
            vi.restoreAllMocks();
          },
        ),
        // 発生の有無をコミットだけで決めるため、環境変数に関わらずシードと回数を固定する。
        // 操作列が長く縮小に時間がかかるため、縮小せずに最初の反例を出す
        { seed: 42, numRuns: 300, endOnFailure: true },
      );
      expect(Object.keys(RULES).filter((name) => !occurred.has(name))).toEqual(
        [],
      );
    }, 60_000);
  },
);
