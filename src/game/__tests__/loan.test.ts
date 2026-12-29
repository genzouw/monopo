import { describe, it, expect } from 'vitest';
import type { EconomyStatus, GameState, Player } from '../types';
import {
  LOAN_INTEREST_RATES,
  FIXED_LOAN_RATE,
  DEFAULT_LOAN_INTEREST_RATE,
  MAX_LOAN_TO_ASSET_RATIO,
  calculateInterest,
  calculateMaxLoanAmount,
  getLoanInterestRate,
  liquidateNonPropertyAssets,
  validateTakeLoan,
  validateRepayLoan,
  isLoanEnabled,
} from '../systems/loan';
import { STOCK_INITIAL_PRICE, STOCK_MIN_PRICE } from '../economy';
import { createInitialGameState, gameReducer } from '../reducer';
import { itemAt } from '../../test-utils';

const makeState = (overrides: Partial<GameState> = {}): GameState =>
  ({
    features: { loan: true },
    players: [
      {
        id: 'p1',
        name: 'Alice',
        token: '🚗',
        money: 1000,
        position: 0,
        properties: ['prop1'],
        inJail: false,
        jailTurns: 0,
        getOutOfJailCards: 0,
        isBankrupt: false,
        loanBalance: 0,
        creditScore: 500,
      },
    ],
    board: [
      {
        id: 'prop1',
        position: 1,
        type: 'property',
        name: 'Test Property',
        price: 200,
        mortgageValue: 100,
      },
    ],
    propertyStates: {
      prop1: { ownerId: 'p1', houses: 0, isMortgaged: false },
    },
    economyStatus: undefined,
    ...overrides,
  }) as unknown as GameState;

describe('loan', () => {
  describe('定数', () => {
    it('変動金利: 好況5%, 通常10%, 不況15%, 金融危機25%', () => {
      expect(LOAN_INTEREST_RATES.boom).toBe(0.05);
      expect(LOAN_INTEREST_RATES.normal).toBe(0.1);
      expect(LOAN_INTEREST_RATES.recession).toBe(0.15);
      expect(LOAN_INTEREST_RATES.crisis).toBe(0.25);
    });

    it('固定金利は12%', () => {
      expect(FIXED_LOAN_RATE).toBe(0.12);
    });

    it('デフォルト金利は10%', () => {
      expect(DEFAULT_LOAN_INTEREST_RATE).toBe(0.1);
    });

    it('借入上限比率は50%', () => {
      expect(MAX_LOAN_TO_ASSET_RATIO).toBe(0.5);
    });
  });

  describe('isLoanEnabled', () => {
    it('features.loan=trueで有効', () => {
      expect(isLoanEnabled(makeState())).toBe(true);
    });

    it('features.loan=falseで無効', () => {
      expect(isLoanEnabled(makeState({ features: { loan: false } }))).toBe(
        false,
      );
    });

    it('featuresが未定義でも無効', () => {
      expect(isLoanEnabled(makeState({ features: undefined }))).toBe(false);
    });
  });

  describe('calculateInterest', () => {
    it('元本×金利を切り捨て', () => {
      expect(calculateInterest(1000, 0.1)).toBe(100);
      expect(calculateInterest(1000, 0.15)).toBe(150);
    });

    it('元本が0なら0', () => {
      expect(calculateInterest(0, 0.1)).toBe(0);
    });

    it('金利が0なら0', () => {
      expect(calculateInterest(1000, 0)).toBe(0);
    });

    it('端数は切り捨て', () => {
      expect(calculateInterest(333, 0.1)).toBe(33);
    });
  });

  describe('calculateMaxLoanAmount', () => {
    it('総資産の50%がローン上限', () => {
      expect(calculateMaxLoanAmount(2000)).toBe(1000);
    });

    it('既存ローン分を差し引く', () => {
      expect(calculateMaxLoanAmount(2000, 400)).toBe(600);
    });

    it('既存ローンが上限を超えていたら0を返す', () => {
      expect(calculateMaxLoanAmount(1000, 600)).toBe(0);
    });

    it('総資産が0以下なら0', () => {
      expect(calculateMaxLoanAmount(0)).toBe(0);
      expect(calculateMaxLoanAmount(-100)).toBe(0);
    });
  });

  describe('getLoanInterestRate', () => {
    it('macroEconomy無効時はDEFAULT_LOAN_INTEREST_RATEを返す（変動）', () => {
      const state = makeState({ features: { loan: true } });
      const player = itemAt(state.players, 0);
      expect(getLoanInterestRate(state, player, 'variable')).toBe(
        DEFAULT_LOAN_INTEREST_RATE,
      );
    });

    it('固定金利タイプはFIXED_LOAN_RATEを返す（景気状態に依存しない）', () => {
      const state = makeState({
        features: { loan: true, macroEconomy: true },
        economyStatus: 'crisis',
      });
      const player = itemAt(state.players, 0);
      expect(getLoanInterestRate(state, player, 'fixed')).toBe(FIXED_LOAN_RATE);
    });

    it('macroEconomy有効・変動金利: 景気ステータスで金利が変わる', () => {
      const statuses: EconomyStatus[] = [
        'boom',
        'normal',
        'recession',
        'crisis',
      ];
      for (const status of statuses) {
        const state = makeState({
          features: { loan: true, macroEconomy: true },
          economyStatus: status,
        });
        const player = itemAt(state.players, 0);
        const expectedBase = LOAN_INTEREST_RATES[status];
        // creditScore=500（割引0）なので基本金利そのまま
        expect(getLoanInterestRate(state, player, 'variable')).toBe(
          expectedBase,
        );
      }
    });

    it('高信用スコア（700+）は変動金利に-5%割引が乗る', () => {
      const state = makeState({
        features: { loan: true, macroEconomy: true, creditScore: true },
        economyStatus: 'normal',
        players: [
          {
            id: 'p1',
            name: 'Alice',
            token: '🚗',
            money: 1000,
            position: 0,
            properties: [],
            inJail: false,
            jailTurns: 0,
            getOutOfJailCards: 0,
            isBankrupt: false,
            loanBalance: 0,
            creditScore: 750,
          },
        ],
      } as unknown as Partial<GameState>);
      const player = itemAt(state.players, 0);
      // normal=0.1 + discount(-0.05) = 0.05、ただし最低0
      expect(getLoanInterestRate(state, player, 'variable')).toBe(0.05);
    });

    it('低信用スコア（400未満）は変動金利に+5%加算される', () => {
      const state = makeState({
        features: { loan: true, macroEconomy: true, creditScore: true },
        economyStatus: 'normal',
        players: [
          {
            id: 'p1',
            name: 'Alice',
            token: '🚗',
            money: 1000,
            position: 0,
            properties: [],
            inJail: false,
            jailTurns: 0,
            getOutOfJailCards: 0,
            isBankrupt: false,
            loanBalance: 0,
            creditScore: 300,
          },
        ],
      } as unknown as Partial<GameState>);
      const player = itemAt(state.players, 0);
      // normal=0.1 + penalty(+0.05) = 0.15
      expect(getLoanInterestRate(state, player, 'variable')).toBe(0.15);
    });

    it('金利は最低0%にクランプされる', () => {
      const state = makeState({
        features: { loan: true, macroEconomy: true, creditScore: true },
        economyStatus: 'boom', // 0.05
        players: [
          {
            id: 'p1',
            name: 'Alice',
            token: '🚗',
            money: 1000,
            position: 0,
            properties: [],
            inJail: false,
            jailTurns: 0,
            getOutOfJailCards: 0,
            isBankrupt: false,
            loanBalance: 0,
            creditScore: 850, // -0.05割引
          },
        ],
      } as unknown as Partial<GameState>);
      const player = itemAt(state.players, 0);
      // boom=0.05 + discount(-0.05) = 0 → 0（負にはならない）
      expect(getLoanInterestRate(state, player, 'variable')).toBe(0);
    });
  });

  describe('validateTakeLoan', () => {
    it('正常: 借入可能', () => {
      const state = makeState();
      // 総資産: money(1000) + mortgageValue(100) = 1100
      // 借入上限: floor(1100 * 0.5) = 550
      expect(validateTakeLoan(state, 'p1', 500)).toEqual({
        ok: true,
      });
    });

    it('LOAN_DISABLED: loan機能が無効', () => {
      const state = makeState({ features: { loan: false } });
      expect(validateTakeLoan(state, 'p1', 100)).toEqual({
        ok: false,
        reason: 'LOAN_DISABLED',
      });
    });

    it('INVALID_AMOUNT: 金額が0以下', () => {
      const state = makeState();
      expect(validateTakeLoan(state, 'p1', 0)).toEqual({
        ok: false,
        reason: 'INVALID_AMOUNT',
      });
    });

    it('INVALID_AMOUNT: 金額が非整数', () => {
      const state = makeState();
      expect(validateTakeLoan(state, 'p1', 1.5)).toEqual({
        ok: false,
        reason: 'INVALID_AMOUNT',
      });
    });

    it('EXCEEDS_LIMIT: 借入上限超過', () => {
      const state = makeState();
      // 総資産1100、上限550
      expect(validateTakeLoan(state, 'p1', 600)).toEqual({
        ok: false,
        reason: 'EXCEEDS_LIMIT',
      });
    });

    it('PLAYER_NOT_FOUND: 存在しないプレイヤー', () => {
      const state = makeState();
      expect(validateTakeLoan(state, 'unknown', 100)).toEqual({
        ok: false,
        reason: 'PLAYER_NOT_FOUND',
      });
    });
  });

  describe('validateRepayLoan', () => {
    it('正常: 返済可能', () => {
      const state = makeState({
        players: [
          {
            id: 'p1',
            name: 'Alice',
            token: '🚗',
            money: 1000,
            position: 0,
            properties: [],
            inJail: false,
            jailTurns: 0,
            getOutOfJailCards: 0,
            isBankrupt: false,
            loanBalance: 500,
            creditScore: 500,
          },
        ],
      });
      expect(validateRepayLoan(state, 'p1', 300)).toEqual({ ok: true });
    });

    it('LOAN_DISABLED: loan機能が無効', () => {
      const state = makeState({ features: { loan: false } });
      expect(validateRepayLoan(state, 'p1', 100)).toEqual({
        ok: false,
        reason: 'LOAN_DISABLED',
      });
    });

    it('NO_LOAN: ローン残高がない', () => {
      const state = makeState();
      expect(validateRepayLoan(state, 'p1', 100)).toEqual({
        ok: false,
        reason: 'NO_LOAN',
      });
    });

    it('INSUFFICIENT_FUNDS: 現金不足', () => {
      const state = makeState({
        players: [
          {
            id: 'p1',
            name: 'Alice',
            token: '🚗',
            money: 50,
            position: 0,
            properties: [],
            inJail: false,
            jailTurns: 0,
            getOutOfJailCards: 0,
            isBankrupt: false,
            loanBalance: 500,
            creditScore: 500,
          },
        ],
      });
      expect(validateRepayLoan(state, 'p1', 100)).toEqual({
        ok: false,
        reason: 'INSUFFICIENT_FUNDS',
      });
    });
  });

  describe('liquidateNonPropertyAssets（株式の実効株価換金）', () => {
    const makePlayerWithStocks = (): Player => ({
      id: 'p1',
      name: 'Alice',
      token: '🚗',
      money: 0,
      position: 0,
      properties: [],
      inJail: false,
      jailTurns: 0,
      getOutOfJailCards: 0,
      isBankrupt: false,
      stocks: { brown: 10 },
    });
    const stockMarket = {
      brown: {
        color: 'brown' as const,
        pricePerShare: 100,
        totalShares: 100,
        bankShares: 90,
      },
    };

    it('景気未指定なら、1 株ずつ下がる基準価格の合計で換金する', () => {
      const { proceeds } = liquidateNonPropertyAssets(
        makePlayerWithStocks(),
        stockMarket,
      );
      expect(proceeds).toBe(725); // 95 + 90 + … + 50
    });

    it('金融危機時は実効株価（0.4倍）で換金額が下がる', () => {
      const { proceeds } = liquidateNonPropertyAssets(
        makePlayerWithStocks(),
        stockMarket,
        'crisis',
      );
      expect(proceeds).toBe(290); // 38 + 36 + … + 20
    });
  });

  describe('自動の換金と手での売却', () => {
    /** 手番のプレイヤーだけを patch で書き換えた、株・ローン・景気が有効なゲームを作る */
    const startedGame = (patch: Partial<Player>): GameState => {
      const started = gameReducer(createInitialGameState(), {
        type: 'START_GAME',
        playerNames: ['P1', 'P2'],
        playerTokens: ['🐶', '🐱'],
        features: { stocks: true, loan: true, macroEconomy: true },
      });
      return {
        ...started,
        economyStatus: 'normal',
        turnPhase: 'stock',
        players: started.players.map((p, i) =>
          i === 0 ? { ...p, ...patch } : p,
        ),
      };
    };

    /** 茶色と赤の株価を price にする */
    const withPrice = (state: GameState, price: number): GameState => ({
      ...state,
      stockMarket: {
        ...state.stockMarket,
        brown: { ...state.stockMarket!.brown!, pricePerShare: price },
        red: { ...state.stockMarket!.red!, pricePerShare: price },
      },
    });

    const statuses: EconomyStatus[] = ['boom', 'normal', 'recession', 'crisis'];
    // 下限に近い株価では、途中から 1 株の売値が下がらなくなる
    const prices = [STOCK_MIN_PRICE, STOCK_MIN_PRICE + 15, STOCK_INITIAL_PRICE];

    it.each(
      statuses.flatMap((status) => prices.map((price) => ({ status, price }))),
    )(
      '景気が $status で株価が $price のとき、全株を手で売った受取額と一致する',
      ({ status, price }) => {
        const state: GameState = {
          ...withPrice(
            startedGame({ money: 0, stocks: { brown: 10, red: 3 } }),
            price,
          ),
          economyStatus: status,
        };
        const soldBrown = gameReducer(state, {
          type: 'SELL_STOCK',
          color: 'brown',
          shares: 10,
        });
        const sold = gameReducer(soldBrown, {
          type: 'SELL_STOCK',
          color: 'red',
          shares: 3,
        });

        const { proceeds } = liquidateNonPropertyAssets(
          itemAt(state.players, 0),
          state.stockMarket,
          status,
        );

        expect(proceeds).toBeGreaterThan(0);
        expect(proceeds).toBe(itemAt(sold.players, 0).money);
      },
    );

    it.each([
      { price: STOCK_INITIAL_PRICE, brown: 50, red: 85 },
      {
        price: STOCK_MIN_PRICE + 15,
        brown: STOCK_MIN_PRICE,
        red: STOCK_MIN_PRICE,
      },
      { price: STOCK_MIN_PRICE, brown: STOCK_MIN_PRICE, red: STOCK_MIN_PRICE },
    ])(
      '株価が $price のとき、換金したあとの市場は手で売ったあとと一致する',
      ({ price, brown, red }) => {
        const started = startedGame({
          money: -1,
          stocks: { brown: 10, red: 3 },
        });
        const state: GameState = {
          ...withPrice(started, price),
          features: { ...started.features, behavioralBias: true },
        };
        const sold = (
          [
            { type: 'SELL_STOCK', color: 'brown', shares: 10 },
            { type: 'SELL_STOCK', color: 'red', shares: 3 },
          ] as const
        ).reduce<GameState>(gameReducer, {
          ...state,
          players: state.players.map((p) => ({ ...p, money: 0 })),
        });

        const settled = gameReducer(state, { type: 'CLOSE_STOCK_DIALOG' });

        expect(settled.stockMarket?.brown?.pricePerShare).toBe(brown);
        expect(settled.stockMarket?.red?.pricePerShare).toBe(red);
        expect(settled.stockMarket).toEqual(sold.stockMarket);
        // 買い越しの記録も、売った枚数だけ減る
        expect(settled.behavioralBias?.brown?.recent).toEqual([
          { turn: 0, net: -10 },
        ]);
        expect(settled.behavioralBias).toEqual(sold.behavioralBias);
      },
    );

    it('換金したあとに同じ銘柄を売る他のプレイヤーは、下がった株価で売る', () => {
      const state = startedGame({ money: -1, stocks: { brown: 10 } });
      const settled = gameReducer(
        {
          ...state,
          players: state.players.map((p, i) =>
            i === 1 ? { ...p, money: 0, stocks: { brown: 1 } } : p,
          ),
        },
        { type: 'CLOSE_STOCK_DIALOG' },
      );
      const sold = gameReducer(
        { ...settled, currentPlayerIndex: 1 },
        { type: 'SELL_STOCK', color: 'brown', shares: 1 },
      );
      // 株価は $100 から 10 枚分下がって $50。その次の 1 枚の売値は $45
      expect(itemAt(sold.players, 1).money).toBe(45);
    });

    it('株を買った手番の支払いで換金されても、買値を超える額は戻らない', () => {
      const bought = gameReducer(startedGame({ money: 1500 }), {
        type: 'BUY_STOCK',
        color: 'brown',
        shares: 10,
      });
      expect(itemAt(bought.players, 0).money).toBe(275);
      // 残りの $275 に対して $300 を支払う
      const settled = gameReducer(
        {
          ...bought,
          players: bought.players.map((p, i) =>
            i === 0 ? { ...p, money: p.money - 300 } : p,
          ),
        },
        { type: 'CLOSE_STOCK_DIALOG' },
      );
      const player = itemAt(settled.players, 0);
      expect(player.stocks).toBeUndefined();
      expect(player.money).toBe(1200);
    });

    // $150 の株 10 枚の受取額は $1,225
    it.each([
      {
        name: '同額なら、破産せずに手番を続ける',
        debt: 1225,
        properties: [],
        expected: { money: 0, isBankrupt: false, turnPhase: 'roll' },
      },
      {
        name: '比べて $1 多く物件があれば、強制売却になる',
        debt: 1226,
        properties: ['mediterranean'],
        expected: { money: -1, isBankrupt: false, turnPhase: 'forceSell' },
      },
      {
        name: '比べて $1 多く物件も無ければ、破産する',
        debt: 1226,
        properties: [],
        expected: { money: 0, isBankrupt: true, turnPhase: 'roll' },
      },
    ])('負債が受取額と$name', ({ debt, properties, expected }) => {
      const state = withPrice(
        startedGame({ money: -debt, properties, stocks: { brown: 10 } }),
        150,
      );
      const next = gameReducer(state, { type: 'CLOSE_STOCK_DIALOG' });
      const { money, isBankrupt } = itemAt(next.players, 0);
      expect({ money, isBankrupt, turnPhase: next.turnPhase }).toEqual(
        expected,
      );
    });
  });
});
