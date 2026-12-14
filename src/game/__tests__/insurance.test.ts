import { describe, it, expect, vi, afterEach } from 'vitest';
import * as randomModule from '../random';
import { createInitialGameState, gameReducer } from '../reducer';
import {
  FIRE_PROBABILITY,
  FIRE_SCRAP_RATE,
  INSURANCE_COLLECT_INTERVAL,
  INSURANCE_RATE,
  calculateFirePayout,
  calculatePremium,
  isInsuranceEnabled,
  isPropertyInsured,
  shouldCollectPremium,
} from '../insurance';
import type { GameState } from '../types';
import { itemAt } from '../../test-utils';

function startGame(features?: { insurance?: boolean }): GameState {
  return gameReducer(createInitialGameState(), {
    type: 'START_GAME',
    playerNames: ['たろう', 'はなこ'],
    playerTokens: ['🚗', '🎩'],
    ...(features && { features }),
  });
}

// ── 純粋関数のテスト ──

describe('insurance.ts 純粋関数', () => {
  describe('定数', () => {
    it('INSURANCE_RATE は 0.03', () => {
      expect(INSURANCE_RATE).toBe(0.03);
    });
    it('FIRE_PROBABILITY は 0.02', () => {
      expect(FIRE_PROBABILITY).toBe(0.02);
    });
    it('FIRE_SCRAP_RATE は 0.20', () => {
      expect(FIRE_SCRAP_RATE).toBe(0.2);
    });
    it('INSURANCE_COLLECT_INTERVAL は 10', () => {
      expect(INSURANCE_COLLECT_INTERVAL).toBe(10);
    });
  });

  describe('calculatePremium', () => {
    it('評価額 200 の3%は 6', () => {
      expect(calculatePremium(200)).toBe(6);
    });
    it('評価額 0 は 0', () => {
      expect(calculatePremium(0)).toBe(0);
    });
    it('端数は切り捨て（評価額 333 → floor(9.99) = 9）', () => {
      expect(calculatePremium(333)).toBe(9);
    });
  });

  describe('shouldCollectPremium', () => {
    it('turnCount=0 は徴収しない', () => {
      expect(shouldCollectPremium(0)).toBe(false);
    });
    it('turnCount=10 は徴収する', () => {
      expect(shouldCollectPremium(10)).toBe(true);
    });
    it('turnCount=20 は徴収する', () => {
      expect(shouldCollectPremium(20)).toBe(true);
    });
    it('turnCount=5 は徴収しない', () => {
      expect(shouldCollectPremium(5)).toBe(false);
    });
    it('turnCount=11 は徴収しない', () => {
      expect(shouldCollectPremium(11)).toBe(false);
    });
  });

  describe('calculateFirePayout', () => {
    it('保険あり: 評価額100%を返す', () => {
      expect(calculateFirePayout(200, true)).toBe(200);
    });
    it('保険なし: 評価額の20%（スクラップ）を返す', () => {
      expect(calculateFirePayout(200, false)).toBe(40);
    });
    it('保険なし: 端数切り捨て（評価額 333 → floor(66.6) = 66）', () => {
      expect(calculateFirePayout(333, false)).toBe(66);
    });
  });

  describe('isPropertyInsured', () => {
    it('undefined の insuranceState では false', () => {
      expect(isPropertyInsured(undefined, 'prop-1')).toBe(false);
    });
    it('加入済みは true', () => {
      expect(isPropertyInsured({ 'prop-1': true }, 'prop-1')).toBe(true);
    });
    it('未加入は false', () => {
      expect(isPropertyInsured({ 'prop-1': true }, 'prop-2')).toBe(false);
    });
  });

  describe('isInsuranceEnabled', () => {
    it('features.insurance=true のとき有効', () => {
      const state = startGame({ insurance: true });
      expect(isInsuranceEnabled(state)).toBe(true);
    });
    it('features.insurance=false のとき無効', () => {
      const state = startGame({ insurance: false });
      expect(isInsuranceEnabled(state)).toBe(false);
    });
    it('features が未定義のとき無効', () => {
      const state = startGame();
      expect(isInsuranceEnabled(state)).toBe(false);
    });
  });
});

// ── Reducer 統合テスト ──

describe('reducer 保険統合', () => {
  describe('START_GAME', () => {
    it('insurance=true で insuranceState が {} に初期化される', () => {
      const state = startGame({ insurance: true });
      expect(state.insuranceState).toEqual({});
    });
    it('insurance=false で insuranceState が undefined', () => {
      const state = startGame({ insurance: false });
      expect(state.insuranceState).toBeUndefined();
    });
    it('turnCount=0 で初期化される', () => {
      const state = startGame({ insurance: true });
      expect(state.turnCount).toBe(0);
    });
  });

  describe('BUY_INSURANCE / CANCEL_INSURANCE', () => {
    function buyProperty(state: GameState): GameState {
      const withPosition = {
        ...state,
        players: state.players.map((p, i) =>
          i === 0 ? { ...p, position: 1 } : p,
        ),
      };
      return gameReducer(withPosition, { type: 'BUY_PROPERTY' });
    }

    it('insurance OFF のとき BUY_INSURANCE は無視される', () => {
      let state = startGame({ insurance: false });
      state = buyProperty(state);
      const propId = itemAt(itemAt(state.players, 0).properties, 0);
      const before = itemAt(state.players, 0).money;
      state = gameReducer(state, { type: 'BUY_INSURANCE', propertyId: propId });
      expect(state.players[0]?.money).toBe(before);
      expect(state.insuranceState).toBeUndefined();
    });

    it('保険加入で保険料が引かれ insuranceState に登録される', () => {
      let state = startGame({ insurance: true });
      state = buyProperty(state);
      const propId = itemAt(itemAt(state.players, 0).properties, 0);
      const space = state.board.find((s) => s.id === propId)!;
      const expectedPremium = Math.floor((space.price ?? 0) * INSURANCE_RATE);
      const moneyBefore = itemAt(state.players, 0).money;
      state = gameReducer(state, { type: 'BUY_INSURANCE', propertyId: propId });
      expect(state.players[0]?.money).toBe(moneyBefore - expectedPremium);
      expect(state.insuranceState?.[propId]).toBe(true);
    });

    it('すでに加入済みの物件に再度 BUY_INSURANCE しても変化なし', () => {
      let state = startGame({ insurance: true });
      state = buyProperty(state);
      const propId = itemAt(itemAt(state.players, 0).properties, 0);
      state = gameReducer(state, { type: 'BUY_INSURANCE', propertyId: propId });
      const moneyAfterFirst = itemAt(state.players, 0).money;
      state = gameReducer(state, { type: 'BUY_INSURANCE', propertyId: propId });
      expect(state.players[0]?.money).toBe(moneyAfterFirst);
    });

    it('CANCEL_INSURANCE で insuranceState から削除される', () => {
      let state = startGame({ insurance: true });
      state = buyProperty(state);
      const propId = itemAt(itemAt(state.players, 0).properties, 0);
      state = gameReducer(state, { type: 'BUY_INSURANCE', propertyId: propId });
      expect(state.insuranceState?.[propId]).toBe(true);
      state = gameReducer(state, {
        type: 'CANCEL_INSURANCE',
        propertyId: propId,
      });
      expect(state.insuranceState?.[propId]).toBeUndefined();
    });

    it('自分が所有していない物件の保険加入はできない', () => {
      let state = startGame({ insurance: true });
      state = buyProperty(state);
      const propId = itemAt(itemAt(state.players, 0).properties, 0);
      const stateWithP2Turn = {
        ...state,
        currentPlayerIndex: 1,
      };
      const moneyBefore = itemAt(stateWithP2Turn.players, 1).money;
      const after = gameReducer(stateWithP2Turn, {
        type: 'BUY_INSURANCE',
        propertyId: propId,
      });
      expect(after.players[1]?.money).toBe(moneyBefore);
      expect(after.insuranceState?.[propId]).toBeUndefined();
    });

    it('火災リスクのない鉄道（railroad）には保険加入できない', () => {
      let state = startGame({ insurance: true });
      state = {
        ...state,
        players: state.players.map((p, i) =>
          i === 0 ? { ...p, position: 5 } : p,
        ),
      };
      state = gameReducer(state, { type: 'BUY_PROPERTY' });
      const propId = itemAt(itemAt(state.players, 0).properties, 0);
      const moneyBefore = itemAt(state.players, 0).money;
      const after = gameReducer(state, {
        type: 'BUY_INSURANCE',
        propertyId: propId,
      });
      expect(after.players[0]?.money).toBe(moneyBefore);
      expect(after.insuranceState?.[propId]).toBeUndefined();
    });

    it('火災リスクのない公共施設（utility）には保険加入できない', () => {
      let state = startGame({ insurance: true });
      state = {
        ...state,
        players: state.players.map((p, i) =>
          i === 0 ? { ...p, position: 12 } : p,
        ),
      };
      state = gameReducer(state, { type: 'BUY_PROPERTY' });
      const propId = itemAt(itemAt(state.players, 0).properties, 0);
      const moneyBefore = itemAt(state.players, 0).money;
      const after = gameReducer(state, {
        type: 'BUY_INSURANCE',
        propertyId: propId,
      });
      expect(after.players[0]?.money).toBe(moneyBefore);
      expect(after.insuranceState?.[propId]).toBeUndefined();
    });
  });

  describe('END_TURN: turnCount インクリメント', () => {
    it('END_TURN のたびに turnCount が +1 される', () => {
      let state = startGame({ insurance: true });
      expect(state.turnCount).toBe(0);
      state = { ...state, dice: { values: [1, 2], doubles: 0, rolled: true } };
      state = gameReducer(state, { type: 'END_TURN' });
      expect(state.turnCount).toBe(1);
      state = { ...state, dice: { values: [1, 2], doubles: 0, rolled: true } };
      state = gameReducer(state, { type: 'END_TURN' });
      expect(state.turnCount).toBe(2);
    });

    it('insurance=false でも turnCount は増加する（フラグと独立）', () => {
      let state = startGame();
      state = { ...state, dice: { values: [1, 2], doubles: 0, rolled: true } };
      state = gameReducer(state, { type: 'END_TURN' });
      expect(state.turnCount).toBe(1);
    });
  });

  describe('END_TURN: 火災発生シナリオ', () => {
    afterEach(() => vi.restoreAllMocks());

    function buyPropertyForPlayer(state: GameState): {
      state: GameState;
      propId: string;
    } {
      const withPosition = {
        ...state,
        players: state.players.map((p, i) =>
          i === 0 ? { ...p, position: 1 } : p,
        ),
      };
      const afterBuy = gameReducer(withPosition, { type: 'BUY_PROPERTY' });
      return {
        state: afterBuy,
        propId: itemAt(itemAt(afterBuy.players, 0).properties, 0),
      };
    }

    it('END_TURN 時に火災が発生し物件が消滅する（保険あり）', () => {
      vi.spyOn(randomModule, 'getSecureRandomInt').mockReturnValue(1);
      let state = startGame({ insurance: true });
      const { state: withProp, propId } = buyPropertyForPlayer(state);
      state = gameReducer(withProp, {
        type: 'BUY_INSURANCE',
        propertyId: propId,
      });
      const moneyBefore = itemAt(state.players, 0).money;
      const space = state.board.find((s) => s.id === propId)!;
      state = { ...state, dice: { values: [1, 2], doubles: 0, rolled: true } };
      state = gameReducer(state, { type: 'END_TURN' });
      expect(itemAt(state.players, 0).properties).not.toContain(propId);
      expect(state.players[0]?.money).toBe(moneyBefore + (space.price ?? 0));
      expect(state.insuranceState?.[propId]).toBeUndefined();
    });

    it('END_TURN 時に火災が発生し物件が消滅する（保険なし）', () => {
      vi.spyOn(randomModule, 'getSecureRandomInt').mockReturnValue(1);
      let state = startGame({ insurance: true });
      const { state: withProp, propId } = buyPropertyForPlayer(state);
      const moneyBefore = itemAt(withProp.players, 0).money;
      const space = withProp.board.find((s) => s.id === propId)!;
      const scrapValue = Math.floor((space.price ?? 0) * FIRE_SCRAP_RATE);
      state = {
        ...withProp,
        dice: { values: [1, 2], doubles: 0, rolled: true },
      };
      state = gameReducer(state, { type: 'END_TURN' });
      expect(itemAt(state.players, 0).properties).not.toContain(propId);
      expect(state.players[0]?.money).toBe(moneyBefore + scrapValue);
    });

    it('火災発生時は火災メッセージがターン告知に上書きされず表示される', () => {
      vi.spyOn(randomModule, 'getSecureRandomInt').mockReturnValue(1);
      let state = startGame({ insurance: true });
      const { state: withProp, propId } = buyPropertyForPlayer(state);
      const space = withProp.board.find((s) => s.id === propId)!;
      state = {
        ...withProp,
        dice: { values: [1, 2], doubles: 0, rolled: true },
      };
      state = gameReducer(state, { type: 'END_TURN' });
      // 火災で物件が消滅したことがプレイヤーに通知される
      expect(state.message).toContain('火災');
      expect(state.message).toContain(space.name);
      // 次のプレイヤーへのターン告知も併記される
      expect(state.message).toContain('はなこのばんだよ');
    });

    it('火災が発生しなければ従来どおりターン告知のみ表示される', () => {
      // 山札のシャッフルに影響しないよう、ゲーム開始後にモックする
      let state = startGame({ insurance: true });
      vi.spyOn(randomModule, 'getSecureRandomInt').mockReturnValue(99);
      const { state: withProp } = buyPropertyForPlayer(state);
      state = {
        ...withProp,
        dice: { values: [1, 2], doubles: 0, rolled: true },
      };
      state = gameReducer(state, { type: 'END_TURN' });
      expect(state.message).toBe('はなこのばんだよ！サイコロをふろう！');
    });

    it('保険料残高不足時に保険が全解除されマイナス残高にならない', () => {
      // 山札のシャッフルに影響しないよう、ゲーム開始後にモックする
      let state = startGame({ insurance: true });
      vi.spyOn(randomModule, 'getSecureRandomInt').mockReturnValue(99);
      const { state: withProp, propId } = buyPropertyForPlayer(state);
      state = gameReducer(withProp, {
        type: 'BUY_INSURANCE',
        propertyId: propId,
      });
      state = {
        ...state,
        players: state.players.map((p, i) =>
          i === 0 ? { ...p, money: 0 } : p,
        ),
        turnCount: 9,
      };
      state = { ...state, dice: { values: [1, 2], doubles: 0, rolled: true } };
      state = gameReducer(state, { type: 'END_TURN' });
      expect(state.insuranceState?.[propId]).toBeUndefined();
      expect(state.players[0]?.money).toBeGreaterThanOrEqual(0);
    });
  });
});

// ── 持ち主の移転 ──

describe('持ち主が変わった物件の保険とポイズンピル', () => {
  afterEach(() => vi.restoreAllMocks());

  /**
   * 3 人のゲームを始め、物件に持ち主・保険・ポイズンピルを付ける。
   *
   * @param owners - 物件 ID から持ち主の ID への対応。ここに挙げた物件はすべて保険に加入し、ポイズンピルを発動した状態にする
   * @param features - ゲームの拡張機能
   * @returns 準備したゲームの状態
   */
  function setup(
    owners: Record<string, string | null>,
    features: { insurance: boolean } = { insurance: true },
  ): GameState {
    const state = gameReducer(createInitialGameState(), {
      type: 'START_GAME',
      playerNames: ['たろう', 'はなこ', 'じろう'],
      playerTokens: ['🚗', '🎩', '👞'],
      features,
    });
    const propertyStates = { ...state.propertyStates };
    for (const [propId, ownerId] of Object.entries(owners)) {
      propertyStates[propId] = {
        ownerId,
        houses: 0,
        isMortgaged: false,
        poisonPillActive: true,
      };
    }
    return {
      ...state,
      propertyStates,
      ...(features.insurance && {
        insuranceState: Object.fromEntries(
          Object.keys(owners).map((propId) => [propId, true]),
        ),
      }),
      players: state.players.map((p) => ({
        ...p,
        properties: Object.entries(owners)
          .filter(([, ownerId]) => ownerId === p.id)
          .map(([propId]) => propId),
      })),
    };
  }

  /**
   * 物件の保険とポイズンピルが外れていることを確かめる。
   *
   * @param state - 確かめるゲームの状態
   * @param propId - 物件 ID
   */
  function expectReleased(state: GameState, propId: string): void {
    expect(state.insuranceState?.[propId]).toBeUndefined();
    expect(state.propertyStates[propId]?.poisonPillActive).toBeUndefined();
  }

  /**
   * 物件の保険とポイズンピルが残っていることを確かめる。
   *
   * @param state - 確かめるゲームの状態
   * @param propId - 物件 ID
   */
  function expectKept(state: GameState, propId: string): void {
    expect(state.insuranceState?.[propId]).toBe(true);
    expect(state.propertyStates[propId]?.poisonPillActive).toBe(true);
  }

  it('取引で渡した物件と受け取った物件の両方で外れ、取引しなかった物件には残る', () => {
    let state = setup({
      mediterranean: 'player-0',
      baltic: 'player-0',
      oriental: 'player-1',
    });
    state = gameReducer(state, {
      type: 'PROPOSE_TRADE',
      offer: {
        fromPlayerId: 'player-0',
        toPlayerId: 'player-1',
        offerProperties: ['mediterranean'],
        offerMoney: 0,
        offerJailCards: 0,
        requestProperties: ['oriental'],
        requestMoney: 0,
        requestJailCards: 0,
      },
    });
    const next = gameReducer(state, { type: 'ACCEPT_TRADE' });
    expect(next.propertyStates['mediterranean']?.ownerId).toBe('player-1');
    expect(next.propertyStates['oriental']?.ownerId).toBe('player-0');
    expectReleased(next, 'mediterranean');
    expectReleased(next, 'oriental');
    expectKept(next, 'baltic');
  });

  it('売りだしの落札で外れる', () => {
    let state = setup({ mediterranean: 'player-0', baltic: 'player-0' });
    state = gameReducer(state, {
      type: 'SELL_PROPERTY',
      propertyId: 'mediterranean',
    });
    // player-1 が入札し、player-2 がパスすると player-1 が落札する
    state = gameReducer(state, { type: 'PLACE_BID', amount: 60 });
    const next = gameReducer(state, { type: 'PASS_AUCTION' });
    expect(next.propertyStates['mediterranean']?.ownerId).toBe('player-1');
    expectReleased(next, 'mediterranean');
    expectKept(next, 'baltic');
  });

  it('売りだしで誰も入札せず銀行の物件に戻ると外れる', () => {
    let state = setup({ mediterranean: 'player-0', baltic: 'player-0' });
    state = gameReducer(state, {
      type: 'SELL_PROPERTY',
      propertyId: 'mediterranean',
    });
    state = gameReducer(state, { type: 'PASS_AUCTION' });
    const next = gameReducer(state, { type: 'PASS_AUCTION' });
    expect(next.propertyStates['mediterranean']?.ownerId).toBeNull();
    expectReleased(next, 'mediterranean');
    expectKept(next, 'baltic');
  });

  it('強制買収で保険も外れる', () => {
    let state = setup({ mediterranean: 'player-1', baltic: 'player-1' });
    state = {
      ...state,
      players: state.players.map((p) =>
        p.id === 'player-0' ? { ...p, position: 1, money: 2000 } : p,
      ),
      turnPhase: 'forceBuy',
    };
    const next = gameReducer(state, { type: 'FORCE_BUY' });
    expect(next.propertyStates['mediterranean']?.ownerId).toBe('player-0');
    expectReleased(next, 'mediterranean');
    expectKept(next, 'baltic');
  });

  it('破産で債権者に渡った物件から外れる', () => {
    const state = setup({ mediterranean: 'player-0', oriental: 'player-1' });
    // 破産は手番終了時の処理を通るため、残る物件が火災で消えないよう乱数を固定する
    vi.spyOn(randomModule, 'getSecureRandomInt').mockReturnValue(99);
    const next = gameReducer(state, {
      type: 'DECLARE_BANKRUPTCY',
      creditorId: 'player-1',
    });
    expect(next.propertyStates['mediterranean']?.ownerId).toBe('player-1');
    expectReleased(next, 'mediterranean');
    expectKept(next, 'oriental');
  });

  it('破産で銀行に戻った物件から外れる', () => {
    const state = setup({ mediterranean: 'player-0', oriental: 'player-1' });
    // 破産は手番終了時の処理を通るため、残る物件が火災で消えないよう乱数を固定する
    vi.spyOn(randomModule, 'getSecureRandomInt').mockReturnValue(99);
    const next = gameReducer(state, {
      type: 'DECLARE_BANKRUPTCY',
      creditorId: null,
    });
    expect(next.propertyStates['mediterranean']?.ownerId).toBeNull();
    expectReleased(next, 'mediterranean');
    expectKept(next, 'oriental');
  });

  it('修正前の保存データで銀行の物件に残っていた保険とポイズンピルは、買ったときに外れる', () => {
    let state = setup({ mediterranean: null });
    state = {
      ...state,
      players: state.players.map((p) =>
        p.id === 'player-0' ? { ...p, position: 1 } : p,
      ),
    };
    const next = gameReducer(state, { type: 'BUY_PROPERTY' });
    expect(next.propertyStates['mediterranean']?.ownerId).toBe('player-0');
    expectReleased(next, 'mediterranean');
  });

  it('保険機能が OFF のとき、持ち主が変わっても insuranceState は undefined のまま', () => {
    let state = setup({ mediterranean: 'player-0' }, { insurance: false });
    state = gameReducer(state, {
      type: 'PROPOSE_TRADE',
      offer: {
        fromPlayerId: 'player-0',
        toPlayerId: 'player-1',
        offerProperties: ['mediterranean'],
        offerMoney: 0,
        offerJailCards: 0,
        requestProperties: [],
        requestMoney: 0,
        requestJailCards: 0,
      },
    });
    const next = gameReducer(state, { type: 'ACCEPT_TRADE' });
    expect(next.propertyStates['mediterranean']?.ownerId).toBe('player-1');
    expect(
      next.propertyStates['mediterranean']?.poisonPillActive,
    ).toBeUndefined();
    expect(next.insuranceState).toBeUndefined();
  });
});
