import { beforeEach, describe, it, expect } from 'vitest';
import { loadGame } from '../storage';
// 過去のバージョンで保存した localStorage の値。作成後は書き換えない。
// このテストが失敗したら、新しいフィールドを v.optional / v.fallback で受けるか、
// loadGame に旧形式からの変換を足す。互換性を捨てる場合は、その判断を PR に書いて該当ファイルを直す。
import saveV1 from './__fixtures__/save-v1.json?raw';
// 機能フラグをすべて ON にして進めた途中の局面。資産・ローン・保険・行動経済学の履歴などを共通に持ち、
// ゲーム上は同時に起きない「競売中」「取引の提案中」「カードを引いた直後」を 1 ファイルずつに分けている
import saveMidgameAuction from './__fixtures__/save-midgame-auction.json?raw';
import saveMidgameTrade from './__fixtures__/save-midgame-trade.json?raw';
import saveMidgameCard from './__fixtures__/save-midgame-card.json?raw';
// E2E のスクリーンショット比較（e2e/visual.spec.ts）が読む保存データ。復元できることをここでも確かめる
import saveBoard from '../../../e2e/fixtures/save-board.json?raw';

type SavedPropertyStates = {
  propertyStates: Record<string, { isMortgaged: boolean }>;
};

/**
 * 保存データの文字列から、loadGame が返すべき状態を作る。
 * 廃止した抵当（isMortgaged）は読み込み時に必ず false へ変わるため、その項目だけを置き換え、
 * ほかの項目は保存データのまま比べる。
 *
 * @param saved - localStorage に入れる保存データ
 * @returns toMatchObject に渡す期待値
 */
function expectedState(saved: string): object {
  const state = JSON.parse(saved) as SavedPropertyStates;
  for (const propertyState of Object.values(state.propertyStates)) {
    propertyState.isMortgaged = false;
  }
  return state;
}

describe('過去のバージョンの保存データ', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it.each([
    ['save-v1.json', saveV1],
    ['save-midgame-auction.json', saveMidgameAuction],
    ['save-midgame-trade.json', saveMidgameTrade],
    ['save-midgame-card.json', saveMidgameCard],
    ['save-board.json', saveBoard],
  ])('%s を復元できる', (_name, saved) => {
    localStorage.setItem('monopo-save', saved);
    // null でないことに加え、v.fallback で値が undefined に置き換わっていないことも確かめる
    expect(loadGame()).toMatchObject(expectedState(saved));
  });
});
