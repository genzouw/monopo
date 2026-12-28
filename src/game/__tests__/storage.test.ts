import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  saveGame,
  loadGame,
  clearSave,
  saveSetupConfig,
  loadSetupConfig,
} from '../storage';
import type { GameState } from '../types';
import { TOKENS } from '../types';
import { BOARD_SPACES } from '../board';

const STORAGE_KEY = 'monopo-save';
const SETUP_KEY = 'monopo-setup';
const LEGACY_STORAGE_KEY = 'monopoly-save';
const LEGACY_SETUP_KEY = 'monopoly-setup';

const createPlayingState = (): GameState => ({
  phase: 'playing',
  players: [
    {
      id: 'p1',
      name: 'たろう',
      token: '🚗',
      money: 1500,
      position: 0,
      properties: [],
      inJail: false,
      jailTurns: 0,
      getOutOfJailCards: 0,
      isBankrupt: false,
    },
    {
      id: 'p2',
      name: 'はなこ',
      token: '🎩',
      money: 1500,
      position: 0,
      properties: [],
      inJail: false,
      jailTurns: 0,
      getOutOfJailCards: 0,
      isBankrupt: false,
    },
  ],
  currentPlayerIndex: 0,
  board: BOARD_SPACES,
  propertyStates: {},
  cards: { chance: [], communityChest: [] },
  dice: { values: [1, 1], doubles: 0, rolled: false },
  turnPhase: 'roll',
  auction: null,
  trade: null,
  currentCard: null,
  message: '',
  winnerId: null,
});

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('saveGame / loadGame', () => {
  it('phase=playingのstateを保存して復元できる', () => {
    const state = createPlayingState();
    saveGame(state);
    const loaded = loadGame();
    expect(loaded).not.toBeNull();
    expect(loaded?.players[0]?.name).toBe('たろう');
  });

  it('phase=playing以外のstateは保存しない', () => {
    const state = { ...createPlayingState(), phase: 'setup' } as GameState;
    saveGame(state);
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it('保存がなければnullを返す', () => {
    expect(loadGame()).toBeNull();
  });

  it('抵当中の物件を含む保存データは抵当を解除して復元する', () => {
    const state = createPlayingState();
    state.propertyStates = {
      mediterranean: { ownerId: 'p1', houses: 0, isMortgaged: true },
    };
    saveGame(state);
    expect(loadGame()?.propertyStates.mediterranean).toEqual({
      ownerId: 'p1',
      houses: 0,
      isMortgaged: false,
    });
  });

  it('phaseがplayingでない保存データはnullを返す', () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ ...createPlayingState(), phase: 'setup' }),
    );
    expect(loadGame()).toBeNull();
  });

  it('playersが空ならnullを返す', () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ ...createPlayingState(), players: [] }),
    );
    expect(loadGame()).toBeNull();
  });

  it('playersが配列でなければnullを返す', () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ ...createPlayingState(), players: 'not-an-array' }),
    );
    expect(loadGame()).toBeNull();
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ ...createPlayingState(), players: {} }),
    );
    expect(loadGame()).toBeNull();
  });

  it('playersがMIN_PLAYERS未満ならnullを返す', () => {
    const base = createPlayingState();
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ ...base, players: [base.players[0]] }),
    );
    expect(loadGame()).toBeNull();
  });

  it('playersにnullや非オブジェクトが含まれていればnullを返す', () => {
    const base = createPlayingState();
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ ...base, players: [base.players[0], null] }),
    );
    expect(loadGame()).toBeNull();
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ ...base, players: [base.players[0], 'string'] }),
    );
    expect(loadGame()).toBeNull();
  });

  describe('スキーマ検証（Issue #932）', () => {
    it('現行の saveGame が書き出した状態を、そのまま読み戻せる', () => {
      const state = createPlayingState();
      saveGame(state);
      expect(loadGame()).toEqual(state);
    });

    it.each(['propertyStates', 'dice', 'cards', 'turnPhase', 'message'])(
      '必須フィールド %s を欠いた保存データは null を返す',
      (key) => {
        const data: Record<string, unknown> = { ...createPlayingState() };
        delete data[key];
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
        expect(loadGame()).toBeNull();
      },
    );

    it('players[].properties を欠いた保存データは null を返す', () => {
      const state = createPlayingState();
      const players = state.players.map((p) => {
        const copy: Record<string, unknown> = { ...p };
        delete copy.properties;
        return copy;
      });
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...state, players }));
      expect(loadGame()).toBeNull();
    });

    it('省略可能なフィールドを持たない（拡張前の）保存データは復元できる', () => {
      const state = createPlayingState();
      saveGame(state);
      const loaded = loadGame();
      expect(loaded).not.toBeNull();
      expect(loaded?.features).toBeUndefined();
      expect(loaded?.stockMarket).toBeUndefined();
    });

    it.each([0, 7, 1.5, -1])(
      'さいころの目が %s の保存データは null を返す',
      (die) => {
        const dice = { values: [die, 1], doubles: 0, rolled: true };
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({ ...createPlayingState(), dice }),
        );
        expect(loadGame()).toBeNull();
      },
    );

    /**
     * 先頭プレイヤーの brown の持株数を、JSON の字面のまま書き換えて保存する。
     * `1e309` は `JSON.stringify` で書けないため、文字列を差し替える。
     *
     * @param literal - 持株数に置く JSON の数値リテラル
     */
    const saveWithShares = (literal: string) => {
      const state = createPlayingState();
      const players = [
        { ...state.players[0], stocks: { brown: 'SHARES' } },
        state.players[1],
      ];
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ ...state, players }).replace('"SHARES"', literal),
      );
    };

    it.each(['1e309', '101', '-1', '1.5'])(
      '持株数が %s の保存データは null を返す',
      (literal) => {
        saveWithShares(literal);
        expect(loadGame()).toBeNull();
      },
    );

    it.each([0, 100])('持株数が %s の保存データは復元できる', (shares) => {
      saveWithShares(String(shares));
      expect(loadGame()?.players[0]?.stocks).toEqual({ brown: shares });
    });

    it('money が数値でない保存データは null を返す', () => {
      const state = createPlayingState();
      const players = [
        { ...state.players[0], money: '1500' },
        state.players[1],
      ];
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...state, players }));
      expect(loadGame()).toBeNull();
    });
  });

  describe('手番と位置の範囲検証', () => {
    /**
     * 保存データの一部を書き換えて localStorage に置く。
     *
     * @param patch - 書き換える state の値
     */
    const saveWith = (patch: Record<string, unknown>) => {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ ...createPlayingState(), ...patch }),
      );
    };

    /**
     * 先頭プレイヤーの position だけを書き換えた players を返す。
     *
     * @param position - 先頭プレイヤーに設定する位置（信頼できない値を想定）
     * @returns 書き換え後の players
     */
    const playersWithPosition = (position: unknown) => {
      const [first, ...rest] = createPlayingState().players;
      return [{ ...first, position }, ...rest];
    };

    it.each([
      ['プレイヤー数と同じ', 2],
      ['負の値', -1],
      ['小数', 0.5],
      ['数値でない', '0'],
      ['未指定', undefined],
    ])('currentPlayerIndexが%sならnullを返す', (_, currentPlayerIndex) => {
      saveWith({ currentPlayerIndex });
      expect(loadGame()).toBeNull();
    });

    it('currentPlayerIndexが最後のプレイヤーなら復元できる', () => {
      saveWith({ currentPlayerIndex: 1 });
      expect(loadGame()?.currentPlayerIndex).toBe(1);
    });

    it.each([
      ['盤面のマス数と同じ', BOARD_SPACES.length],
      ['負の値', -1],
      ['小数', 1.5],
      ['数値でない', '3'],
      ['null', null],
    ])('positionが%sならnullを返す', (_, position) => {
      saveWith({ players: playersWithPosition(position) });
      expect(loadGame()).toBeNull();
    });

    it('positionが最後のマスなら復元できる', () => {
      saveWith({ players: playersWithPosition(BOARD_SPACES.length - 1) });
      expect(loadGame()?.players[0]?.position).toBe(BOARD_SPACES.length - 1);
    });

    it.each([
      ['空配列', []],
      ['配列でない', {}],
      ['1マス不足', BOARD_SPACES.slice(0, -1)],
      ['1マス超過', [...BOARD_SPACES, BOARD_SPACES[0]]],
    ])('boardが%sならnullを返す', (_, board) => {
      saveWith({ board });
      expect(loadGame()).toBeNull();
    });
  });

  it('壊れたJSONはnullを返す', () => {
    localStorage.setItem(STORAGE_KEY, '{ invalid json');
    expect(loadGame()).toBeNull();
  });

  // P2-a 拡張: economyStatus のサニタイズ（不正値によるUIクラッシュ防止）
  it('economyStatusが不正な値ならundefinedに矯正される', () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        ...createPlayingState(),
        economyStatus: 'invalid-status',
      }),
    );
    const loaded = loadGame();
    expect(loaded).not.toBeNull();
    expect(loaded?.economyStatus).toBeUndefined();
  });

  it('economyStatusが正当な値ならそのまま復元される', () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        ...createPlayingState(),
        economyStatus: 'recession',
      }),
    );
    const loaded = loadGame();
    expect(loaded?.economyStatus).toBe('recession');
  });

  it('economyStatusが未指定ならundefinedのまま復元される', () => {
    const loaded = (() => {
      saveGame(createPlayingState());
      return loadGame();
    })();
    expect(loaded?.economyStatus).toBeUndefined();
  });

  // P3 拡張: 暗号資産の値動きのシード。不正な値は捨て、次の END_TURN で作り直す
  it('cryptoSeed が範囲内の整数ならそのまま復元される', () => {
    saveGame({ ...createPlayingState(), cryptoSeed: 0xffff_ffff });
    expect(loadGame()?.cryptoSeed).toBe(0xffff_ffff);
  });

  it.each([
    ['負の数', -1],
    ['32 ビットを超える数', 0x1_0000_0000],
    ['小数', 1.5],
    ['文字列', '1'],
  ])('cryptoSeed が%sなら undefined に矯正される', (_label, cryptoSeed) => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ ...createPlayingState(), cryptoSeed }),
    );
    const loaded = loadGame();
    expect(loaded).not.toBeNull();
    expect(loaded?.cryptoSeed).toBeUndefined();
  });

  it('saveGameはlocalStorageの例外を握りつぶす', () => {
    const spy = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new Error('quota exceeded');
      });
    expect(() => saveGame(createPlayingState())).not.toThrow();
    spy.mockRestore();
  });

  // セキュリティ回帰テスト: safeJsonReviverによる__proto__/constructorキーの除去
  describe('プロトタイプ汚染対策（safeJsonReviver）', () => {
    afterEach(() => {
      // 万一テストが汚染を検出できず失敗した場合でも、他テストへの汚染波及を防ぐ
      delete (Object.prototype as Record<string, unknown>).polluted;
      delete (Object.prototype as Record<string, unknown>).polluted2;
    });

    it('トップレベルの__proto__/constructorペイロードはObject.prototypeを汚染しない', () => {
      const base = createPlayingState();
      const raw = JSON.stringify(base);
      // 末尾の `}` の直前に、悪意ある __proto__ / constructor キーを注入する
      const polluted = `${raw.slice(0, -1)},"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted2":true}}}`;
      localStorage.setItem(STORAGE_KEY, polluted);

      const loaded = loadGame();

      expect(loaded).not.toBeNull();
      expect(
        (Object.prototype as Record<string, unknown>).polluted,
      ).toBeUndefined();
      expect(
        (Object.prototype as Record<string, unknown>).polluted2,
      ).toBeUndefined();
      expect(Object.getPrototypeOf(loaded)).toBe(Object.prototype);
      expect(Object.prototype.hasOwnProperty.call(loaded, '__proto__')).toBe(
        false,
      );
      expect(Object.prototype.hasOwnProperty.call(loaded, 'constructor')).toBe(
        false,
      );
    });

    it('ネストしたプレイヤーオブジェクト内の__proto__/constructorペイロードも除去される', () => {
      const base = createPlayingState();
      const player = base.players[0];
      const rawPlayer = JSON.stringify(player);
      const pollutedPlayer = `${rawPlayer.slice(0, -1)},"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted2":true}}}`;
      const polluted = JSON.stringify(base).replace(rawPlayer, pollutedPlayer);
      localStorage.setItem(STORAGE_KEY, polluted);

      const loaded = loadGame();

      expect(loaded).not.toBeNull();
      expect(
        (Object.prototype as Record<string, unknown>).polluted,
      ).toBeUndefined();
      expect(
        (Object.prototype as Record<string, unknown>).polluted2,
      ).toBeUndefined();
      expect(Object.getPrototypeOf(loaded?.players[0])).toBe(Object.prototype);
      expect(
        Object.prototype.hasOwnProperty.call(loaded?.players[0], '__proto__'),
      ).toBe(false);
      expect(
        Object.prototype.hasOwnProperty.call(loaded?.players[0], 'constructor'),
      ).toBe(false);
    });
  });
});

describe('legacy key migration', () => {
  it('旧キー(monopoly-save)のデータを読み込んで新キーに移行する', () => {
    const legacyState = createPlayingState();
    localStorage.setItem(LEGACY_STORAGE_KEY, JSON.stringify(legacyState));
    const loaded = loadGame();
    expect(loaded).not.toBeNull();
    expect(loaded?.players[0]?.name).toBe('たろう');
    expect(localStorage.getItem(STORAGE_KEY)).not.toBeNull();
    expect(localStorage.getItem(LEGACY_STORAGE_KEY)).toBeNull();
  });

  it('新キーが存在する場合は旧キーを参照しない', () => {
    const newState = createPlayingState();
    localStorage.setItem(STORAGE_KEY, JSON.stringify(newState));
    localStorage.setItem(
      LEGACY_STORAGE_KEY,
      JSON.stringify({
        ...newState,
        players: [{ ...newState.players[0], name: 'old' }],
      }),
    );
    expect(loadGame()?.players[0]?.name).toBe('たろう');
    expect(localStorage.getItem(LEGACY_STORAGE_KEY)).not.toBeNull();
  });

  it('旧キー(monopoly-setup)のSetupConfigを読み込んで新キーに移行する', () => {
    const legacyConfig = {
      playerCount: 3,
      names: ['A', 'B', 'C', 'D'],
      tokens: [TOKENS[0], TOKENS[1], TOKENS[2], TOKENS[3]],
    };
    localStorage.setItem(LEGACY_SETUP_KEY, JSON.stringify(legacyConfig));
    expect(loadSetupConfig()).toEqual(legacyConfig);
    expect(localStorage.getItem(SETUP_KEY)).not.toBeNull();
    expect(localStorage.getItem(LEGACY_SETUP_KEY)).toBeNull();
  });
});

describe('clearSave', () => {
  it('保存データを削除する', () => {
    saveGame(createPlayingState());
    expect(localStorage.getItem(STORAGE_KEY)).not.toBeNull();
    clearSave();
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it('旧キーの保存データも削除する', () => {
    localStorage.setItem(LEGACY_STORAGE_KEY, 'something');
    clearSave();
    expect(localStorage.getItem(LEGACY_STORAGE_KEY)).toBeNull();
  });

  it('removeItem例外を握りつぶす', () => {
    const spy = vi
      .spyOn(Storage.prototype, 'removeItem')
      .mockImplementation(() => {
        throw new Error('failed');
      });
    expect(() => clearSave()).not.toThrow();
    spy.mockRestore();
  });
});

describe('saveSetupConfig / loadSetupConfig', () => {
  const validConfig = {
    playerCount: 3,
    names: ['A', 'B', 'C', 'D'],
    tokens: [TOKENS[0], TOKENS[1], TOKENS[2], TOKENS[3]],
  };

  it('正常な設定を保存して復元できる', () => {
    saveSetupConfig(validConfig);
    expect(loadSetupConfig()).toEqual(validConfig);
  });

  it('保存がなければnullを返す', () => {
    expect(loadSetupConfig()).toBeNull();
  });

  it('壊れたJSONはnullを返す', () => {
    localStorage.setItem(SETUP_KEY, 'not-json');
    expect(loadSetupConfig()).toBeNull();
  });

  it('playerCountが範囲外ならnullを返す', () => {
    localStorage.setItem(
      SETUP_KEY,
      JSON.stringify({ ...validConfig, playerCount: 5 }),
    );
    expect(loadSetupConfig()).toBeNull();
    localStorage.setItem(
      SETUP_KEY,
      JSON.stringify({ ...validConfig, playerCount: 1 }),
    );
    expect(loadSetupConfig()).toBeNull();
  });

  it('playerCountが数値でなければnullを返す', () => {
    localStorage.setItem(
      SETUP_KEY,
      JSON.stringify({ ...validConfig, playerCount: '3' }),
    );
    expect(loadSetupConfig()).toBeNull();
  });

  it('namesの長さが4でなければnullを返す', () => {
    localStorage.setItem(
      SETUP_KEY,
      JSON.stringify({ ...validConfig, names: ['A', 'B', 'C'] }),
    );
    expect(loadSetupConfig()).toBeNull();
  });

  it('tokensの長さが4でなければnullを返す', () => {
    localStorage.setItem(
      SETUP_KEY,
      JSON.stringify({ ...validConfig, tokens: [TOKENS[0]] }),
    );
    expect(loadSetupConfig()).toBeNull();
  });

  it('namesが配列でなければnullを返す', () => {
    localStorage.setItem(
      SETUP_KEY,
      JSON.stringify({ ...validConfig, names: 'ABCD' }),
    );
    expect(loadSetupConfig()).toBeNull();
  });

  it('tokensが配列でなければnullを返す', () => {
    localStorage.setItem(
      SETUP_KEY,
      JSON.stringify({ ...validConfig, tokens: 'XXXX' }),
    );
    expect(loadSetupConfig()).toBeNull();
  });

  it('namesに非文字列が混ざっていればnullを返す', () => {
    localStorage.setItem(
      SETUP_KEY,
      JSON.stringify({ ...validConfig, names: ['A', 'B', 'C', 1] }),
    );
    expect(loadSetupConfig()).toBeNull();
  });

  it('namesの長さが20文字を超えていればnullを返す', () => {
    localStorage.setItem(
      SETUP_KEY,
      JSON.stringify({
        ...validConfig,
        names: ['A', 'B', 'C', 'A'.repeat(21)],
      }),
    );
    expect(loadSetupConfig()).toBeNull();
  });

  it('非常に長い文字列（DoS試行）はnullを返す', () => {
    localStorage.setItem(
      SETUP_KEY,
      JSON.stringify({
        ...validConfig,
        names: ['A'.repeat(300), 'B', 'C', 'D'],
      }),
    );
    expect(loadSetupConfig()).toBeNull();
  });

  it('絵文字（サロゲートペア）はコードポイント基準で文字数判定する', () => {
    // 絵文字20文字（UTF-16コードユニットでは40だが、コードポイントでは20）はOK
    const ok = '🎩'.repeat(20);
    saveSetupConfig({ ...validConfig, names: [ok, 'B', 'C', 'D'] });
    expect(loadSetupConfig()).not.toBeNull();
    // 絵文字21文字（コードポイント21）はNG
    localStorage.setItem(
      SETUP_KEY,
      JSON.stringify({
        ...validConfig,
        names: ['🎩'.repeat(21), 'B', 'C', 'D'],
      }),
    );
    expect(loadSetupConfig()).toBeNull();
  });

  it('tokensに未知の値が含まれていればnullを返す', () => {
    localStorage.setItem(
      SETUP_KEY,
      JSON.stringify({
        ...validConfig,
        tokens: [TOKENS[0], TOKENS[1], TOKENS[2], '🦄'],
      }),
    );
    expect(loadSetupConfig()).toBeNull();
  });

  it('saveSetupConfigはlocalStorageの例外を握りつぶす', () => {
    const spy = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new Error('quota exceeded');
      });
    expect(() => saveSetupConfig(validConfig)).not.toThrow();
    spy.mockRestore();
  });

  // P1 拡張: features の保存・復元
  it('features を含む設定を保存して復元できる', () => {
    saveSetupConfig({
      ...validConfig,
      features: { stocks: true },
    });
    const loaded = loadSetupConfig();
    expect(loaded?.features).toEqual({ stocks: true });
  });

  it('features が未指定なら features は undefined', () => {
    saveSetupConfig(validConfig);
    const loaded = loadSetupConfig();
    expect(loaded?.features).toBeUndefined();
  });

  it('features の非 boolean な値は読み込み時に破棄される', () => {
    localStorage.setItem(
      SETUP_KEY,
      JSON.stringify({
        ...validConfig,
        features: { stocks: 'yes' },
      }),
    );
    const loaded = loadSetupConfig();
    expect(loaded?.features).toEqual({});
  });

  // P2-c 拡張: insurance フラグの保存・復元
  it('features.insurance を保存して復元できる', () => {
    saveSetupConfig({
      ...validConfig,
      features: { insurance: true },
    });
    const loaded = loadSetupConfig();
    expect(loaded?.features).toEqual({ insurance: true });
  });

  // P2-a 拡張: macroEconomy フラグの保存・復元
  it('features.macroEconomy を保存して復元できる', () => {
    saveSetupConfig({
      ...validConfig,
      features: { macroEconomy: true },
    });
    const loaded = loadSetupConfig();
    expect(loaded?.features).toEqual({ macroEconomy: true });
  });

  // Phase 3 拡張: progressiveTax フラグの保存・復元
  it('features.progressiveTax を保存して復元できる', () => {
    saveSetupConfig({
      ...validConfig,
      features: { progressiveTax: true },
    });
    const loaded = loadSetupConfig();
    expect(loaded?.features).toEqual({ progressiveTax: true });
  });

  // Phase 3 拡張: loan フラグの保存・復元
  it('features.loan を保存して復元できる', () => {
    saveSetupConfig({
      ...validConfig,
      features: { loan: true },
    });
    const loaded = loadSetupConfig();
    expect(loaded?.features).toEqual({ loan: true });
  });

  // Phase 3-a 拡張: creditScore フラグの保存・復元
  it('features.creditScore を保存して復元できる', () => {
    saveSetupConfig({
      ...validConfig,
      features: { creditScore: true },
    });
    const loaded = loadSetupConfig();
    expect(loaded?.features).toEqual({ creditScore: true });
  });

  it('features.creditScore の非 boolean な値は読み込み時に破棄される', () => {
    localStorage.setItem(
      SETUP_KEY,
      JSON.stringify({
        ...validConfig,
        features: { creditScore: 'yes' },
      }),
    );
    const loaded = loadSetupConfig();
    expect(loaded?.features).toEqual({});
  });

  // P3 拡張: altAssets フラグの保存・復元
  it('features.altAssets を保存して復元できる', () => {
    saveSetupConfig({
      ...validConfig,
      features: { altAssets: true },
    });
    const loaded = loadSetupConfig();
    expect(loaded?.features).toEqual({ altAssets: true });
  });

  it('features.altAssets の非 boolean な値は読み込み時に破棄される', () => {
    localStorage.setItem(
      SETUP_KEY,
      JSON.stringify({
        ...validConfig,
        features: { altAssets: 'yes' },
      }),
    );
    const loaded = loadSetupConfig();
    expect(loaded?.features).toEqual({});
  });

  it('features の複数フラグを同時に保存・復元できる', () => {
    saveSetupConfig({
      ...validConfig,
      features: {
        stocks: true,
        insurance: true,
        macroEconomy: false,
        progressiveTax: true,
        loan: true,
        creditScore: true,
      },
    });
    const loaded = loadSetupConfig();
    expect(loaded?.features).toEqual({
      stocks: true,
      insurance: true,
      macroEconomy: false,
      progressiveTax: true,
      loan: true,
      creditScore: true,
    });
  });
});

describe('loadGame: behavioralBias の検証', () => {
  function saveWithBias(
    bias: unknown,
    features: Record<string, boolean> = { stocks: true, behavioralBias: true },
  ) {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        ...createPlayingState(),
        features,
        behavioralBias: bias,
      }),
    );
  }

  it('正しい形は保持する', () => {
    const bias = {
      brown: { recent: [{ turn: 1, net: 4 }], bubbleStartedTurn: 1 },
    };
    saveWithBias(bias);
    expect(loadGame()?.behavioralBias).toEqual(bias);
  });

  it('不正な市場状態・未知の色は取り除く', () => {
    saveWithBias({
      brown: { recent: [{ turn: 'x', net: 1 }], bubbleStartedTurn: null },
      blue: { recent: [], bubbleStartedTurn: 2 },
      unknown: { recent: [], bubbleStartedTurn: 1 },
    });
    expect(loadGame()?.behavioralBias).toEqual({
      blue: { recent: [], bubbleStartedTurn: 2 },
    });
  });

  it('履歴が巨大な配列・NaN 相当の値は取り除く', () => {
    saveWithBias({
      brown: {
        recent: Array.from({ length: 1000 }, (_, i) => ({ turn: i, net: 1 })),
        bubbleStartedTurn: null,
      },
      red: { recent: [], bubbleStartedTurn: 1.5 },
    });
    expect(loadGame()?.behavioralBias).toEqual({});
  });

  it('履歴の不正な entry（null・非数の net）と bubbleStartedTurn の不正値は市場ごと取り除く', () => {
    saveWithBias({
      brown: { recent: [null], bubbleStartedTurn: null },
      red: { recent: [{ turn: 1, net: 'a' }], bubbleStartedTurn: null },
      blue: { recent: [], bubbleStartedTurn: 'x' },
      green: { recent: [{ turn: 2, net: 3 }], bubbleStartedTurn: null },
    });
    expect(loadGame()?.behavioralBias).toEqual({
      green: { recent: [{ turn: 2, net: 3 }], bubbleStartedTurn: null },
    });
  });

  it('配列・文字列など object でない値は undefined に落とす', () => {
    saveWithBias([1, 2]);
    expect(loadGame()).not.toBeNull();
    expect(loadGame()?.behavioralBias).toBeUndefined();
    saveWithBias('x');
    expect(loadGame()).not.toBeNull();
    expect(loadGame()?.behavioralBias).toBeUndefined();
    saveWithBias(null);
    expect(loadGame()).not.toBeNull();
    expect(loadGame()?.behavioralBias).toBeUndefined();
  });

  it('機能 OFF の保存データに残った状態は持ち越さない', () => {
    saveWithBias(
      { brown: { recent: [], bubbleStartedTurn: 1 } },
      { stocks: true },
    );
    expect(loadGame()?.behavioralBias).toBeUndefined();
  });

  it('stocks OFF（behavioralBias のみ ON）でも作動しないため持ち越さない', () => {
    saveWithBias(
      { brown: { recent: [], bubbleStartedTurn: 1 } },
      { stocks: false, behavioralBias: true },
    );
    expect(loadGame()?.behavioralBias).toBeUndefined();
  });

  it('loadSetupConfig は behavioralBias の boolean を受け入れる', () => {
    localStorage.setItem(
      SETUP_KEY,
      JSON.stringify({
        playerCount: 2,
        names: ['A', 'B', 'C', 'D'],
        tokens: [TOKENS[0], TOKENS[1], TOKENS[2], TOKENS[3]],
        features: { stocks: true, behavioralBias: true },
      }),
    );
    expect(loadSetupConfig()?.features?.behavioralBias).toBe(true);
  });
});
