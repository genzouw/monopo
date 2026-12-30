import { describe, expect, it } from 'vitest';
import type { GameAction } from '../game/actions';
import actionsSource from '../game/actions.ts?raw';

/**
 * 画面のコードがまだ送っていないアクション（actions.ts に書かれた順）。
 * 画面から送るようにしたら、ここから外す。足すときは、対応する Issue の番号を添える。
 * ACTIVATE_POISON_PILL と DONATE の扱いは #1129 で決める
 */
const UNWIRED: GameAction['type'][] = ['ACTIVATE_POISON_PILL', 'DONATE'];

/** 画面側のコード。ゲームロジック層（src/game）とテストは含めない */
const uiSource = Object.values(
  import.meta.glob<string>(
    [
      '../**/*.{ts,tsx}',
      '!../game/**',
      '!../**/__tests__/**',
      '!../test-*.ts',
      '!../**/*.d.ts',
    ],
    { query: '?raw', import: 'default', eager: true },
  ),
).join('\n');

const actionTypes = Array.from(
  actionsSource.matchAll(/\btype: '([^']+)'/g),
  (m) => m[1],
);

describe('アクションと画面の結線', () => {
  it('アクションの種類を actions.ts から読み取れる', () => {
    // 1 件も読み取れないと、下の検査が何も調べずに通ってしまう
    expect(actionTypes).toContain('START_GAME');
  });

  it('画面から送られないアクションが、UNWIRED に挙げたものだけである', () => {
    const unwired = actionTypes.filter(
      (type) => !uiSource.includes(`type: '${type}'`),
    );
    expect(unwired).toEqual(UNWIRED);
  });
});
