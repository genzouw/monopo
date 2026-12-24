import * as randomModule from '../random';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { createInitialGameState, gameReducer } from '../reducer';
import type { GameState, Card, Player } from '../types';
import type { GameAction } from '../actions';
import { itemAt, valueOf } from '../../test-utils';
import { getSpaceAt } from '../rules';
import { CHANCE_CARDS, COMMUNITY_CHEST_CARDS } from '../cards';

// ── ヘルパー ──

function startedGame(count = 2): GameState {
  const names = Array.from({ length: count }, (_, i) => `プレイヤー${i + 1}`);
  const tokens = Array.from(
    { length: count },
    (_, i) => ['🚗', '🎩', '👞', '🐕', '🚀', '🌟'][i] ?? '🚗',
  );
  const initial = createInitialGameState();
  return gameReducer(initial, {
    type: 'START_GAME',
    playerNames: names,
    playerTokens: tokens,
  });
}

function withCurrentPlayer(
  state: GameState,
  updates: Partial<GameState['players'][0]>,
): GameState {
  return {
    ...state,
    players: state.players.map((p, i) =>
      i === state.currentPlayerIndex ? { ...p, ...updates } : p,
    ),
  };
}

function withPropertyOwner(
  state: GameState,
  propertyId: string,
  ownerId: string | null,
  extra: Partial<GameState['propertyStates'][string]> = {},
): GameState {
  return {
    ...state,
    propertyStates: {
      ...state.propertyStates,
      [propertyId]: {
        ...valueOf(state.propertyStates, propertyId),
        ownerId,
        ...extra,
      },
    },
  };
}

// ── handleLanding 経由のシナリオ ──

describe('FINISH_MOVING - handleLanding 各種マス', () => {
  it('go-to-jail マスにとまると刑務所に送られる', () => {
    let state = startedGame();
    // position 22 から +8 で position 30 (go-to-jail)
    state = withCurrentPlayer(state, { position: 22 });
    state = {
      ...state,
      dice: { values: [4, 4], doubles: 1, rolled: true },
      turnPhase: 'moving',
    };
    const next = gameReducer(state, { type: 'FINISH_MOVING' });
    expect(next.players[0]?.position).toBe(10);
    expect(next.players[0]?.inJail).toBe(true);
    expect(next.turnPhase).toBe('endTurn');
  });

  it('税金マスでは action フェーズに入る', () => {
    let state = startedGame();
    state = withCurrentPlayer(state, { position: 0 });
    state = {
      ...state,
      dice: { values: [2, 2], doubles: 1, rolled: true },
      turnPhase: 'moving',
    };
    const next = gameReducer(state, { type: 'FINISH_MOVING' });
    // position 4 = income-tax
    expect(next.players[0]?.position).toBe(4);
    expect(next.turnPhase).toBe('action');
  });

  it('チャンスマスでは action フェーズに入る', () => {
    let state = startedGame();
    state = withCurrentPlayer(state, { position: 0 });
    state = {
      ...state,
      dice: { values: [3, 4], doubles: 0, rolled: true },
      turnPhase: 'moving',
    };
    const next = gameReducer(state, { type: 'FINISH_MOVING' });
    // position 7 = chance-1
    expect(next.players[0]?.position).toBe(7);
    expect(next.turnPhase).toBe('action');
  });

  it('おたすけマスでは action フェーズに入る', () => {
    let state = startedGame();
    state = withCurrentPlayer(state, { position: 0 });
    state = {
      ...state,
      dice: { values: [1, 1], doubles: 1, rolled: true },
      turnPhase: 'moving',
    };
    const next = gameReducer(state, { type: 'FINISH_MOVING' });
    // position 2 = community-chest-1
    expect(next.players[0]?.position).toBe(2);
    expect(next.turnPhase).toBe('action');
  });

  it('自分の物件にとまると endTurn になる', () => {
    let state = startedGame();
    state = withPropertyOwner(state, 'baltic', 'player-0');
    state = withCurrentPlayer(state, { position: 0 });
    state = {
      ...state,
      dice: { values: [1, 2], doubles: 0, rolled: true },
      turnPhase: 'moving',
    };
    const next = gameReducer(state, { type: 'FINISH_MOVING' });
    expect(next.players[0]?.position).toBe(3);
    expect(next.turnPhase).toBe('endTurn');
  });

  it('他のプレイヤーの物件にとまると家賃を払う', () => {
    let state = startedGame();
    // baltic (price=60, base rent=4) を player-1 が所有（カラーグループ未制覇）
    state = withPropertyOwner(state, 'baltic', 'player-1');
    state = withCurrentPlayer(state, { position: 0 });
    state = {
      ...state,
      dice: { values: [1, 2], doubles: 0, rolled: true },
      turnPhase: 'moving',
    };
    const next = gameReducer(state, { type: 'FINISH_MOVING' });
    expect(next.players[0]?.money).toBe(1496); // -4 (rent)
    expect(next.players[1]?.money).toBe(1504); // +4 (rent)
  });

  it('3倍以上買い可能な額のとき forceBuy フェーズに入る', () => {
    let state = startedGame();
    // baltic (price=60, 3倍=180) を player-1 が所有、player-0 は十分なお金あり
    state = withPropertyOwner(state, 'baltic', 'player-1');
    state = withCurrentPlayer(state, { position: 0, money: 1000 });
    state = {
      ...state,
      dice: { values: [1, 2], doubles: 0, rolled: true },
      turnPhase: 'moving',
    };
    const next = gameReducer(state, { type: 'FINISH_MOVING' });
    expect(next.turnPhase).toBe('forceBuy');
  });
});

// ── DECLINE_PURCHASE → オークション ──

describe('DECLINE_PURCHASE', () => {
  it('オークションを開始する', () => {
    let state = startedGame();
    state = withCurrentPlayer(state, { position: 1 });
    state = { ...state, turnPhase: 'action' };
    const next = gameReducer(state, { type: 'DECLINE_PURCHASE' });
    expect(next.turnPhase).toBe('auction');
    expect(next.auction).not.toBeNull();
    expect(next.auction?.propertyId).toBe('mediterranean');
  });

  it('開始価格は物件のオーナーなしの購入価格になる', () => {
    let state = startedGame();
    state = withCurrentPlayer(state, { position: 1 });
    state = { ...state, turnPhase: 'action' };
    const next = gameReducer(state, { type: 'DECLINE_PURCHASE' });
    // mediterranean.price = 60
    expect(next.auction?.currentBid).toBe(60);
    expect(next.auction?.currentBidderId).toBeNull();
  });

  it('税金マスではオークションを始めない（#926）', () => {
    let state = startedGame();
    // position=4 は income-tax（物件の状態を持たない）
    state = withCurrentPlayer(state, { position: 4 });
    state = { ...state, turnPhase: 'action' };
    const next = gameReducer(state, { type: 'DECLINE_PURCHASE' });
    expect(next).toBe(state);
  });

  it('持ち主のいる物件ではオークションを始めない', () => {
    let state = startedGame();
    state = withCurrentPlayer(state, { position: 1 });
    state = withPropertyOwner(state, 'mediterranean', 'player-1');
    state = { ...state, turnPhase: 'action' };
    const next = gameReducer(state, { type: 'DECLINE_PURCHASE' });
    expect(next).toBe(state);
  });
});

// ── PLACE_BID / PASS_AUCTION ──

describe('オークション (PLACE_BID / PASS_AUCTION)', () => {
  it('PLACE_BID で入札額が更新される', () => {
    let state = startedGame();
    state = withCurrentPlayer(state, { position: 1 });
    state = gameReducer(
      { ...state, turnPhase: 'action' },
      { type: 'DECLINE_PURCHASE' },
    );
    // mediterranean.price=60 が開始価格なので、それを超える額で入札
    const next = gameReducer(state, { type: 'PLACE_BID', amount: 70 });
    expect(next.auction?.currentBid).toBe(70);
    expect(next.auction?.currentBidderId).toBe('player-0');
  });

  it('PLACE_BID で現在のビッド以下は無視', () => {
    let state = startedGame();
    state = withCurrentPlayer(state, { position: 1 });
    state = gameReducer(
      { ...state, turnPhase: 'action' },
      { type: 'DECLINE_PURCHASE' },
    );
    state = gameReducer(state, { type: 'PLACE_BID', amount: 100 });
    const next = gameReducer(state, { type: 'PLACE_BID', amount: 50 });
    expect(next.auction?.currentBid).toBe(100);
  });

  it('PLACE_BID で開始価格と同額の入札は受け入れられる（初回入札）', () => {
    let state = startedGame();
    state = withCurrentPlayer(state, { position: 1 });
    state = gameReducer(
      { ...state, turnPhase: 'action' },
      { type: 'DECLINE_PURCHASE' },
    );
    // 開始価格は60なので、60と同額の入札は受け入れられる
    const next = gameReducer(state, { type: 'PLACE_BID', amount: 60 });
    expect(next.auction?.currentBid).toBe(60);
    expect(next.auction?.currentBidderId).toBe('player-0');
  });

  it('PLACE_BID で開始価格未満の入札は拒否される', () => {
    let state = startedGame();
    state = withCurrentPlayer(state, { position: 1 });
    state = gameReducer(
      { ...state, turnPhase: 'action' },
      { type: 'DECLINE_PURCHASE' },
    );
    // 開始価格は60なので、60未満の入札は拒否される
    const next = gameReducer(state, { type: 'PLACE_BID', amount: 59 });
    expect(next.auction?.currentBid).toBe(60);
    expect(next.auction?.currentBidderId).toBeNull();
  });

  it('最初のプレイヤーがパスしても次のプレイヤーにビッドのターンが回る', () => {
    let state = startedGame();
    state = withCurrentPlayer(state, { position: 1 });
    state = gameReducer(
      { ...state, turnPhase: 'action' },
      { type: 'DECLINE_PURCHASE' },
    );
    // 最初のビッダー (player-0) がパス → 終了せず player-1 のターンに移る
    const next = gameReducer(state, { type: 'PASS_AUCTION' });
    expect(next.auction).not.toBeNull();
    expect(next.turnPhase).toBe('auction');
    expect(next.auction?.activePlayerIndex).toBe(1);
    expect(next.auction?.passedPlayerIds).toEqual(['player-0']);
  });

  it('3人プレイで入札者なしのまま全員がパスするまで終了しない', () => {
    let state = startedGame(3);
    state = withCurrentPlayer(state, { position: 1 });
    state = gameReducer(
      {
        ...state,
        dice: { ...state.dice, rolled: true },
        turnPhase: 'action',
      },
      { type: 'DECLINE_PURCHASE' },
    );
    // player-0 がパス → 続行、player-1 のターン
    state = gameReducer(state, { type: 'PASS_AUCTION' });
    expect(state.auction).not.toBeNull();
    expect(state.auction?.activePlayerIndex).toBe(1);
    // player-1 がパス → 続行、player-2 のターン
    state = gameReducer(state, { type: 'PASS_AUCTION' });
    expect(state.auction).not.toBeNull();
    expect(state.auction?.activePlayerIndex).toBe(2);
    // player-2 がパス → 全員パス → 終了
    const next = gameReducer(state, { type: 'PASS_AUCTION' });
    expect(next.auction).toBeNull();
    expect(next.turnPhase).toBe('endTurn');
  });

  it('全員パスで誰も買わなかった場合（DECLINE_PURCHASE 由来は空白地のまま）', () => {
    let state = startedGame();
    state = withCurrentPlayer(state, { position: 1 });
    state = gameReducer(
      {
        ...state,
        dice: { ...state.dice, rolled: true },
        turnPhase: 'action',
      },
      { type: 'DECLINE_PURCHASE' },
    );
    state = gameReducer(state, { type: 'PASS_AUCTION' });
    const next = gameReducer(state, { type: 'PASS_AUCTION' });
    expect(next.auction).toBeNull();
    expect(next.turnPhase).toBe('endTurn');
    // 物件は空白地のまま、所持金変動なし
    expect(next.propertyStates['mediterranean']?.ownerId).toBeNull();
    expect(next.players[0]?.money).toBe(1500);
    expect(next.players[1]?.money).toBe(1500);
  });

  it('入札者が居て他がパスすれば落札される', () => {
    let state = startedGame();
    state = withCurrentPlayer(state, { position: 1 });
    state = gameReducer(
      { ...state, turnPhase: 'action' },
      { type: 'DECLINE_PURCHASE' },
    );
    state = gameReducer(state, { type: 'PLACE_BID', amount: 100 });
    const next = gameReducer(state, { type: 'PASS_AUCTION' });
    expect(next.auction).toBeNull();
    expect(next.players[0]?.money).toBe(1400); // -100
    expect(next.players[0]?.properties).toContain('mediterranean');
    expect(next.propertyStates['mediterranean']?.ownerId).toBe('player-0');
  });
});

// ── BUILD_HOUSE / SELL_HOUSE ──

describe('BUILD_HOUSE / SELL_HOUSE', () => {
  function setupBrownGroupOwned(): GameState {
    let state = startedGame();
    // brown グループ（mediterranean, baltic）を player-0 が独占
    state = withPropertyOwner(state, 'mediterranean', 'player-0');
    state = withPropertyOwner(state, 'baltic', 'player-0');
    state = withCurrentPlayer(state, {
      properties: ['mediterranean', 'baltic'],
    });
    return state;
  }

  it('家を建てるとお金が減り houses が増える', () => {
    const state = setupBrownGroupOwned();
    const next = gameReducer(state, {
      type: 'BUILD_HOUSE',
      propertyId: 'mediterranean',
    });
    // mediterranean.houseCost = 50
    expect(next.players[0]?.money).toBe(1450);
    expect(next.propertyStates['mediterranean']?.houses).toBe(1);
  });

  it('家を売ると半額もらえて houses が減る', () => {
    let state = setupBrownGroupOwned();
    // 家を1軒建てた状態
    state = {
      ...state,
      propertyStates: {
        ...state.propertyStates,
        mediterranean: {
          ...valueOf(state.propertyStates, 'mediterranean'),
          houses: 1,
        },
      },
    };
    const next = gameReducer(state, {
      type: 'SELL_HOUSE',
      propertyId: 'mediterranean',
    });
    // sellPrice = floor(50 / 2) = 25
    expect(next.players[0]?.money).toBe(1525);
    expect(next.propertyStates['mediterranean']?.houses).toBe(0);
  });

  it('canBuildHouse が false のときは何もしない', () => {
    const state = startedGame();
    const next = gameReducer(state, {
      type: 'BUILD_HOUSE',
      propertyId: 'mediterranean',
    });
    expect(next).toEqual(state);
  });

  it('canSellHouse が false のときは何もしない', () => {
    const state = startedGame();
    const next = gameReducer(state, {
      type: 'SELL_HOUSE',
      propertyId: 'mediterranean',
    });
    expect(next).toEqual(state);
  });
});

// ── FORCE_BUY / DECLINE_FORCE_BUY ──

describe('FORCE_BUY / DECLINE_FORCE_BUY', () => {
  it('3倍買い（家なし）で物件を奪える', () => {
    let state = startedGame();
    state = withPropertyOwner(state, 'mediterranean', 'player-1');
    state = {
      ...state,
      players: state.players.map((p) =>
        p.id === 'player-1'
          ? { ...p, properties: ['mediterranean'] }
          : p.id === 'player-0'
            ? { ...p, position: 1, money: 1000 }
            : p,
      ),
      turnPhase: 'forceBuy',
    };
    const next = gameReducer(state, { type: 'FORCE_BUY' });
    // P1.2 拡張: 家なしなので乗数3倍。cost = floor(60 * 3.0) = 180, toOwner = floor(180 * 60%) = 108
    expect(next.players[0]?.money).toBe(820);
    expect(next.players[1]?.money).toBe(1608);
    expect(next.players[0]?.properties).toContain('mediterranean');
    expect(next.propertyStates['mediterranean']?.ownerId).toBe('player-0');
    expect(next.turnPhase).toBe('endTurn');
  });

  it('ポイズンピル有効物件の3倍買いはボーナス乗数が適用される', () => {
    let state = startedGame();
    state = withPropertyOwner(state, 'mediterranean', 'player-1', {
      poisonPillActive: true,
    });
    state = {
      ...state,
      players: state.players.map((p) =>
        p.id === 'player-1'
          ? { ...p, properties: ['mediterranean'] }
          : p.id === 'player-0'
            ? { ...p, position: 1, money: 2000 }
            : p,
      ),
      turnPhase: 'forceBuy',
    };
    const next = gameReducer(state, { type: 'FORCE_BUY' });
    // ポイズンピル有効: 家なし乗数3倍 + ボーナス1 = 4倍
    // cost = floor(60 * 4.0) = 240, toOwner = floor(240 * 60%) = 144
    expect(next.players[0]?.money).toBe(1760);
    expect(next.players[1]?.money).toBe(1644);
    expect(next.players[0]?.properties).toContain('mediterranean');
    expect(next.turnPhase).toBe('endTurn');
  });

  it('DECLINE_FORCE_BUY で endTurn に戻る', () => {
    const state = startedGame();
    const next = gameReducer(
      { ...state, turnPhase: 'forceBuy' },
      { type: 'DECLINE_FORCE_BUY' },
    );
    expect(next.turnPhase).toBe('endTurn');
  });
});

// ── ACTIVATE_POISON_PILL ──

describe('ACTIVATE_POISON_PILL', () => {
  it('所有物件にポイズンピルを発動できる', () => {
    let state = startedGame();
    state = withPropertyOwner(state, 'mediterranean', 'player-0');
    state = {
      ...state,
      players: state.players.map((p) =>
        p.id === 'player-0' ? { ...p, properties: ['mediterranean'] } : p,
      ),
      turnPhase: 'action',
    };
    const next = gameReducer(state, {
      type: 'ACTIVATE_POISON_PILL',
      propertyId: 'mediterranean',
    });
    expect(next.propertyStates['mediterranean']?.poisonPillActive).toBe(true);
    expect(next.turnPhase).toBe('action');
  });

  it('他プレイヤーの物件にはポイズンピルを発動できない', () => {
    let state = startedGame();
    state = withPropertyOwner(state, 'mediterranean', 'player-1');
    state = {
      ...state,
      players: state.players.map((p) =>
        p.id === 'player-1' ? { ...p, properties: ['mediterranean'] } : p,
      ),
      turnPhase: 'action',
    };
    const next = gameReducer(state, {
      type: 'ACTIVATE_POISON_PILL',
      propertyId: 'mediterranean',
    });
    expect(
      valueOf(next.propertyStates, 'mediterranean').poisonPillActive,
    ).toBeFalsy();
  });
});

// ── DRAW_CARD / DISMISS_CARD で applyCardEffect の各分岐 ──

describe('DRAW_CARD + DISMISS_CARD (applyCardEffect)', () => {
  function withTopCard(state: GameState, card: Card): GameState {
    return card.type === 'chance'
      ? { ...state, cards: { ...state.cards, chance: [card] } }
      : { ...state, cards: { ...state.cards, communityChest: [card] } };
  }

  it('money 動作 (受け取り)', () => {
    let state = startedGame();
    state = withCurrentPlayer(state, { position: 7 });
    state = withTopCard(state, {
      id: 'test1',
      type: 'chance',
      text: 'test',
      action: { type: 'money', amount: 100 },
    });
    state = gameReducer(state, { type: 'DRAW_CARD' });
    const next = gameReducer(state, { type: 'DISMISS_CARD' });
    expect(next.players[0]?.money).toBe(1600);
    expect(next.turnPhase).toBe('endTurn');
  });

  it('money 動作 (支払い)', () => {
    let state = startedGame();
    state = withCurrentPlayer(state, { position: 7 });
    state = withTopCard(state, {
      id: 'test2',
      type: 'chance',
      text: 'test',
      action: { type: 'money', amount: -50 },
    });
    state = gameReducer(state, { type: 'DRAW_CARD' });
    const next = gameReducer(state, { type: 'DISMISS_CARD' });
    expect(next.players[0]?.money).toBe(1450);
  });

  it('moneyFromPlayers (受け取り)', () => {
    let state = startedGame(3);
    state = withCurrentPlayer(state, { position: 7 });
    state = withTopCard(state, {
      id: 'test3',
      type: 'chance',
      text: 'test',
      action: { type: 'moneyFromPlayers', amount: 10 },
    });
    state = gameReducer(state, { type: 'DRAW_CARD' });
    const next = gameReducer(state, { type: 'DISMISS_CARD' });
    expect(next.players[0]?.money).toBe(1520); // 1500 + 10*2
    expect(next.players[1]?.money).toBe(1490); // 1500 - 10
    expect(next.players[2]?.money).toBe(1490);
  });

  it('moneyFromPlayers (支払い)', () => {
    let state = startedGame(3);
    state = withCurrentPlayer(state, { position: 7 });
    state = withTopCard(state, {
      id: 'test4',
      type: 'chance',
      text: 'test',
      action: { type: 'moneyFromPlayers', amount: -50 },
    });
    state = gameReducer(state, { type: 'DRAW_CARD' });
    const next = gameReducer(state, { type: 'DISMISS_CARD' });
    expect(next.players[0]?.money).toBe(1400); // 1500 - 50*2
    expect(next.players[1]?.money).toBe(1550); // 1500 + 50
  });

  /**
   * 指定したプレイヤーを破産済み（所持金 0）にする。
   *
   * @param state - 対象の状態
   * @param bankruptIndexes - 破産させるプレイヤーの添字
   * @returns 破産者を反映した状態
   */
  function withBankruptPlayers(
    state: GameState,
    bankruptIndexes: readonly number[],
  ): GameState {
    return {
      ...state,
      players: state.players.map((p, i) =>
        bankruptIndexes.includes(i) ? { ...p, isBankrupt: true, money: 0 } : p,
      ),
    };
  }

  /**
   * 現在のプレイヤーに指定 ID のカードを引かせて適用した後の状態を返す。
   *
   * @param state - 対象の状態
   * @param cardId - `CHANCE_CARDS` または `COMMUNITY_CHEST_CARDS` のカード ID
   * @returns `DISMISS_CARD` 適用後の状態
   */
  function applyCard(state: GameState, cardId: string): GameState {
    const card = [...CHANCE_CARDS, ...COMMUNITY_CHEST_CARDS].find(
      (c) => c.id === cardId,
    );
    if (!card) throw new Error(`カードが見つからない: ${cardId}`);
    // DRAW_CARD は止まっているマスの種類で山札を選ぶ（7: チャンス、2: おたすけ）
    let next = withCurrentPlayer(state, {
      position: card.type === 'chance' ? 7 : 2,
    });
    next = withTopCard(next, card);
    next = gameReducer(next, { type: 'DRAW_CARD' });
    return gameReducer(next, { type: 'DISMISS_CARD' });
  }

  it('cc9（みんなから$10ずつ）は破産者から受け取らず、破産者の所持金は 0 のまま', () => {
    const state = withBankruptPlayers(startedGame(4), [2, 3]);
    const next = applyCard(state, 'cc9');
    expect(next.players.map((p) => p.money)).toEqual([1510, 1490, 0, 0]);
  });

  describe('cc9 で手番以外の所持金がマイナスになったとき（4 人）', () => {
    /** player-1 が $5、player-2 が $0 の状態で、player-0 が cc9 を引いた後の状態を返す */
    function afterCc9(properties: string[] = []): GameState {
      let state = startedGame(4);
      for (const id of properties) {
        state = withPropertyOwner(state, id, 'player-1');
      }
      state = {
        ...state,
        players: state.players.map((p) => {
          if (p.id === 'player-1') return { ...p, money: 5, properties };
          if (p.id === 'player-2') return { ...p, money: 0 };
          return p;
        }),
      };
      return applyCard(state, 'cc9');
    }

    it('引いた人は全額を受け取り、足りない人はマイナスのまま手番が続く', () => {
      const next = afterCc9();
      expect(next.players.map((p) => p.money)).toEqual([1530, -5, -10, 1490]);
      expect(next.players.some((p) => p.isBankrupt)).toBe(false);
      expect(next.currentPlayerIndex).toBe(0);
      expect(next.turnPhase).toBe('endTurn');
    });

    it('物件がなければ、手番が回ったときに破産する', () => {
      const next = gameReducer(afterCc9(), { type: 'END_TURN' });
      expect(next.players.map((p) => p.isBankrupt)).toEqual([
        false,
        true,
        true,
        false,
      ]);
      expect(next.currentPlayerIndex).toBe(3);
      expect(next.turnPhase).toBe('roll');
    });

    it('物件があれば、手番が回ったときに強制売却になる', () => {
      const next = gameReducer(afterCc9(['mediterranean']), {
        type: 'END_TURN',
      });
      expect(next.currentPlayerIndex).toBe(1);
      expect(next.turnPhase).toBe('forceSell');
      expect(next.players[1]?.isBankrupt).toBe(false);
    });

    it('手番が回る前にプラスへ戻れば、売却も破産もしない', () => {
      const recovered = applyCard(afterCc9(['mediterranean']), 'ch15');
      expect(recovered.players.map((p) => p.money)).toEqual([
        1380, 45, 40, 1540,
      ]);
      const next = gameReducer(recovered, { type: 'END_TURN' });
      expect(next.currentPlayerIndex).toBe(1);
      expect(next.turnPhase).toBe('roll');
      expect(next.players.some((p) => p.isBankrupt)).toBe(false);
    });
  });

  it('ch15（みんなに$50ずつ）は破産者に配らず、配る総額は破産していない他のプレイヤーの人数分になる', () => {
    const state = withBankruptPlayers(startedGame(4), [2, 3]);
    const next = applyCard(state, 'ch15');
    expect(next.players.map((p) => p.money)).toEqual([1450, 1550, 0, 0]);
  });

  it('jail カードで刑務所に送られる', () => {
    let state = startedGame();
    state = withCurrentPlayer(state, { position: 7 });
    state = withTopCard(state, {
      id: 'test5',
      type: 'chance',
      text: 'test',
      action: { type: 'jail' },
    });
    state = gameReducer(state, { type: 'DRAW_CARD' });
    const next = gameReducer(state, { type: 'DISMISS_CARD' });
    expect(next.players[0]?.position).toBe(10);
    expect(next.players[0]?.inJail).toBe(true);
  });

  it('jailFree カードで刑務所カードがもらえる', () => {
    let state = startedGame();
    state = withCurrentPlayer(state, { position: 7, getOutOfJailCards: 0 });
    state = withTopCard(state, {
      id: 'test6',
      type: 'chance',
      text: 'test',
      action: { type: 'jailFree' },
    });
    state = gameReducer(state, { type: 'DRAW_CARD' });
    const next = gameReducer(state, { type: 'DISMISS_CARD' });
    expect(next.players[0]?.getOutOfJailCards).toBe(1);
  });

  it('move カードで指定位置に移動 (GO 通過なし)', () => {
    let state = startedGame();
    // position 7 = chance マス
    state = withCurrentPlayer(state, { position: 7 });
    state = withTopCard(state, {
      id: 'test7',
      type: 'chance',
      text: 'test',
      action: { type: 'move', position: 11 },
    });
    state = gameReducer(state, { type: 'DRAW_CARD' });
    const next = gameReducer(state, { type: 'DISMISS_CARD' });
    expect(next.players[0]?.position).toBe(11);
    expect(next.players[0]?.money).toBe(1500); // GO 通過していない
  });

  it('move カードで指定位置に移動 (GO 通過あり)', () => {
    let state = startedGame(2);
    // position 36 = chance マス。36 → 5 で GO 通過
    state = withCurrentPlayer(state, { position: 36 });
    state = withTopCard(state, {
      id: 'test8',
      type: 'chance',
      text: 'test',
      action: { type: 'move', position: 5 },
    });
    state = gameReducer(state, { type: 'DRAW_CARD' });
    const next = gameReducer(state, { type: 'DISMISS_CARD' });
    expect(next.players[0]?.position).toBe(5);
    expect(next.players[0]?.money).toBe(1650); // 1500 + 150
    expect(next.players[1]?.money).toBe(1550); // 1500 + 50
  });

  it('moveRelative で相対移動', () => {
    let state = startedGame();
    // position 7 = chance マス。-3 で position=4 (income-tax)
    state = withCurrentPlayer(state, { position: 7 });
    state = withTopCard(state, {
      id: 'test9',
      type: 'chance',
      text: 'test',
      action: { type: 'moveRelative', spaces: -3 },
    });
    state = gameReducer(state, { type: 'DRAW_CARD' });
    const next = gameReducer(state, { type: 'DISMISS_CARD' });
    expect(next.players[0]?.position).toBe(4);
  });

  it('repair で家・ホテル分の支払い', () => {
    let state = startedGame();
    state = withCurrentPlayer(state, {
      position: 7,
      properties: ['mediterranean', 'baltic'],
    });
    state = {
      ...state,
      propertyStates: {
        ...state.propertyStates,
        mediterranean: {
          ...valueOf(state.propertyStates, 'mediterranean'),
          ownerId: 'player-0',
          houses: 2,
        },
        baltic: {
          ...valueOf(state.propertyStates, 'baltic'),
          ownerId: 'player-0',
          houses: 5, // ホテル
        },
      },
    };
    state = withTopCard(state, {
      id: 'test10',
      type: 'chance',
      text: 'test',
      action: { type: 'repair', perHouse: 25, perHotel: 100 },
    });
    state = gameReducer(state, { type: 'DRAW_CARD' });
    const next = gameReducer(state, { type: 'DISMISS_CARD' });
    // 2軒 * 25 + ホテル * 100 = 150
    expect(next.players[0]?.money).toBe(1350);
  });

  it('moveNearest で最寄りの鉄道へ', () => {
    let state = startedGame();
    state = withCurrentPlayer(state, { position: 7 });
    state = withTopCard(state, {
      id: 'test11',
      type: 'chance',
      text: 'test',
      action: { type: 'moveNearest', spaceType: 'railroad' },
    });
    state = gameReducer(state, { type: 'DRAW_CARD' });
    const next = gameReducer(state, { type: 'DISMISS_CARD' });
    // position 7 から最寄り鉄道 = 15 (pennsylvania-rr / みなみ鉄道)
    expect(next.players[0]?.position).toBe(15);
    expect(getSpaceAt(next.board, itemAt(next.players, 0).position).type).toBe(
      'railroad',
    );
  });

  it('communityChest からも引ける', () => {
    let state = startedGame();
    state = withCurrentPlayer(state, { position: 2 });
    state = withTopCard(state, {
      id: 'test12',
      type: 'communityChest',
      text: 'test',
      action: { type: 'money', amount: 200 },
    });
    state = gameReducer(state, { type: 'DRAW_CARD' });
    const next = gameReducer(state, { type: 'DISMISS_CARD' });
    expect(next.players[0]?.money).toBe(1700);
  });

  it('カードが空のときは新しいデッキを補充', () => {
    let state = startedGame();
    state = withCurrentPlayer(state, { position: 7 });
    state = { ...state, cards: { ...state.cards, chance: [] } };
    const next = gameReducer(state, { type: 'DRAW_CARD' });
    expect(next.currentCard).not.toBeNull();
  });
});

// ── ROLL_FOR_JAIL ──

describe('ROLL_FOR_JAIL', () => {
  it('ゾロ目で脱出（位置は moving フェーズで FINISH_MOVING に委譲）', () => {
    let state = startedGame();
    state = withCurrentPlayer(state, {
      inJail: true,
      jailTurns: 1,
      position: 10,
    });
    // startedGame 後にモック設定（shuffleCards にモックを消費させない）
    vi.spyOn(randomModule, 'getSecureRandomInt').mockReturnValue(1); // 常に1が出る → ゾロ目
    const next = gameReducer(state, { type: 'ROLL_FOR_JAIL' });
    expect(next.players[0]?.inJail).toBe(false);
    expect(next.players[0]?.jailTurns).toBe(0);
    // ROLL_FOR_JAIL ではまだ移動しない（アニメーション後に FINISH_MOVING で進む）
    expect(next.players[0]?.position).toBe(10);
    expect(next.turnPhase).toBe('moving');
    expect(next.dice.values).toEqual([1, 1]);
    vi.restoreAllMocks();
  });

  it('3回目の試行でゾロ目が出なければ$50払って強制出獄', () => {
    let state = startedGame();
    const moneyBefore = itemAt(state.players, 0).money;
    state = withCurrentPlayer(state, {
      inJail: true,
      jailTurns: 2, // +1 で 3 → 強制出獄
      position: 10,
    });
    vi.spyOn(randomModule, 'getSecureRandomInt')
      .mockReturnValueOnce(1)
      .mockReturnValueOnce(4); // 1, 4
    const next = gameReducer(state, { type: 'ROLL_FOR_JAIL' });
    expect(next.players[0]?.inJail).toBe(false);
    expect(next.players[0]?.jailTurns).toBe(0);
    expect(next.players[0]?.money).toBe(moneyBefore - 50);
    // 移動はアニメーション後の FINISH_MOVING で行うため、ここではまだ進まない
    expect(next.players[0]?.position).toBe(10);
    expect(next.turnPhase).toBe('moving');
    vi.restoreAllMocks();
  });

  it('1回目の失敗ならまた1回休む（jailTurns: 0 → 1）', () => {
    let state = startedGame();
    state = withCurrentPlayer(state, {
      inJail: true,
      jailTurns: 0,
      position: 10,
    });
    vi.spyOn(randomModule, 'getSecureRandomInt')
      .mockReturnValueOnce(1)
      .mockReturnValueOnce(4); // 1, 4
    const next = gameReducer(state, { type: 'ROLL_FOR_JAIL' });
    expect(next.players[0]?.inJail).toBe(true);
    expect(next.players[0]?.jailTurns).toBe(1);
    expect(next.turnPhase).toBe('endTurn');
    vi.restoreAllMocks();
  });

  it('2回目の失敗でもまだ刑務所に残る（jailTurns: 1 → 2）', () => {
    let state = startedGame();
    state = withCurrentPlayer(state, {
      inJail: true,
      jailTurns: 1,
      position: 10,
    });
    vi.spyOn(randomModule, 'getSecureRandomInt')
      .mockReturnValueOnce(1)
      .mockReturnValueOnce(4); // 1, 4
    const next = gameReducer(state, { type: 'ROLL_FOR_JAIL' });
    expect(next.players[0]?.inJail).toBe(true);
    expect(next.players[0]?.jailTurns).toBe(2);
    expect(next.turnPhase).toBe('endTurn');
    vi.restoreAllMocks();
  });
});

// ── ROLL_DICE 刑務所内 ──

describe('ROLL_DICE - 刑務所内', () => {
  it('刑務所内でロールしても doubles カウントは更新されない', () => {
    let state = startedGame();
    state = withCurrentPlayer(state, {
      inJail: true,
      jailTurns: 0,
      position: 10,
    });
    const next = gameReducer(state, { type: 'ROLL_DICE' });
    expect(next.dice.rolled).toBe(true);
    expect(next.turnPhase).toBe('moving');
  });
});

// ── トレード系 ──

describe('トレード (OPEN/PROPOSE/ACCEPT/REJECT/CLOSE)', () => {
  it('OPEN_TRADE_DIALOG で trade フェーズに入る', () => {
    const state = startedGame(3);
    const next = gameReducer(state, {
      type: 'OPEN_TRADE_DIALOG',
      targetPlayerId: 'player-1',
    });
    expect(next.turnPhase).toBe('trade');
    expect(next.trade?.fromPlayerId).toBe('player-0');
    expect(next.trade?.toPlayerId).toBe('player-1');
  });

  it('CLOSE_TRADE_DIALOG で trade が null に戻る', () => {
    let state = startedGame();
    state = gameReducer(state, {
      type: 'OPEN_TRADE_DIALOG',
      targetPlayerId: 'player-1',
    });
    const next = gameReducer(state, { type: 'CLOSE_TRADE_DIALOG' });
    expect(next.trade).toBeNull();
  });

  it('PROPOSE_TRADE で tradeConfirm フェーズに入る', () => {
    const state = startedGame();
    const offer = {
      fromPlayerId: 'player-0',
      toPlayerId: 'player-1',
      offerProperties: [],
      offerMoney: 100,
      offerJailCards: 0,
      requestProperties: [],
      requestMoney: 0,
      requestJailCards: 0,
    };
    const next = gameReducer(state, { type: 'PROPOSE_TRADE', offer });
    expect(next.turnPhase).toBe('tradeConfirm');
    expect(next.trade).toEqual(offer);
  });

  it('ACCEPT_TRADE でお金と物件が交換される', () => {
    let state = startedGame();
    state = withPropertyOwner(state, 'mediterranean', 'player-0');
    state = {
      ...state,
      players: state.players.map((p) =>
        p.id === 'player-0' ? { ...p, properties: ['mediterranean'] } : p,
      ),
    };
    const offer = {
      fromPlayerId: 'player-0',
      toPlayerId: 'player-1',
      offerProperties: ['mediterranean'],
      offerMoney: 0,
      offerJailCards: 0,
      requestProperties: [],
      requestMoney: 200,
      requestJailCards: 0,
    };
    state = gameReducer(state, { type: 'PROPOSE_TRADE', offer });
    const next = gameReducer(state, { type: 'ACCEPT_TRADE' });
    expect(next.players[0]?.money).toBe(1700);
    expect(itemAt(next.players, 0).properties).not.toContain('mediterranean');
    expect(next.players[1]?.money).toBe(1300);
    expect(next.players[1]?.properties).toContain('mediterranean');
    expect(next.propertyStates['mediterranean']?.ownerId).toBe('player-1');
    expect(next.trade).toBeNull();
  });

  it('REJECT_TRADE で trade が null に戻る', () => {
    let state = startedGame();
    state = gameReducer(state, {
      type: 'OPEN_TRADE_DIALOG',
      targetPlayerId: 'player-1',
    });
    const next = gameReducer(state, { type: 'REJECT_TRADE' });
    expect(next.trade).toBeNull();
  });

  it('PROPOSE_TRADE で負の金額のオファーは state を変えない', () => {
    const state = startedGame();
    const offer = {
      fromPlayerId: 'player-0',
      toPlayerId: 'player-1',
      offerProperties: [],
      offerMoney: -100,
      offerJailCards: 0,
      requestProperties: [],
      requestMoney: 0,
      requestJailCards: 0,
    };
    const next = gameReducer(state, { type: 'PROPOSE_TRADE', offer });
    expect(next).toBe(state);
  });

  it('PROPOSE_TRADE で所持金超過のオファーは state を変えない', () => {
    const state = startedGame();
    const offer = {
      fromPlayerId: 'player-0',
      toPlayerId: 'player-1',
      offerProperties: [],
      offerMoney: itemAt(state.players, 0).money + 1,
      offerJailCards: 0,
      requestProperties: [],
      requestMoney: 0,
      requestJailCards: 0,
    };
    const next = gameReducer(state, { type: 'PROPOSE_TRADE', offer });
    expect(next).toBe(state);
  });

  it('PROPOSE_TRADE で非整数のオファーは state を変えない', () => {
    const state = startedGame();
    const offer = {
      fromPlayerId: 'player-0',
      toPlayerId: 'player-1',
      offerProperties: [],
      offerMoney: 10.5,
      offerJailCards: 0,
      requestProperties: [],
      requestMoney: 0,
      requestJailCards: 0,
    };
    const next = gameReducer(state, { type: 'PROPOSE_TRADE', offer });
    expect(next).toBe(state);
  });

  it('PROPOSE_TRADE で他人の物件オファーは state を変えない', () => {
    const state = startedGame();
    const offer = {
      fromPlayerId: 'player-0',
      toPlayerId: 'player-1',
      offerProperties: ['mediterranean'],
      offerMoney: 0,
      offerJailCards: 0,
      requestProperties: [],
      requestMoney: 0,
      requestJailCards: 0,
    };
    const next = gameReducer(state, { type: 'PROPOSE_TRADE', offer });
    expect(next).toBe(state);
  });

  it('ACCEPT_TRADE で提案後に提示者の所持金が減ると state を変えない', () => {
    let state = startedGame();
    const offerMoney = 1000;
    const offer = {
      fromPlayerId: 'player-0',
      toPlayerId: 'player-1',
      offerProperties: [],
      offerMoney,
      offerJailCards: 0,
      requestProperties: [],
      requestMoney: 0,
      requestJailCards: 0,
    };
    state = gameReducer(state, { type: 'PROPOSE_TRADE', offer });
    // 提案後にプレイヤー0の所持金がオファー金額未満になるように改ざん
    state = {
      ...state,
      players: state.players.map((p) =>
        p.id === 'player-0' ? { ...p, money: offerMoney - 1 } : p,
      ),
    };
    const before = state;
    const next = gameReducer(state, { type: 'ACCEPT_TRADE' });
    expect(next).toBe(before);
    expect(next.players[0]?.money).toBe(offerMoney - 1);
  });
});

// ── ダイアログ開閉 ──

describe('ダイアログ開閉 (BUILD/SELL)', () => {
  it('OPEN_BUILD_DIALOG で build フェーズに入る', () => {
    const state = startedGame();
    const next = gameReducer(state, { type: 'OPEN_BUILD_DIALOG' });
    expect(next.turnPhase).toBe('build');
  });

  it('CLOSE_BUILD_DIALOG はダイス未使用なら roll に戻る', () => {
    const state = startedGame();
    const next = gameReducer(state, { type: 'CLOSE_BUILD_DIALOG' });
    expect(next.turnPhase).toBe('roll');
  });

  it('CLOSE_BUILD_DIALOG はダイス済みなら endTurn に戻る', () => {
    let state = startedGame();
    state = { ...state, dice: { ...state.dice, rolled: true } };
    const next = gameReducer(state, { type: 'CLOSE_BUILD_DIALOG' });
    expect(next.turnPhase).toBe('endTurn');
  });

  it('OPEN_SELL_DIALOG で sell フェーズに入る', () => {
    const state = startedGame();
    const next = gameReducer(state, { type: 'OPEN_SELL_DIALOG' });
    expect(next.turnPhase).toBe('sell');
  });

  it('CLOSE_SELL_DIALOG はダイス未使用なら roll に戻る', () => {
    const state = startedGame();
    const next = gameReducer(state, { type: 'CLOSE_SELL_DIALOG' });
    expect(next.turnPhase).toBe('roll');
  });
});

// ── SELL_PROPERTY ──

describe('SELL_PROPERTY', () => {
  it('物件のオークション売却を開始する', () => {
    let state = startedGame();
    state = withPropertyOwner(state, 'mediterranean', 'player-0');
    state = {
      ...state,
      players: state.players.map((p) =>
        p.id === 'player-0' ? { ...p, properties: ['mediterranean'] } : p,
      ),
    };
    const next = gameReducer(state, {
      type: 'SELL_PROPERTY',
      propertyId: 'mediterranean',
    });
    expect(next.turnPhase).toBe('auction');
    expect(next.auction?.sellerId).toBe('player-0');
    // 開始価格は物件のオーナーなしの購入価格（mediterranean.price=60）
    expect(next.auction?.currentBid).toBe(60);
  });

  it('家がある物件は売れない', () => {
    let state = startedGame();
    state = withPropertyOwner(state, 'mediterranean', 'player-0', {
      houses: 1,
    });
    state = {
      ...state,
      players: state.players.map((p) =>
        p.id === 'player-0' ? { ...p, properties: ['mediterranean'] } : p,
      ),
    };
    const next = gameReducer(state, {
      type: 'SELL_PROPERTY',
      propertyId: 'mediterranean',
    });
    expect(next).toEqual(state);
  });

  it('売却オークションで誰も入札せず終了 → 売却者に開始価格が入金され空白地になる', () => {
    let state = startedGame();
    state = withPropertyOwner(state, 'mediterranean', 'player-0');
    state = {
      ...state,
      players: state.players.map((p) =>
        p.id === 'player-0' ? { ...p, properties: ['mediterranean'] } : p,
      ),
    };
    state = gameReducer(state, {
      type: 'SELL_PROPERTY',
      propertyId: 'mediterranean',
    });
    // player-1 がパス → 全員パス → 終了
    const next = gameReducer(state, { type: 'PASS_AUCTION' });
    expect(next.auction).toBeNull();
    // さいころを振る前に出した競売なので、振る前に戻る
    expect(next.turnPhase).toBe('roll');
    // 物件は空白地化
    expect(next.propertyStates['mediterranean']?.ownerId).toBeNull();
    // 売却者 (player-0) は startingBid (=60) を受け取り、物件を失う
    expect(next.players[0]?.money).toBe(1560);
    expect(itemAt(next.players, 0).properties).not.toContain('mediterranean');
    // 他プレイヤーの所持金は変わらない
    expect(next.players[1]?.money).toBe(1500);
  });

  it('3人プレイの売却オークションで全員パス → 売却者に開始価格が入金される', () => {
    let state = startedGame(3);
    state = withPropertyOwner(state, 'mediterranean', 'player-0');
    state = {
      ...state,
      players: state.players.map((p) =>
        p.id === 'player-0' ? { ...p, properties: ['mediterranean'] } : p,
      ),
    };
    state = gameReducer(state, {
      type: 'SELL_PROPERTY',
      propertyId: 'mediterranean',
    });
    // player-1 がパス → 続行、player-2 へ
    state = gameReducer(state, { type: 'PASS_AUCTION' });
    expect(state.auction).not.toBeNull();
    expect(state.auction?.activePlayerIndex).toBe(2);
    // player-2 がパス → 全員パス → 終了
    const next = gameReducer(state, { type: 'PASS_AUCTION' });
    expect(next.auction).toBeNull();
    expect(next.propertyStates['mediterranean']?.ownerId).toBeNull();
    expect(next.players[0]?.money).toBe(1560);
    expect(itemAt(next.players, 0).properties).not.toContain('mediterranean');
  });
});

// ── DECLARE_BANKRUPTCY ──

describe('DECLARE_BANKRUPTCY', () => {
  it('債権者なしで破産すると物件が解放される', () => {
    let state = startedGame(3);
    state = withPropertyOwner(state, 'mediterranean', 'player-0');
    state = {
      ...state,
      players: state.players.map((p) =>
        p.id === 'player-0'
          ? { ...p, properties: ['mediterranean'], money: -100 }
          : p,
      ),
    };
    const next = gameReducer(state, {
      type: 'DECLARE_BANKRUPTCY',
      creditorId: null,
    });
    expect(next.players[0]?.isBankrupt).toBe(true);
    expect(next.players[0]?.money).toBe(0);
    expect(next.players[0]?.properties).toEqual([]);
    expect(next.propertyStates['mediterranean']?.ownerId).toBeNull();
  });

  it('債権者ありで破産すると債権者に物件と所持金が渡る', () => {
    let state = startedGame(3);
    state = withPropertyOwner(state, 'mediterranean', 'player-0');
    state = {
      ...state,
      players: state.players.map((p) =>
        p.id === 'player-0'
          ? { ...p, properties: ['mediterranean'], money: 50 }
          : p,
      ),
    };
    const next = gameReducer(state, {
      type: 'DECLARE_BANKRUPTCY',
      creditorId: 'player-1',
    });
    expect(next.players[0]?.isBankrupt).toBe(true);
    expect(next.players[1]?.money).toBe(1550); // 1500 + 50
    expect(next.propertyStates['mediterranean']?.ownerId).toBe('player-1');
  });

  it('最後の1人を残して破産すると勝者が決まる', () => {
    let state = startedGame(2);
    state = {
      ...state,
      players: state.players.map((p) =>
        p.id === 'player-0' ? { ...p, money: -100 } : p,
      ),
    };
    const next = gameReducer(state, {
      type: 'DECLARE_BANKRUPTCY',
      creditorId: 'player-1',
    });
    expect(next.phase).toBe('finished');
    expect(next.winnerId).toBe('player-1');
  });
});

// ── RESUME_GAME ──

describe('RESUME_GAME', () => {
  it('保存状態で復元する', () => {
    const initial = createInitialGameState();
    const saved = startedGame();
    const next = gameReducer(initial, {
      type: 'RESUME_GAME',
      savedState: saved,
    });
    expect(next).toEqual(saved);
  });

  it('移動中の保存状態は、出目の分だけ駒を進めて復元する', () => {
    const saved: GameState = {
      ...startedGame(),
      dice: { values: [1, 2], doubles: 0, rolled: true },
      turnPhase: 'moving',
    };
    const next = gameReducer(createInitialGameState(), {
      type: 'RESUME_GAME',
      savedState: saved,
    });
    expect(itemAt(next.players, 0).position).toBe(3);
    expect(next).toEqual(gameReducer(saved, { type: 'FINISH_MOVING' }));
  });
});

// ── checkNegativeMoney 経路 ──

describe('所持金マイナス時のフェーズ遷移', () => {
  // 注: END_TURN は currentPlayerIndex を進めてしまうので、
  // currentPlayer を保つ CLOSE_BUILD_DIALOG を使って checkNegativeMoney を起動する。
  it('物件があれば forceSell に遷移する', () => {
    let state = startedGame();
    state = withPropertyOwner(state, 'mediterranean', 'player-0');
    state = {
      ...state,
      players: state.players.map((p) =>
        p.id === 'player-0'
          ? { ...p, properties: ['mediterranean'], money: -100 }
          : p,
      ),
    };
    const next = gameReducer(state, { type: 'CLOSE_BUILD_DIALOG' });
    expect(next.turnPhase).toBe('forceSell');
  });

  it('物件なしで money マイナスなら自動破産', () => {
    let state = startedGame(2);
    state = {
      ...state,
      players: state.players.map((p) =>
        p.id === 'player-0' ? { ...p, money: -100, properties: [] } : p,
      ),
    };
    const next = gameReducer(state, { type: 'CLOSE_BUILD_DIALOG' });
    expect(next.players[0]?.isBankrupt).toBe(true);
    expect(next.phase).toBe('finished');
    expect(next.winnerId).toBe('player-1');
  });

  it('ゾロ目の手番で自動破産しても、破産したプレイヤーに手番が戻らない', () => {
    let state = startedGame(3);
    // 位置 6（oriental）は player-1 のホテル付き物件。player-0 は家賃を払えない
    state = withPropertyOwner(state, 'oriental', 'player-1', { houses: 5 });
    state = {
      ...state,
      players: state.players.map((p) => {
        if (p.id === 'player-0') return { ...p, money: 1, position: 0 };
        if (p.id === 'player-1') return { ...p, properties: ['oriental'] };
        return p;
      }),
    };
    // startedGame 後にモック設定（shuffleCards にモックを消費させない）
    vi.spyOn(randomModule, 'getSecureRandomInt')
      .mockReturnValueOnce(3)
      .mockReturnValueOnce(3) // 3・3 のゾロ目で位置 6 へ
      .mockReturnValueOnce(1)
      .mockReturnValueOnce(2); // 次の手番の出目 1・2

    state = gameReducer(state, { type: 'ROLL_DICE' });
    state = gameReducer(state, { type: 'FINISH_MOVING' });
    expect(state.players[0]?.isBankrupt).toBe(true);
    expect(state.phase).toBe('playing');
    // END_TURN を送らなくても、破産した時点で次のプレイヤーに手番が移る
    expect(state.currentPlayerIndex).toBe(1);

    // 次の手番でさいころを振って物件を買うと、そのプレイヤーの持ち物になる
    state = gameReducer(state, { type: 'ROLL_DICE' });
    state = gameReducer(state, { type: 'FINISH_MOVING' });
    state = gameReducer(state, { type: 'BUY_PROPERTY' });
    expect(state.players[1]?.properties).toContain('baltic');
    expect(state.players[0]?.properties).toEqual([]);
    expect(state.players[0]?.money).toBe(0);
    vi.restoreAllMocks();
  });

  it('自動破産すると、破産していない次のプレイヤーの手番がさいころを振る前から始まる', () => {
    let state = startedGame(4);
    state = {
      ...state,
      players: state.players.map((p) => {
        if (p.id === 'player-0') return { ...p, money: -100, properties: [] };
        if (p.id === 'player-1') return { ...p, isBankrupt: true, money: 0 };
        return p;
      }),
      dice: { values: [3, 3], doubles: 1, rolled: true },
      turnPhase: 'build',
    };
    const next = gameReducer(state, { type: 'CLOSE_BUILD_DIALOG' });
    expect(next.players[0]?.isBankrupt).toBe(true);
    expect(next.phase).toBe('playing');
    // player-1 は破産済みなので飛ばす
    expect(next.currentPlayerIndex).toBe(2);
    expect(next.turnPhase).toBe('roll');
    expect(next.dice).toEqual({ values: [1, 1], doubles: 0, rolled: false });
  });

  it('手番が移った先も所持金マイナスで物件がなければ、続けて破産してその次に移る', () => {
    let state = startedGame(4);
    state = {
      ...state,
      players: state.players.map((p) => {
        if (p.id === 'player-0') return { ...p, money: -100, properties: [] };
        if (p.id === 'player-1') return { ...p, money: -10, properties: [] };
        return p;
      }),
    };
    const next = gameReducer(state, { type: 'CLOSE_BUILD_DIALOG' });
    expect(next.players[1]?.isBankrupt).toBe(true);
    expect(next.phase).toBe('playing');
    expect(next.currentPlayerIndex).toBe(2);
    expect(next.turnPhase).toBe('roll');
    // 破産した 2 人分の手番を数える
    expect(next.turnCount).toBe(2);
  });

  it('手番が移った先が所持金マイナスで物件を持っていれば、強制売却から始まる', () => {
    let state = startedGame(3);
    state = withPropertyOwner(state, 'mediterranean', 'player-1');
    state = {
      ...state,
      players: state.players.map((p) => {
        if (p.id === 'player-0') return { ...p, money: -100, properties: [] };
        if (p.id === 'player-1') {
          return { ...p, money: -10, properties: ['mediterranean'] };
        }
        return p;
      }),
    };
    const next = gameReducer(state, { type: 'CLOSE_BUILD_DIALOG' });
    expect(next.currentPlayerIndex).toBe(1);
    expect(next.turnPhase).toBe('forceSell');
  });

  it('自動破産した手番も数え、出目を戻す前に資産イベントを適用する', () => {
    let state = startedGame(3);
    state = {
      ...state,
      features: { ...state.features, altAssets: true },
      turnCount: 9,
      players: state.players.map((p) => {
        if (p.id === 'player-0') return { ...p, money: -100, properties: [] };
        if (p.id === 'player-1') {
          return {
            ...p,
            money: 500,
            esgHoldings: [{ amount: 1000, investedTurn: 0 }],
            vcInvestments: [{ amount: 100, investedTurn: 0 }],
          };
        }
        return p;
      }),
      dice: { values: [3, 4], doubles: 0, rolled: true },
      turnPhase: 'build',
    };
    const next = gameReducer(state, { type: 'CLOSE_BUILD_DIALOG' });
    expect(next.turnCount).toBe(10);
    // 500 + ESG 配当 50 + VC の払戻 150（出目の合計 7）
    expect(next.players[1]?.money).toBe(700);
    expect(next.message).toContain('プレイヤー1ははさんしたよ…');
    expect(next.message).toContain('配当金$50');
    expect(next.message).toContain('$150を受け取りました');
  });

  it('移った先が強制売却に入っても、同じアクションの破産と資産イベントの通知を残す', () => {
    const state = withPropertyOwner(
      startedGame(3),
      'mediterranean',
      'player-1',
    );
    const next = gameReducer(
      {
        ...state,
        features: { ...state.features, altAssets: true },
        turnCount: 9,
        message: '直前のアクションの案内',
        players: state.players.map((p) => {
          if (p.id === 'player-0') return { ...p, money: -100, properties: [] };
          if (p.id === 'player-1') {
            return { ...p, money: -100, properties: ['mediterranean'] };
          }
          return {
            ...p,
            esgHoldings: [{ amount: 1000, investedTurn: 0 }],
          };
        }),
        turnPhase: 'build',
      },
      { type: 'CLOSE_BUILD_DIALOG' },
    );
    expect(next.turnPhase).toBe('forceSell');
    expect(next.message).toContain('プレイヤー1ははさんしたよ…');
    expect(next.message).toContain('配当金$50');
    expect(next.message).toContain('プレイヤー2のおかねがマイナスだよ！');
    expect(next.message).not.toContain('直前のアクションの案内');
  });

  /**
   * 3 人のゲームで player-0 を自動破産させ、手番が移った player-1 がさいころを振る前の状態を返す。
   *
   * @param overrides - 破産の前に player-1 へ上書きする値
   * @returns player-0 の自動破産を反映した状態
   */
  function bankruptedBeforeRoll(overrides: Partial<Player>): GameState {
    const state = withPropertyOwner(
      startedGame(3),
      'mediterranean',
      'player-1',
    );
    return gameReducer(
      {
        ...state,
        features: { ...state.features, altAssets: true },
        players: state.players.map((p) => {
          if (p.id === 'player-0') return { ...p, money: -100, properties: [] };
          if (p.id === 'player-1') return { ...p, ...overrides };
          return p;
        }),
        turnPhase: 'build',
      },
      { type: 'CLOSE_BUILD_DIALOG' },
    );
  }

  it.each<{ name: string; actions: GameAction[] }>([
    {
      name: '落札される',
      actions: [
        { type: 'SELL_PROPERTY', propertyId: 'mediterranean' },
        { type: 'PLACE_BID', amount: 60 },
        { type: 'PASS_AUCTION' },
      ],
    },
    {
      name: '入札が無い',
      actions: [
        { type: 'SELL_PROPERTY', propertyId: 'mediterranean' },
        { type: 'PASS_AUCTION' },
      ],
    },
  ])(
    'さいころを振る前の強制売却で競売が「$name」でも、振る前の状態に戻る',
    ({ actions }) => {
      const forced = bankruptedBeforeRoll({
        money: -10,
        properties: ['mediterranean'],
      });
      expect(forced.turnPhase).toBe('forceSell');

      const next = actions.reduce(gameReducer, forced);
      expect(next.currentPlayerIndex).toBe(1);
      expect(next.turnPhase).toBe('roll');
    },
  );

  it('さいころを振る前の強制売却を家の売却で解消すると、振る前の状態に戻る', () => {
    const forced = bankruptedBeforeRoll({
      money: -10,
      properties: ['mediterranean'],
    });
    const next = gameReducer(
      {
        ...forced,
        propertyStates: {
          ...forced.propertyStates,
          mediterranean: {
            ownerId: 'player-1',
            houses: 1,
            isMortgaged: false,
          },
        },
      },
      { type: 'SELL_HOUSE', propertyId: 'mediterranean' },
    );
    expect(next.players[1]?.money).toBeGreaterThanOrEqual(0);
    expect(next.turnPhase).toBe('roll');
  });

  it('さいころを振る前にアセットの自動清算で解消すると、振る前の状態のままになる', () => {
    const next = bankruptedBeforeRoll({
      money: -10,
      cryptoHolding: { units: 1, initialPrice: 1000, currentPrice: 1000 },
    });
    expect(next.currentPlayerIndex).toBe(1);
    expect(next.players[1]?.money).toBeGreaterThanOrEqual(0);
    expect(next.turnPhase).toBe('roll');
  });

  it('さいころを振らずに終わる手番では VC を精算せず、次に振った手番の終わりに精算する', () => {
    const state = startedGame(4);
    const chained = gameReducer(
      {
        ...state,
        features: { ...state.features, altAssets: true },
        turnCount: 9,
        players: state.players.map((p) => {
          if (p.id === 'player-0' || p.id === 'player-1') {
            return { ...p, money: -100, properties: [] };
          }
          if (p.id === 'player-2') {
            return {
              ...p,
              money: 500,
              vcInvestments: [{ amount: 100, investedTurn: 6 }],
            };
          }
          return p;
        }),
        dice: { values: [3, 4], doubles: 0, rolled: true },
        turnPhase: 'build',
      },
      { type: 'CLOSE_BUILD_DIALOG' },
    );
    expect(chained.turnCount).toBe(11);
    expect(chained.players[2]?.money).toBe(500);
    expect(chained.players[2]?.vcInvestments).toHaveLength(1);

    const next = gameReducer(
      {
        ...chained,
        dice: { values: [2, 3], doubles: 0, rolled: true },
        turnPhase: 'endTurn',
      },
      { type: 'END_TURN' },
    );
    expect(next.players[2]?.money).toBe(550);
    expect(next.players[2]?.vcInvestments).toBeUndefined();
  });

  /**
   * 修正前の版で、player-0 が破産したまま手番に残って保存された状態を返す。
   *
   * @param count - プレイヤーの人数
   * @param turnPhase - 保存した時点のフェーズ
   * @returns 手番のプレイヤーが破産している状態
   */
  function savedWithBankruptTurn(
    count: number,
    turnPhase: GameState['turnPhase'],
  ): GameState {
    const state = startedGame(count);
    return {
      ...state,
      players: state.players.map((p) =>
        p.id === 'player-0' ? { ...p, isBankrupt: true, money: 0 } : p,
      ),
      dice: { values: [3, 3], doubles: 1, rolled: turnPhase !== 'roll' },
      currentCard: itemAt(CHANCE_CARDS, 0),
      turnPhase,
    };
  }

  it.each(['roll', 'moving', 'action', 'endTurn'] as const)(
    '破産者が手番のまま %s で保存されたゲームは、再開すると次の手番に移る',
    (turnPhase) => {
      const next = gameReducer(createInitialGameState(), {
        type: 'RESUME_GAME',
        savedState: savedWithBankruptTurn(3, turnPhase),
      });
      expect(next.currentPlayerIndex).toBe(1);
      expect(next.turnPhase).toBe('roll');
      expect(next.dice).toEqual({ values: [1, 1], doubles: 0, rolled: false });
      expect(next.currentCard).toBeNull();
      expect(next.players[0]?.position).toBe(0);
      expect(next.message).toContain('プレイヤー1ははさんしたよ…');
    },
  );

  it('再開で移った先が強制売却に入っても、破産と資産イベントの通知を残す', () => {
    const state = withPropertyOwner(
      savedWithBankruptTurn(3, 'roll'),
      'mediterranean',
      'player-1',
    );
    const next = gameReducer(createInitialGameState(), {
      type: 'RESUME_GAME',
      savedState: {
        ...state,
        features: { ...state.features, altAssets: true },
        turnCount: 9,
        players: state.players.map((p) => {
          if (p.id === 'player-1') {
            return { ...p, money: -100, properties: ['mediterranean'] };
          }
          if (p.id === 'player-2') {
            return { ...p, esgHoldings: [{ amount: 1000, investedTurn: 0 }] };
          }
          return p;
        }),
      },
    });
    expect(next.turnPhase).toBe('forceSell');
    expect(next.message).toContain('プレイヤー1ははさんしたよ…');
    expect(next.message).toContain('配当金$50');
    expect(next.message).toContain('プレイヤー2のおかねがマイナスだよ！');
  });

  it('破産者が手番のまま保存され、残りが 1 人なら、再開するとその人の勝ちになる', () => {
    const next = gameReducer(createInitialGameState(), {
      type: 'RESUME_GAME',
      savedState: savedWithBankruptTurn(2, 'roll'),
    });
    expect(next.phase).toBe('finished');
    expect(next.winnerId).toBe('player-1');
  });
});

// ── ゲーム終了後 ──

describe('ゲーム終了後のアクション', () => {
  /**
   * 2 人のゲームで player-0 を自動破産させ、player-1 の勝ちで終えた状態を返す。
   * 手番は破産した player-0 のまま残り、player-0 は空き物件（mediterranean）の上にいる。
   *
   * @returns phase が finished の状態
   */
  function finishedGame(): GameState {
    const state = withCurrentPlayer(startedGame(2), {
      money: -100,
      properties: [],
      position: 1,
    });
    return gameReducer(state, { type: 'CLOSE_BUILD_DIALOG' });
  }

  it.each([
    { type: 'ROLL_DICE' },
    { type: 'FINISH_MOVING' },
    { type: 'BUY_PROPERTY' },
    { type: 'END_TURN' },
  ] as const)('$type を受け付けず、状態を変えない', (action) => {
    const finished = finishedGame();
    expect(finished.phase).toBe('finished');
    expect(gameReducer(finished, action)).toBe(finished);
  });

  it('START_GAME で新しいゲームを始められる', () => {
    const next = gameReducer(finishedGame(), {
      type: 'START_GAME',
      playerNames: ['A', 'B'],
      playerTokens: ['🚗', '🎩'],
    });
    expect(next.phase).toBe('playing');
    expect(next.winnerId).toBeNull();
    expect(next.players.every((p) => !p.isBankrupt)).toBe(true);
  });
});

// ── END_TURN で移った先の所持金がマイナス ──

describe('END_TURN で移った先の所持金がマイナスのときの通知', () => {
  const DIVIDEND = 'プレイヤー1にESG投資の配当金$50が支払われました。';
  const RECESSION = '📊景気が不況になったよ！';

  /**
   * player-0 の手番終了で ESG 配当と景気の変化（通常 → 不況）が起きる状態を返す。
   *
   * @param playerCount - プレイヤーの人数
   * @param nextPlayer - 手番が移る player-1 へ上書きする値
   * @returns `END_TURN` を送る直前の状態
   */
  function beforeEndTurnWithEvents(
    playerCount: number,
    nextPlayer: Partial<GameState['players'][0]>,
  ): GameState {
    const state = withPropertyOwner(
      startedGame(playerCount),
      'mediterranean',
      'player-1',
    );
    // startedGame 後にモック設定（山札のシャッフルに影響させない）
    vi.spyOn(randomModule, 'getSecureRandom').mockReturnValue(0.8);
    return {
      ...state,
      features: { altAssets: true, macroEconomy: true },
      economyStatus: 'normal',
      turnCount: 9,
      dice: { values: [1, 2], doubles: 0, rolled: true },
      turnPhase: 'endTurn',
      players: state.players.map((p) => {
        if (p.id === 'player-0') {
          return { ...p, esgHoldings: [{ amount: 1000, investedTurn: 0 }] };
        }
        if (p.id === 'player-1') return { ...p, ...nextPlayer };
        return p;
      }),
    };
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    {
      name: '自動破産',
      playerCount: 3,
      nextPlayer: { money: -10, properties: [] },
      guide: 'プレイヤー2ははさんしたよ…',
    },
    {
      name: '自動破産でゲーム終了',
      playerCount: 2,
      nextPlayer: { money: -10, properties: [] },
      guide: 'プレイヤー1のかちだよ！🎉',
    },
    {
      name: '強制売却',
      playerCount: 3,
      nextPlayer: { money: -10, properties: ['mediterranean'] },
      guide: 'プレイヤー2のおかねがマイナスだよ！物件を売ってお金をつくろう！',
    },
    {
      name: 'アセットの自動清算',
      playerCount: 3,
      nextPlayer: {
        money: -10,
        properties: [],
        cryptoHolding: { units: 1, initialPrice: 1000, currentPrice: 1000 },
      },
      guide: 'プレイヤー2のアセットを売って借金を返したよ！',
    },
  ])(
    '$name でも、資産イベントと景気の通知を案内の前に残す',
    ({ playerCount, nextPlayer, guide }) => {
      const state = beforeEndTurnWithEvents(playerCount, nextPlayer);

      const next = gameReducer(state, { type: 'END_TURN' });

      expect(next.message).toBe(`${DIVIDEND} ${RECESSION} ${guide}`);
    },
  );

  it('資産イベントも景気の変化も無ければ、負債処理の案内だけになる', () => {
    const state = startedGame(3);
    const next = gameReducer(
      {
        ...state,
        turnPhase: 'endTurn',
        players: state.players.map((p) =>
          p.id === 'player-1' ? { ...p, money: -10, properties: [] } : p,
        ),
      },
      { type: 'END_TURN' },
    );

    expect(next.message).toBe('プレイヤー2ははさんしたよ…');
  });

  it('移った先の所持金がちょうど 0 なら、さいころを勧める手番の告知を出す', () => {
    const state = beforeEndTurnWithEvents(3, { money: 0 });

    const next = gameReducer(state, { type: 'END_TURN' });

    expect(next.message).toBe(
      `${DIVIDEND} プレイヤー2のばんだよ！サイコロをふろう！ ${RECESSION}`,
    );
  });
});

// ── 不正な action ──

describe('不正な状態でのアクション', () => {
  it('PLACE_BID は auction が無ければ無視', () => {
    const state = startedGame();
    const next = gameReducer(state, { type: 'PLACE_BID', amount: 100 });
    expect(next).toEqual(state);
  });

  it('PASS_AUCTION は auction が無ければ無視', () => {
    const state = startedGame();
    const next = gameReducer(state, { type: 'PASS_AUCTION' });
    expect(next).toEqual(state);
  });

  it('DISMISS_CARD は currentCard が無ければ無視', () => {
    const state = startedGame();
    const next = gameReducer(state, { type: 'DISMISS_CARD' });
    expect(next).toEqual(state);
  });

  it('USE_JAIL_CARD は カードが無ければ無視', () => {
    let state = startedGame();
    state = withCurrentPlayer(state, { getOutOfJailCards: 0 });
    const next = gameReducer(state, { type: 'USE_JAIL_CARD' });
    expect(next).toEqual(state);
  });
});

// ── 数値の条件式の境界 ──

describe('数値の条件式の境界', () => {
  /** 指定したマスの値だけを差し替えた盤面を持つ状態を返す。 */
  function withSpace(
    state: GameState,
    id: string,
    patch: { price?: number; houseCost?: number },
  ): GameState {
    return {
      ...state,
      board: state.board.map((s) => (s.id === id ? { ...s, ...patch } : s)),
    };
  }

  /** player-0 が茶色グループを独占し、家を houses 軒建てた状態を返す。 */
  function brownMonopo(houses: number): GameState {
    let state = startedGame();
    state = withPropertyOwner(state, 'mediterranean', 'player-0', { houses });
    state = withPropertyOwner(state, 'baltic', 'player-0', { houses });
    return withCurrentPlayer(state, {
      properties: ['mediterranean', 'baltic'],
    });
  }

  it.each([
    {
      title: '価格が 0 の物件は BUY_PROPERTY で買わない',
      state: withSpace(
        withCurrentPlayer(startedGame(), { position: 1 }),
        'mediterranean',
        { price: 0 },
      ),
      action: { type: 'BUY_PROPERTY' },
    },
    {
      title: '金額が 0 の税金マスは PAY_TAX で何もしない',
      state: withSpace(
        withCurrentPlayer(startedGame(), { position: 4 }),
        'income-tax',
        { price: 0 },
      ),
      action: { type: 'PAY_TAX' },
    },
    {
      title: '建築費が 0 の物件には BUILD_HOUSE で建てない',
      state: withSpace(brownMonopo(0), 'mediterranean', { houseCost: 0 }),
      action: { type: 'BUILD_HOUSE', propertyId: 'mediterranean' },
    },
    {
      title: '建築費が 0 の物件の家は SELL_HOUSE で売らない',
      state: withSpace(brownMonopo(1), 'mediterranean', { houseCost: 0 }),
      action: { type: 'SELL_HOUSE', propertyId: 'mediterranean' },
    },
  ] satisfies { title: string; state: GameState; action: GameAction }[])(
    '$title',
    ({ state, action }) => {
      expect(gameReducer(state, action)).toEqual(state);
    },
  );

  it('FORCE_BUY で取り壊した家の建築費の半額を元の持ち主に返す', () => {
    let state = startedGame();
    state = withPropertyOwner(state, 'mediterranean', 'player-1', {
      houses: 2,
    });
    state = withCurrentPlayer(state, { position: 1, money: 1000 });

    const next = gameReducer(
      { ...state, turnPhase: 'forceBuy' },
      { type: 'FORCE_BUY' },
    );

    // 家 2 軒の乗数は 3.8 倍。cost = 228、持ち主は 60% の 136 と取り壊し分の 50 を受け取る
    expect(next.players[0]?.money).toBe(772);
    expect(next.players[1]?.money).toBe(1686);
  });

  it('家賃の配当は持ち株のあるプレイヤーの所持金だけに加える', () => {
    let state = startedGame(4);
    state = withPropertyOwner(state, 'baltic', 'player-1', { houses: 5 });
    state = {
      ...state,
      features: { stocks: true },
      players: state.players.map((p) =>
        p.id === 'player-2' ? { ...p, stocks: { brown: 1 } } : p,
      ),
      dice: { values: [1, 2], doubles: 0, rolled: true },
      turnPhase: 'moving',
    };

    const next = gameReducer(state, { type: 'FINISH_MOVING' });

    // 家賃 450 のうち 10% の 45 が配当になる
    expect(next.players.map((p) => p.money)).toEqual([1050, 1905, 1545, 1500]);
  });

  it('景気が有効なら GO 通過の社会配当に景気の乗数を掛ける', () => {
    let state = withCurrentPlayer(startedGame(), { position: 38 });
    state = {
      ...state,
      features: { macroEconomy: true },
      economyStatus: 'recession',
      dice: { values: [1, 2], doubles: 0, rolled: true },
      turnPhase: 'moving',
    };

    const next = gameReducer(state, { type: 'FINISH_MOVING' });

    // 不景気は 0.7 倍。自分は 150 → 105、ほかのプレイヤーは 50 → 35
    expect(next.players.map((p) => p.money)).toEqual([1605, 1535]);
  });
});
