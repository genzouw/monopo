import type {
  BoardSpace,
  GameState,
  Player,
  PropertyState,
  TradeOffer,
  TradeValidationResult,
} from './types';

// ⚡ Bolt: Cache board lookups to prevent O(N) array scans during frequent operations
type BoardCache = {
  byId: Map<string, BoardSpace>;
  byColor: Map<string, string[]>;
  byType: Map<string, string[]>;
};
const boardCacheMap = new WeakMap<BoardSpace[], BoardCache>();

/**
 * 分類ごとのマス ID 一覧へ ID を足す。分類の一覧が無ければ作る。
 */
function appendToGroup(
  groups: Map<string, string[]>,
  key: string,
  spaceId: string,
): void {
  const group = groups.get(key);
  if (group) {
    group.push(spaceId);
  } else {
    groups.set(key, [spaceId]);
  }
}

function getBoardCache(board: BoardSpace[]): BoardCache {
  let cache = boardCacheMap.get(board);
  if (!cache) {
    const byId = new Map<string, BoardSpace>();
    const byColor = new Map<string, string[]>();
    const byType = new Map<string, string[]>();

    for (const space of board) {
      byId.set(space.id, space);
      if (space.color) {
        appendToGroup(byColor, space.color, space.id);
      }
      appendToGroup(byType, space.type, space.id);
    }
    cache = { byId, byColor, byType };
    boardCacheMap.set(board, cache);
  }
  return cache;
}

/**
 * 手番のプレイヤーを返す。
 * `currentPlayerIndex` は reducer と `loadGame()` の検証で常に範囲内に保たれる。
 * 範囲外は状態が壊れていることを意味するため、黙って続行せず例外を投げる。
 *
 * @param state - ゲーム状態
 * @returns 手番のプレイヤー
 * @throws {Error} `currentPlayerIndex` がプレイヤー配列の範囲外のとき
 */
export function getCurrentPlayer(state: GameState): Player {
  const player = state.players[state.currentPlayerIndex];
  if (!player) {
    throw new Error(
      `手番のプレイヤーが見つかりません（currentPlayerIndex: ${state.currentPlayerIndex}）`,
    );
  }
  return player;
}

/**
 * 盤面上の位置にあるマスを返す。
 * プレイヤーの位置は移動時に盤面のマス数で剰余を取り、`loadGame()` でも検証されるため常に範囲内にある。
 * 範囲外は状態が壊れていることを意味するため、黙って続行せず例外を投げる。
 *
 * @param board - 盤面のマス一覧
 * @param position - マスの位置（0 始まり）
 * @returns 指定位置のマス
 * @throws {Error} `position` が盤面の範囲外のとき
 */
export function getSpaceAt(board: BoardSpace[], position: number): BoardSpace {
  const space = board[position];
  if (!space) {
    throw new Error(`盤面にマスがありません（position: ${position}）`);
  }
  return space;
}

/**
 * マスの家賃表から指定段階の家賃を返す。
 * 家賃表は `board.ts` の静的データで、段階は所有数・建物数から決まるため常に範囲内にある。
 *
 * @param space - 家賃表を持つマス
 * @param level - 家賃表の添字（鉄道は所有数 - 1、物件は建物数）
 * @returns 家賃
 * @throws {Error} 家賃表がない、または `level` が範囲外のとき
 */
function rentAt(space: BoardSpace, level: number): number {
  const rent = space.rent?.[level];
  if (rent === undefined) {
    throw new Error(`家賃表に段階 ${level} がありません（${space.id}）`);
  }
  return rent;
}

export function getSpaceById(
  propertyId: string,
  board: BoardSpace[],
): BoardSpace | undefined {
  return getBoardCache(board).byId.get(propertyId);
}

/**
 * ID からマスを返す。見つからないことが状態の不整合を意味する呼び出し元で使う。
 * 物件の所有状態や競売は盤面にあるマスの ID だけを指すため、見つからない場合は
 * 状態が壊れている。黙って続行せず、どの ID が無かったかを含む例外を投げる。
 *
 * @param propertyId - マスの ID
 * @param board - 盤面のマス一覧
 * @returns 指定 ID のマス
 * @throws {Error} 盤面に該当のマスが無いとき
 */
export function getSpaceByIdOrThrow(
  propertyId: string,
  board: BoardSpace[],
): BoardSpace {
  const space = getSpaceById(propertyId, board);
  if (!space) {
    throw new Error(`盤面にマスがありません（propertyId: ${propertyId}）`);
  }
  return space;
}

/**
 * ID からプレイヤーを返す。見つからないことが状態の不整合を意味する呼び出し元で使う。
 * 物件の所有者・競売の入札者・取引の当事者は `players` にいるプレイヤーだけを指すため、
 * 見つからない場合は状態が壊れている。黙って続行せず、どの ID が無かったかを含む例外を投げる。
 *
 * @param players - プレイヤー一覧
 * @param playerId - プレイヤーの ID
 * @returns 指定 ID のプレイヤー
 * @throws {Error} 該当のプレイヤーがいないとき
 */
export function getPlayerOrThrow(
  players: readonly Player[],
  playerId: string,
): Player {
  const player = players.find((p) => p.id === playerId);
  if (!player) {
    throw new Error(`プレイヤーが見つかりません（playerId: ${playerId}）`);
  }
  return player;
}

const EMPTY_COLOR_GROUP: readonly string[] = [];

// ⚡ Bolt: Returns a readonly reference to the cached array (no allocation).
// Callers must not mutate the result.
export function getColorGroup(
  propertyId: string,
  board: BoardSpace[],
): readonly string[] {
  const cache = getBoardCache(board);
  const space = cache.byId.get(propertyId);
  if (!space?.color) return EMPTY_COLOR_GROUP;
  return cache.byColor.get(space.color) ?? EMPTY_COLOR_GROUP;
}

/**
 * 指定されたプレイヤーがカラーグループ全体を所有しているかを判定します。
 * @param propertyId - チェック対象の物件ID
 * @param ownerId - 所有者のプレイヤーID
 * @param propertyStates - 物件の状態レコード
 * @param board - ボードスペースの配列
 * @returns カラーグループ全体を所有している場合は true
 */
export function ownsFullColorGroup(
  propertyId: string,
  ownerId: string,
  propertyStates: Record<string, PropertyState>,
  board: BoardSpace[],
): boolean {
  const group = getColorGroup(propertyId, board);
  if (group.length === 0) return false;
  for (const id of group) {
    if (propertyStates[id]?.ownerId !== ownerId) return false;
  }
  return true;
}

/**
 * 指定した種別の物件のうち、同じオーナーが所有している数を数える
 * @param type - 物件の種別（鉄道・公共事業）
 * @param ownerId - オーナーのプレイヤー ID
 * @param propertyStates - 物件状態のマップ
 * @param cache - ボードのキャッシュ
 * @returns オーナーが所有している物件の数
 */
function countOwnedByType(
  type: 'railroad' | 'utility',
  ownerId: string,
  propertyStates: Record<string, PropertyState>,
  cache: ReturnType<typeof getBoardCache>,
): number {
  const ids = cache.byType.get(type) ?? [];
  let owned = 0;
  for (const id of ids) {
    if (propertyStates[id]?.ownerId === ownerId) owned++;
  }
  return owned;
}

export function calculateRent(
  propertyId: string,
  propertyStates: Record<string, PropertyState>,
  board: BoardSpace[],
  diceValues: [number, number],
): number {
  const state = propertyStates[propertyId];
  if (!state?.ownerId) return 0;
  const cache = getBoardCache(board);
  const space = getSpaceByIdOrThrow(propertyId, board);
  if (space.type === 'railroad') {
    const owned = countOwnedByType(
      'railroad',
      state.ownerId,
      propertyStates,
      cache,
    );
    return rentAt(space, owned - 1);
  }
  if (space.type === 'utility') {
    const owned = countOwnedByType(
      'utility',
      state.ownerId,
      propertyStates,
      cache,
    );
    const diceTotal = diceValues[0] + diceValues[1];
    return diceTotal * (owned === 1 ? 4 : 10);
  }
  if (state.houses > 0) return rentAt(space, state.houses);
  const baseRent = rentAt(space, 0);
  if (ownsFullColorGroup(propertyId, state.ownerId, propertyStates, board))
    return baseRent * 2;
  return baseRent;
}

export function canBuildHouse(
  propertyId: string,
  playerId: string,
  propertyStates: Record<string, PropertyState>,
  board: BoardSpace[],
): boolean {
  const state = propertyStates[propertyId];
  if (!state || state.ownerId !== playerId) return false;
  if (state.houses >= 5) return false;

  const group = getColorGroup(propertyId, board);
  if (group.length === 0) return false;

  let minHouses = Infinity;
  for (const id of group) {
    const pState = propertyStates[id];
    // Must own full color group
    if (pState?.ownerId !== playerId) return false;
    const h = pState?.houses ?? 0;
    if (h < minHouses) minHouses = h;
  }

  return state.houses <= minHouses;
}

export function findNearestSpace(
  currentPosition: number,
  spaceType: 'railroad' | 'utility',
  board: BoardSpace[],
): number {
  const cache = getBoardCache(board);
  const targetIds = cache.byType.get(spaceType) || [];
  for (const id of targetIds) {
    const target = cache.byId.get(id);
    if (target && target.position > currentPosition) return target.position;
  }
  const firstId = targetIds[0];
  if (firstId === undefined) return currentPosition;
  const firstTarget = cache.byId.get(firstId);
  return firstTarget ? firstTarget.position : currentPosition;
}

export function calculateTotalAssets(
  player: Player,
  propertyStates: Record<string, PropertyState>,
  board: BoardSpace[],
): number {
  let total = player.money;
  for (const propId of player.properties) {
    const state = propertyStates[propId];
    const space = getSpaceByIdOrThrow(propId, board);
    total += space.mortgageValue ?? 0;
    if (state && state.houses > 0)
      total += Math.floor(((space.houseCost ?? 0) * state.houses) / 2);
  }
  return total;
}

/**
 * 取引オファーの妥当性を検証します。
 * プレイヤーの存在、資金、物件所有、家の有無などをチェックします。
 * オファーまたはリクエスト物件のカラーグループ内に家が建っている場合は取引不可となります。
 * @param state - 現在のゲーム状態
 * @param offer - 検証する取引オファー
 * @returns 検証結果（isValid と任意の reason を含むオブジェクト）
 */
export function validateTradeOffer(
  state: GameState,
  offer: TradeOffer,
): TradeValidationResult {
  const fromPlayer = state.players.find((p) => p.id === offer.fromPlayerId);
  const toPlayer = state.players.find((p) => p.id === offer.toPlayerId);
  if (!fromPlayer || !toPlayer) {
    return { isValid: false, reason: 'PLAYER_NOT_FOUND' };
  }
  if (fromPlayer.isBankrupt || toPlayer.isBankrupt) {
    return { isValid: false, reason: 'PLAYER_BANKRUPT' };
  }

  if (
    !Number.isInteger(offer.offerMoney) ||
    !Number.isInteger(offer.requestMoney) ||
    !Number.isInteger(offer.offerJailCards) ||
    !Number.isInteger(offer.requestJailCards)
  ) {
    return { isValid: false, reason: 'NOT_INTEGER' };
  }
  if (
    offer.offerMoney < 0 ||
    offer.requestMoney < 0 ||
    offer.offerJailCards < 0 ||
    offer.requestJailCards < 0
  ) {
    return { isValid: false, reason: 'NEGATIVE_VALUE' };
  }

  if (
    offer.offerMoney > fromPlayer.money ||
    offer.requestMoney > toPlayer.money
  ) {
    return { isValid: false, reason: 'INSUFFICIENT_FUNDS' };
  }
  if (
    offer.offerJailCards > fromPlayer.getOutOfJailCards ||
    offer.requestJailCards > toPlayer.getOutOfJailCards
  ) {
    return { isValid: false, reason: 'INSUFFICIENT_JAIL_CARDS' };
  }

  for (const id of offer.offerProperties) {
    if (!fromPlayer.properties.includes(id)) {
      return { isValid: false, reason: 'NOT_PROPERTY_OWNER' };
    }
  }
  for (const id of offer.requestProperties) {
    if (!toPlayer.properties.includes(id)) {
      return { isValid: false, reason: 'NOT_PROPERTY_OWNER' };
    }
  }

  let propertyHasHouses = false;
  for (const id of offer.offerProperties) {
    const group = getColorGroup(id, state.board);
    for (const gid of group) {
      if ((state.propertyStates[gid]?.houses ?? 0) > 0) {
        propertyHasHouses = true;
        break;
      }
    }
    if (propertyHasHouses) break;
  }
  if (!propertyHasHouses) {
    for (const id of offer.requestProperties) {
      const group = getColorGroup(id, state.board);
      for (const gid of group) {
        if ((state.propertyStates[gid]?.houses ?? 0) > 0) {
          propertyHasHouses = true;
          break;
        }
      }
      if (propertyHasHouses) break;
    }
  }
  if (propertyHasHouses) {
    return { isValid: false, reason: 'PROPERTY_HAS_HOUSES' };
  }

  return { isValid: true };
}

export function canSellHouse(
  propertyId: string,
  playerId: string,
  propertyStates: Record<string, PropertyState>,
  board: BoardSpace[],
): boolean {
  const state = propertyStates[propertyId];
  if (!state || state.ownerId !== playerId) return false;
  if (state.houses <= 0) return false;

  const group = getColorGroup(propertyId, board);
  let maxHouses = 0;
  for (const id of group) {
    const h = propertyStates[id]?.houses ?? 0;
    if (h > maxHouses) maxHouses = h;
  }

  return state.houses >= maxHouses;
}
