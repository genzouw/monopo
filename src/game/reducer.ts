import type {
  ColorGroup,
  CryptoHolding,
  ESGHolding,
  EconomyStatus,
  GameState,
  Player,
  Card,
  PropertyState,
  AuctionState,
  TurnPhase,
  VCInvestment,
} from './types';
import { createInitialPlayer } from './types';
import type { GameAction } from './actions';
import { BOARD_SPACES, createPropertyStates } from './board';
import { CHANCE_CARDS, COMMUNITY_CHEST_CARDS, shuffleCards } from './cards';
import {
  getCurrentPlayer,
  getSpaceAt,
  getSpaceById,
  getSpaceByIdOrThrow,
  getPlayerOrThrow,
  calculateRent,
  canBuildHouse,
  canSellHouse,
  findNearestSpace,
  validateTradeOffer,
  calculateTotalAssets,
} from './rules';
import { getSecureRandom, getSecureRandomInt } from './random';
import {
  HOUSE_PRICE_BOOST,
  PRICE_DELTA_PER_SHARE,
  calculateForceBuyMultiplier,
  addPendingHouseBoost,
  calculateNextPrice,
  settleHouseBoosts,
  createInitialStockMarket,
  distributeDividends,
  getPricingEconomyStatus,
  isStocksEnabled,
  validateStockBuy,
  validateStockSell,
} from './economy';
import {
  CRYPTO_INITIAL_PRICE,
  CRYPTO_SEED_MAX,
  buyCrypto,
  sellCrypto,
  calculateNextCryptoPrice,
  resolveVCInvestment,
  isVCMatured,
  calculateESGDividend,
  isESGDividendTurn,
} from './systems/altAssets';
import { liquidateNonPropertyAssets } from './systems/loan';
import {
  advanceBiasTurn,
  createInitialBiasState,
  isBehavioralBiasActive,
  recordStockTrade,
  type BehavioralBiasState,
} from './systems/behavioralBias';
import {
  FIRE_PROBABILITY,
  calculateFirePayout,
  calculatePremium,
  isInsuranceEnabled,
  isPropertyInsured,
  shouldCollectPremium,
} from './insurance';
import {
  applyEconomyFactor,
  isMacroEconomyEnabled,
  shouldUpdateEconomy,
  transitionEconomy,
} from './systems/macroEconomy';
import {
  calculateCreditScoreOnBankruptcy,
  calculateCreditScoreOnPayment,
  isCreditScoreEnabled,
  isCreditScorePurchaseBlocked,
  CREDIT_SCORE_INITIAL,
} from './systems/credit';
import {
  calculateProgressiveTax,
  calculatePublicFundRedistribution,
  calculateTaxableIncome,
  isProgressiveTaxEnabled,
} from './systems/taxation';
import {
  calculateInterest,
  getLoanInterestRate,
  isLoanEnabled,
  validateTakeLoan,
  validateRepayLoan,
} from './systems/loan';

// ── 定数 ──

/** 刑務所内でのゾロ目挑戦の最大試行回数（これ以上失敗すると強制出獄） */
export const MAX_JAIL_TURNS = 3;

/** 刑務所から出るための罰金額（PAY_JAIL_FINE / 強制出獄時に支払う） */
export const JAIL_FINE = 50;

/** 社会配当: GOを通過した本人が受け取る金額 */
export const SOCIAL_DIVIDEND_SELF = 150;

/** 社会配当: GOを通過した際に他の破産していないプレイヤーが受け取る金額 */
export const SOCIAL_DIVIDEND_OTHERS = 50;

// ── ヘルパー関数 ──

type SocialDividendResult = {
  players: Player[];
  selfBonus: number;
  othersBonus: number;
  newPublicFund: number;
};

type SocialDividendExtResult = SocialDividendResult & {
  taxPaid: number;
  interestPaid: number;
  newPublicFund: number;
  redistributionAmount: number;
};

function distributeSocialDividend(
  state: GameState,
  newPos: number,
): SocialDividendExtResult {
  // P2-a 拡張: macroEconomy 有効時は GO 通過ボーナスにも景気乗数を適用する
  const economyStatus = isMacroEconomyEnabled(state)
    ? state.economyStatus
    : undefined;
  const selfBonusBase =
    economyStatus !== undefined
      ? applyEconomyFactor(SOCIAL_DIVIDEND_SELF, economyStatus)
      : SOCIAL_DIVIDEND_SELF;
  const othersBonus =
    economyStatus !== undefined
      ? applyEconomyFactor(SOCIAL_DIVIDEND_OTHERS, economyStatus)
      : SOCIAL_DIVIDEND_OTHERS;

  const currentPlayer = getCurrentPlayer(state);
  // DONATE アクションで蓄積された寄付額を GO 通過時に控除として適用し、クリアする
  const donationAmount = currentPlayer.pendingDonation ?? 0;

  // 累進課税: 現在プレイヤーのGOボーナスから課税（寄付控除後）
  let taxPaid = 0;
  let newPublicFund = state.publicFund ?? 0;
  let redistributionAmount = 0;

  // 破産していないプレイヤーを先に算出し、以降で再利用して配列の再アロケーションを避ける
  const activePlayers = state.players.filter((p) => !p.isBankrupt);

  if (isProgressiveTaxEnabled(state)) {
    const totalAssets = calculateTotalAssets(
      currentPlayer,
      state.propertyStates,
      state.board,
    );
    const taxableIncome = calculateTaxableIncome(selfBonusBase, donationAmount);
    taxPaid = calculateProgressiveTax(taxableIncome, totalAssets);
    newPublicFund += taxPaid;
    redistributionAmount = calculatePublicFundRedistribution(newPublicFund);
    const perCapitaForRedist =
      redistributionAmount > 0 && activePlayers.length > 0
        ? Math.floor(redistributionAmount / activePlayers.length)
        : 0;
    const distributedTotal = perCapitaForRedist * activePlayers.length;
    if (distributedTotal > 0) newPublicFund -= distributedTotal;
    redistributionAmount = distributedTotal;
  }

  // ローン利息: GO通過時に自動引落
  let interestPaid = 0;
  if (isLoanEnabled(state) && (currentPlayer.loanBalance ?? 0) > 0) {
    const rate = getLoanInterestRate(
      state,
      currentPlayer,
      currentPlayer.loanType ?? 'variable',
    );
    interestPaid = calculateInterest(currentPlayer.loanBalance ?? 0, rate);
  }

  // プレイヤー資産の更新
  const perCapitaRedistribution =
    redistributionAmount > 0 && activePlayers.length > 0
      ? Math.floor(redistributionAmount / activePlayers.length)
      : 0;

  const selfBonus = selfBonusBase;

  const players = state.players.map((p, index) => {
    if (p.isBankrupt) return p;
    if (index === state.currentPlayerIndex) {
      // 信用スコア: GOボーナス受取でスコアアップ
      const newCreditScore =
        isCreditScoreEnabled(state) && p.creditScore !== undefined
          ? calculateCreditScoreOnPayment(p.creditScore)
          : p.creditScore;
      return {
        ...p,
        position: newPos,
        money:
          p.money +
          selfBonus -
          taxPaid -
          interestPaid +
          perCapitaRedistribution,
        creditScore: newCreditScore,
        pendingDonation: 0,
      };
    }
    return { ...p, money: p.money + othersBonus + perCapitaRedistribution };
  });

  return {
    players,
    selfBonus,
    othersBonus,
    taxPaid,
    interestPaid,
    newPublicFund,
    redistributionAmount,
  };
}

export function rollDice(): [number, number] {
  return [getSecureRandomInt(1, 6), getSecureRandomInt(1, 6)];
}

/**
 * プレイヤー配列から指定位置のプレイヤーを返す。
 * 手番・競売の手番はプレイヤー数で剰余を取って進めるため、常に範囲内にある。
 * 範囲外は状態が壊れていることを意味するため、黙って続行せず例外を投げる。
 *
 * @param players - プレイヤー一覧
 * @param index - プレイヤーの位置（0 始まり）
 * @returns 指定位置のプレイヤー
 * @throws {Error} `index` がプレイヤー配列の範囲外のとき
 */
function getPlayerAt(players: Player[], index: number): Player {
  const player = players[index];
  if (!player) {
    throw new Error(`プレイヤーが見つかりません（index: ${index}）`);
  }
  return player;
}

/**
 * 物件の状態を返す。
 * 物件の状態はゲーム開始時に `createPropertyStates` で全物件分を作るため、物件 ID に対して常に存在する。
 * 存在しない場合は状態が壊れていることを意味するため、黙って続行せず例外を投げる。
 *
 * @param propertyStates - 物件 ID から物件の状態への対応
 * @param propertyId - 物件 ID
 * @returns 物件の状態
 * @throws {Error} `propertyId` の状態が存在しないとき
 */
function getPropertyState(
  propertyStates: Record<string, PropertyState>,
  propertyId: string,
): PropertyState {
  const propState = propertyStates[propertyId];
  if (!propState) {
    throw new Error(`物件の状態が見つかりません（${propertyId}）`);
  }
  return propState;
}

/** 持ち主を移す物件と、移した後の家の数・抵当の状態（省略すると元の値を引き継ぐ） */
type PropertyTransfer = {
  propertyId: string;
  ownerId: string | null;
  houses?: number;
  isMortgaged?: boolean;
};

/** 物件の持ち主を移すときに更新する状態 */
type PropertyOwnershipState = Pick<
  GameState,
  'propertyStates' | 'insuranceState'
>;

/**
 * 物件の持ち主を移す。
 * 保険とポイズンピルは、加入・発動した持ち主のものなので、持ち主が変わったら外す。
 * 持ち主を別のプレイヤーや銀行へ移す処理はこの関数を通し、保険とポイズンピルの外し忘れを防ぐ。
 * 火災で物件を失う処理（`applyInsuranceOnEndTurn`）は、物件の状態を作り直して保険も外すため、この関数を通さない。
 * `PropertyState` に持ち主に紐づく項目を足すときは、火災の処理も合わせて直す。
 *
 * @param state - 物件の状態と保険の加入状態
 * @param transfers - 持ち主を移す物件
 * @returns 持ち主を移した後の物件の状態と保険の加入状態。保険を外す物件が無ければ保険の加入状態は元の参照のまま返す
 * @throws {Error} `transfers` に状態が存在しない物件が含まれるとき
 */
function transferProperties(
  state: PropertyOwnershipState,
  transfers: readonly PropertyTransfer[],
): PropertyOwnershipState {
  const propertyStates = { ...state.propertyStates };
  let insuranceState = state.insuranceState;
  for (const { propertyId, ownerId, houses, isMortgaged } of transfers) {
    const next: PropertyState = {
      ...getPropertyState(propertyStates, propertyId),
      ownerId,
      ...(houses !== undefined && { houses }),
      ...(isMortgaged !== undefined && { isMortgaged }),
    };
    delete next.poisonPillActive;
    propertyStates[propertyId] = next;

    if (insuranceState && isPropertyInsured(insuranceState, propertyId)) {
      insuranceState = { ...insuranceState };
      delete insuranceState[propertyId];
    }
  }
  return {
    propertyStates,
    ...(insuranceState !== undefined && { insuranceState }),
  };
}

/**
 * 指定したマスが、銀行から購入できる空き物件かどうかを判定する。
 * 税金マスも税額を `price` に持つため、`price` の有無では判定できない。
 * 物件の状態は `createPropertyStates` が `property` / `railroad` / `utility` の分だけ作るため、
 * 状態が存在し、かつ持ち主がいないマスだけを購入できるマスとみなす。
 *
 * @param propertyStates - 物件 ID から物件の状態への対応
 * @param spaceId - 判定するマスの ID
 * @returns 購入できる空き物件なら `true`
 */
function isPurchasableSpace(
  propertyStates: Record<string, PropertyState>,
  spaceId: string,
): boolean {
  const propState = propertyStates[spaceId];
  return propState !== undefined && propState.ownerId === null;
}

/**
 * 強制売却・競売・ダイアログなどの中断が終わったときに戻るフェーズを返す。
 * さいころを振る前に中断した手番は、振る前に戻す。
 *
 * @param dice - 中断が終わった時点のさいころの状態
 * @returns 振った後なら `endTurn`、振る前なら `roll`
 */
function phaseAfterInterruption(dice: GameState['dice']): TurnPhase {
  return dice.rolled ? 'endTurn' : 'roll';
}

function nextActivePlayer(players: Player[], currentIndex: number): number {
  const total = players.length;
  let next = (currentIndex + 1) % total;
  let count = 0;
  while (getPlayerAt(players, next).isBankrupt && count < total) {
    next = (next + 1) % total;
    count++;
  }
  return next;
}

// ⚡ Bolt: Replace array .filter() allocation with a single-pass O(N) loop and early return
// to reduce memory allocation and improve performance during frequent winner checks.
function checkWinner(players: Player[]): string | null {
  let activeId: string | null = null;
  let activeCount = 0;
  for (const p of players) {
    if (!p.isBankrupt) {
      activeId = p.id;
      activeCount++;
      if (activeCount > 1) return null; // Early return if more than 1 active
    }
  }
  return activeCount === 1 ? activeId : null;
}

/**
 * 景気が切り替わったときに手番の告知へ添えるメッセージを返す。
 *
 * @param state - 株式機能の有無を判定する状態
 * @param prevStatus - 切り替え前の景気
 * @param newStatus - 切り替え後の景気
 * @returns 景気が変わらなければ空文字
 */
function economyChangeMessage(
  state: GameState,
  prevStatus: EconomyStatus,
  newStatus: EconomyStatus,
): string {
  if (newStatus === prevStatus) return '';
  // 金融危機に突入した場合: 株式機能 ON のときだけ株価暴落をアナウンスする。
  // 暴落自体は景気乗数（crisis=0.4 倍）として実効株価に反映され、
  // 景気回復とともに自動的に元の水準へ戻る。
  // 株式機能 OFF のときは存在しない株価暴落をアナウンスしないよう、汎用文言にする。
  if (newStatus === 'crisis') {
    return isStocksEnabled(state)
      ? ' ⚠️金融危機！株価が暴落したよ！'
      : ' ⚠️金融危機！景気が急変したよ！';
  }
  const statusNames: Record<EconomyStatus, string> = {
    boom: '好況',
    normal: '通常',
    recession: '不況',
    crisis: '金融危機',
  };
  return ` 📊景気が${statusNames[newStatus]}になったよ！`;
}

/**
 * P2-a 拡張: 景気サイクルを更新する。
 * 株価は景気の影響を受けない基準価格として保持し、実効価格は売買・表示時に
 * getEffectiveStockPrice で景気乗数を掛けて算出する。よって景気遷移で
 * stockMarket 自体を書き換えることはない（不況→回復で実効株価が自動回復する）。
 *
 * @param state - 手番終了前の状態
 * @param nextTurnCount - 進めた後の手番数
 * @returns 更新後の景気と、手番の告知へ添えるメッセージ
 */
function advanceEconomy(
  state: GameState,
  nextTurnCount: number,
): { economyStatus: GameState['economyStatus']; economyMessage: string } {
  const prevStatus = state.economyStatus;
  if (
    !isMacroEconomyEnabled(state) ||
    !prevStatus ||
    !shouldUpdateEconomy(nextTurnCount)
  ) {
    return { economyStatus: prevStatus, economyMessage: '' };
  }
  const economyStatus = transitionEconomy(prevStatus, getSecureRandom());
  return {
    economyStatus,
    economyMessage: economyChangeMessage(state, prevStatus, economyStatus),
  };
}

/**
 * 行動経済学拡張: バブルの崩壊判定。
 *
 * @param state - 手番終了前の状態
 * @param nextTurnCount - 進めた後の手番数
 * @param economyStatus - 景気更新後の景気
 * @returns 状態へ反映する差分とイベントのメッセージ。
 *   機能 OFF のときはキーも付けず、状態を既存挙動と同一に保つ
 */
function advanceBehavioralBias(
  state: GameState,
  nextTurnCount: number,
  economyStatus: GameState['economyStatus'],
): {
  patch: { behavioralBias?: BehavioralBiasState };
  messages: string[];
} {
  if (!isBehavioralBiasActive(state.features)) {
    return { patch: {}, messages: [] };
  }
  const advanced = advanceBiasTurn(
    state.behavioralBias ?? createInitialBiasState(),
    nextTurnCount,
    isMacroEconomyEnabled(state) ? economyStatus : undefined,
  );
  return {
    patch: { behavioralBias: advanced.state },
    messages: advanced.events.map((ev) => ev.message),
  };
}

/**
 * 適用した順の状態を比べて、書き換わったメッセージを集める。
 *
 * @param states - 手番終了時の処理を適用した順の状態
 * @returns 直前の状態から変わったメッセージ
 */
function changedMessages(states: GameState[]): string[] {
  return states
    .slice(1)
    .filter((next, i) => next.message !== states[i]?.message)
    .map((next) => next.message);
}

/**
 * 手番を 1 つ数えて手番終了時の処理（資産イベント・景気・保険・行動バイアス・家の建設と売却による株価の変化）を適用し、
 * 次の破産していないプレイヤーの手番をさいころを振る前から始める。
 * VC の精算は出目の合計を使うため、出目を戻すのは処理の後にする。
 * さいころを振らずに終わる手番では、満期の VC を次に振った手番の終わりまで持ち越す。
 * `message` は呼び出し側が組み立てる。
 *
 * @param state - 締めくくる手番の出目を持った状態
 * @returns 次の手番の状態と、表示が必要な資産イベントと景気のメッセージ
 */
function advanceTurn(state: GameState): {
  state: GameState;
  eventMessages: string[];
  economyMessage: string;
} {
  const nextTurnCount = (state.turnCount ?? 0) + 1;
  // P3 拡張: 新アセットクラスの処理
  const stateAfterAlt = state.features?.altAssets
    ? applyAltAssetsEndTurn(state, nextTurnCount)
    : state;

  const nextIndex = nextActivePlayer(
    stateAfterAlt.players,
    stateAfterAlt.currentPlayerIndex,
  );

  const { economyStatus, economyMessage } = advanceEconomy(
    state,
    nextTurnCount,
  );

  // P2-c 拡張: 保険システム（featureFlag OFF 時は完全スキップ）
  const stateAfterInsurance = isInsuranceEnabled(stateAfterAlt)
    ? applyInsuranceOnEndTurn(stateAfterAlt, nextTurnCount)
    : stateAfterAlt;

  // turnCount を進めた後の値と、景気更新後の景気で呼ぶ
  const bias = advanceBehavioralBias(state, nextTurnCount, economyStatus);

  // 資産イベント（VC満期・ESG配当・保険料徴収・火災）のメッセージは
  // ターン告知で上書きすると一度も表示されず、物件消滅などが無通知になる。
  // 告知の前に連結して必ず表示する。
  const eventMessages = [
    ...changedMessages([state, stateAfterAlt, stateAfterInsurance]),
    ...bias.messages,
  ];

  const stockMarket = settleHouseBoosts(stateAfterInsurance.stockMarket);

  return {
    state: {
      ...stateAfterInsurance,
      ...(stockMarket && { stockMarket }),
      currentPlayerIndex: nextIndex,
      turnPhase: 'roll',
      turnCount: nextTurnCount,
      dice: { values: [1, 1], doubles: 0, rolled: false },
      economyStatus,
      ...bias.patch,
    },
    eventMessages,
    economyMessage,
  };
}

/**
 * 破産を反映したプレイヤー一覧で勝者を判定し、手番を締めくくる。
 * 勝者が決まらなければ、破産者の手番も 1 つ数えて手番終了時の処理を適用してから、
 * 次の破産していないプレイヤーの手番をさいころを振る前から始める。
 * 破産したプレイヤーのゾロ目の回数は持ち越さないため、破産者に手番が戻ることはない。
 * 手番が移った先にも所持金マイナスの判定を当て、案内が出る場合も破産と手番終了時の通知を残す。
 *
 * @param state - 破産を反映する前の状態
 * @param players - 破産を反映したプレイヤー一覧
 * @param bankruptName - 破産したプレイヤーの名前
 * @returns 勝者の判定と手番の移動を反映した状態
 */
function passTurnAfterBankruptcy(
  state: GameState,
  players: Player[],
  bankruptName: string,
): GameState {
  // 破産者の株は銀行へ戻す。持たせたままゲームから外すと、その枚数を誰も買えなくなる
  const stockMarket = players
    .filter((p) => p.isBankrupt)
    .reduce(
      (market, p) => returnSharesToBank(market, p.stocks),
      state.stockMarket,
    );
  const bankrupted: GameState = {
    ...state,
    ...(stockMarket && { stockMarket }),
    players: players.map((p) =>
      p.isBankrupt && p.stocks ? { ...p, stocks: {} } : p,
    ),
    auction: null,
    trade: null,
  };
  const winnerId = checkWinner(players);
  const winner = players.find((p) => p.id === winnerId);

  if (winner) {
    return {
      ...bankrupted,
      phase: 'finished',
      turnPhase: 'roll',
      dice: { values: [1, 1], doubles: 0, rolled: false },
      winnerId,
      message: `${winner.name}のかちだよ！🎉`,
    };
  }

  const {
    state: nextState,
    eventMessages,
    economyMessage,
  } = advanceTurn(bankrupted);

  const passed: GameState = {
    ...nextState,
    message:
      [`${bankruptName}ははさんしたよ…`, ...eventMessages].join(' ') +
      economyMessage,
  };
  // 手番以外のプレイヤーもカードの支払いで所持金がマイナスになるため、移った先も判定する。
  // 再帰のたびに破産していないプレイヤーが減り、勝者が決まると判定に進まないので止まる
  const settled = checkNegativeMoney(passed);
  if (settled === passed) return passed;
  // 移った先の案内で上書きすると、確定した破産や火災などの通知が一度も表示されない
  return { ...settled, message: `${passed.message} ${settled.message}` };
}

/**
 * 手放した株を銀行の残り枚数へ戻した市場を返す。株価は変えない。
 *
 * @param stockMarket - 現在の株式市場
 * @param stocks - 手放す保有株
 * @returns 残り枚数を戻した市場
 */
function returnSharesToBank(
  stockMarket: GameState['stockMarket'],
  stocks: Player['stocks'],
): GameState['stockMarket'] {
  if (!stockMarket || !stocks) return stockMarket;
  const next = { ...stockMarket };
  for (const [color, shares] of Object.entries(stocks)) {
    const market = next[color as ColorGroup];
    if (market)
      next[market.color] = {
        ...market,
        bankShares: market.bankShares + shares,
      };
  }
  return next;
}

/**
 * 所持金がマイナスのプレイヤーを検出し:
 * - P3-a 拡張: まず非不動産資産（①暗号資産→②VC→③株式）を自動清算
 * - 物件あり → forceSellフェーズに遷移（強制売りだし）
 * - 物件なし → 自動破産
 */
function checkNegativeMoney(state: GameState): GameState {
  const currentPlayer = getCurrentPlayer(state);

  // 現在のプレイヤーが所持金マイナスか
  if (currentPlayer.isBankrupt || currentPlayer.money >= 0) {
    return state;
  }

  // P3-a 拡張: 非不動産資産の自動清算（破産処理優先順位: ①暗号資産→②VC→③株式）
  let workingState = state;
  if (state.features?.altAssets || state.features?.loan) {
    const player = getCurrentPlayer(workingState);
    const { updatedPlayer, proceeds } = liquidateNonPropertyAssets(
      player,
      workingState.stockMarket,
      getPricingEconomyStatus(workingState),
    );
    if (proceeds > 0) {
      const stockMarket = returnSharesToBank(
        workingState.stockMarket,
        player.stocks,
      );
      workingState = {
        ...workingState,
        ...(stockMarket && { stockMarket }),
        players: workingState.players.map((p, i) =>
          i === workingState.currentPlayerIndex ? updatedPlayer : p,
        ),
      };
      if (updatedPlayer.money >= 0) {
        return {
          ...workingState,
          turnPhase: phaseAfterInterruption(workingState.dice),
          message: `${updatedPlayer.name}のアセットを売って借金を返したよ！`,
        };
      }
    }
  }

  const currentPlayerAfter = getCurrentPlayer(workingState);

  // 物件を持っていれば強制売りだし
  // (家がある物件のみの場合もあるので、家を売るか物件を売るか選べるようにする)
  if (currentPlayerAfter.properties.length > 0) {
    return {
      ...workingState,
      turnPhase: 'forceSell',
      message: `${currentPlayerAfter.name}のおかねがマイナスだよ！物件を売ってお金をつくろう！`,
    };
  }

  // 物件もない → 破産
  const newPlayers = workingState.players.map((p) =>
    p.id === currentPlayerAfter.id ? { ...p, isBankrupt: true, money: 0 } : p,
  );

  return passTurnAfterBankruptcy(
    workingState,
    newPlayers,
    currentPlayerAfter.name,
  );
}

function drawCard(
  deck: Card[],
  cardType: 'chance' | 'communityChest',
): { card: Card; newDeck: Card[] } {
  // 山札が尽きていれば、元のカード一覧をシャッフルして作り直す
  const source =
    deck.length > 0
      ? deck
      : cardType === 'chance'
        ? shuffleCards(CHANCE_CARDS)
        : shuffleCards(COMMUNITY_CHEST_CARDS);
  const [card, ...newDeck] = source;
  if (!card) {
    throw new Error(`カードの一覧が空です（${cardType}）`);
  }
  return { card, newDeck };
}

function updateCurrentPlayer(
  state: GameState,
  updates: Partial<Player>,
): GameState {
  const currentPlayer = getCurrentPlayer(state);
  // 範囲外の手番は getCurrentPlayer が例外を投げる

  // ⚡ Bolt: 構造共有 (Structural Sharing) と遅延クローンによる最適化
  // - What: 実際に値が変更される場合のみ新しいプレイヤーオブジェクトを生成する
  // - Why: 無条件にスプレッド構文でコピーすると参照が変わり、変更がなくてもReact.memo (MiniMapやPlayerPanelなど) が再レンダリングされてしまうため
  // - Impact: 不要な再レンダリングを防ぎ、メインスレッドのブロック時間を削減
  // - Measurement: React Profiler で不要な再レンダリングがスキップされていることを確認
  const hasChanges = (Object.keys(updates) as Array<keyof Player>).some(
    (key) => updates[key] !== currentPlayer[key],
  );

  if (!hasChanges) {
    return state;
  }

  const players = state.players.map((p, i) =>
    i === state.currentPlayerIndex ? { ...p, ...updates } : p,
  );
  return { ...state, players };
}

function sendToJail(state: GameState): GameState {
  const player = getCurrentPlayer(state);
  const newState = updateCurrentPlayer(state, {
    position: 10,
    inJail: true,
    jailTurns: 0,
  });
  return {
    ...newState,
    turnPhase: 'endTurn',
    dice: { ...state.dice, doubles: 0 },
    message: `${player.name}は刑務所にいくことになったよ！`,
  };
}

function handleLanding(state: GameState): GameState {
  const player = getCurrentPlayer(state);
  const space = getSpaceAt(state.board, player.position);

  switch (space.type) {
    case 'corner': {
      if (space.id === 'go-to-jail') {
        return sendToJail(state);
      }
      // GO, jail (visiting), free-parking: nothing special
      return {
        ...state,
        turnPhase: 'endTurn',
        message: `${space.name}にとまったよ！`,
      };
    }

    case 'tax': {
      return {
        ...state,
        turnPhase: 'action',
        message: `${space.name}！$${space.price}はらってね`,
      };
    }

    case 'chance': {
      return {
        ...state,
        turnPhase: 'action',
        message: `チャンスカードをひいてね！`,
      };
    }

    case 'communityChest': {
      return {
        ...state,
        turnPhase: 'action',
        message: `おたすけカードをひいてね！`,
      };
    }

    case 'property':
    case 'railroad':
    case 'utility': {
      const propState = state.propertyStates[space.id];
      if (!propState) {
        return {
          ...state,
          turnPhase: 'endTurn',
          message: `${space.name}にとまったよ！`,
        };
      }

      // 誰も持っていない
      if (!propState.ownerId) {
        return {
          ...state,
          turnPhase: 'action',
          message: `${space.name}はだれのものでもないよ。$${space.price}で買う？`,
        };
      }

      // 自分が持っている
      if (propState.ownerId === player.id) {
        return {
          ...state,
          turnPhase: 'endTurn',
          message: `${space.name}はじぶんのものだよ！`,
        };
      }

      // 他のプレイヤーが持っている → 家賃を払う
      const owner = getPlayerOrThrow(state.players, propState.ownerId);
      const baseRent = calculateRent(
        space.id,
        state.propertyStates,
        state.board,
        state.dice.values,
      );
      // P2-a 拡張: 景気乗数を家賃に適用（macroEconomy OFF時は通常家賃のまま）
      const rent =
        isMacroEconomyEnabled(state) && state.economyStatus
          ? applyEconomyFactor(baseRent, state.economyStatus)
          : baseRent;

      // P1 拡張: 株式が有効なら家賃の一部を配当として株主へ配分
      // プレイヤーの総資産を超える家賃に対して配当を計算すると、破産時に
      // 債権者が損失を被るかお金が不正増殖するため、有効家賃を総資産で上限化する
      const playerAssets = calculateTotalAssets(
        player,
        state.propertyStates,
        state.board,
      );
      const effectiveRent = Math.min(rent, playerAssets);
      const dividends = isStocksEnabled(state)
        ? distributeDividends(
            effectiveRent,
            space.color,
            owner.id,
            player.id,
            state.players,
          )
        : {};
      const dividendPaid = isStocksEnabled(state)
        ? Object.values(dividends).reduce((a, b) => a + b, 0)
        : 0;
      const ownerProceeds = rent - dividendPaid;

      const newPlayers = state.players.map((p) => {
        if (p.id === player.id) return { ...p, money: p.money - rent };
        if (p.id === owner.id) return { ...p, money: p.money + ownerProceeds };
        const dividend = dividends[p.id];
        if (dividend !== undefined) return { ...p, money: p.money + dividend };
        return p;
      });

      // P1.2 拡張: FORCE_BUY 可変乗数（3〜5倍）で買い取り可能かチェック（所持金が足りる場合のみ提示）
      const forceBuyMultiplier = calculateForceBuyMultiplier(
        propState.houses,
        propState.poisonPillActive,
      );
      const forceBuyCost = Math.floor((space.price ?? 0) * forceBuyMultiplier);
      const forceBuyMultiplierDisplay = forceBuyMultiplier.toFixed(1);
      const playerAfterRent = getPlayerOrThrow(newPlayers, player.id);
      if (forceBuyCost > 0 && playerAfterRent.money >= forceBuyCost) {
        return {
          ...state,
          players: newPlayers,
          turnPhase: 'forceBuy',
          message: `${owner.name}に$${rent}のとまり賃をはらったよ。$${forceBuyCost}で${forceBuyMultiplierDisplay}ばいがいする？`,
        };
      }

      return {
        ...state,
        players: newPlayers,
        turnPhase: 'endTurn',
        message: `${owner.name}に$${rent}のとまり賃をはらったよ`,
      };
    }
  }
}

function applyCardEffect(state: GameState, card: Card): GameState {
  const player = getCurrentPlayer(state);
  const action = card.action;

  switch (action.type) {
    case 'move': {
      const newPos = action.position;
      const passedGo = newPos < player.position && newPos !== 10;

      let newState = { ...state };
      if (passedGo) {
        const dividend = distributeSocialDividend(state, newPos);
        newState = {
          ...newState,
          players: dividend.players,
          publicFund: dividend.newPublicFund,
          message: `GOをとおりすぎた！みんなに$${dividend.othersBonus}ずつ、自分は$${dividend.selfBonus}の社会配当をもらったよ！`,
        };
      } else {
        newState = updateCurrentPlayer(newState, {
          position: newPos,
        });
      }

      return handleLanding(newState);
    }

    case 'moveRelative': {
      const newPos = (player.position + action.spaces + 40) % 40;
      const passedGo = action.spaces > 0 && newPos < player.position;
      let newState = { ...state };
      if (passedGo) {
        const dividend = distributeSocialDividend(state, newPos);
        newState = {
          ...newState,
          players: dividend.players,
          publicFund: dividend.newPublicFund,
          message: `GOをとおりすぎた！みんなに$${dividend.othersBonus}ずつ、自分は$${dividend.selfBonus}の社会配当をもらったよ！`,
        };
      } else {
        newState = updateCurrentPlayer(newState, { position: newPos });
      }
      return handleLanding(newState);
    }

    case 'money': {
      const newState = updateCurrentPlayer(state, {
        money: player.money + action.amount,
      });
      const msg =
        action.amount >= 0
          ? `$${action.amount}もらったよ！`
          : `$${Math.abs(action.amount)}はらったよ`;
      return {
        ...newState,
        turnPhase: 'endTurn',
        message: msg,
      };
    }

    case 'moneyFromPlayers': {
      const amount = action.amount; // positive = receive, negative = pay each player
      // 破産したプレイヤーはゲームから外れているため、受け取り・支払いの相手に数えない
      const otherActiveCount = state.players.filter(
        (p) => p.id !== player.id && !p.isBankrupt,
      ).length;
      if (amount > 0) {
        // receive from each player
        const total = amount * otherActiveCount;
        const newPlayers = state.players.map((p) => {
          if (p.id === player.id) return { ...p, money: p.money + total };
          if (p.isBankrupt) return p;
          return { ...p, money: p.money - amount };
        });
        return {
          ...state,
          players: newPlayers,
          turnPhase: 'endTurn',
          message: `みんなから$${amount}ずつもらったよ！`,
        };
      } else {
        // pay each player
        const payAmount = Math.abs(amount);
        const newPlayers = state.players.map((p) => {
          if (p.id === player.id)
            return {
              ...p,
              money: p.money - payAmount * otherActiveCount,
            };
          if (p.isBankrupt) return p;
          return { ...p, money: p.money + payAmount };
        });
        return {
          ...state,
          players: newPlayers,
          turnPhase: 'endTurn',
          message: `みんなに$${payAmount}ずつくばったよ`,
        };
      }
    }

    case 'jail': {
      const newState = updateCurrentPlayer(state, {
        position: 10,
        inJail: true,
        jailTurns: 0,
      });
      return {
        ...newState,
        turnPhase: 'endTurn',
        dice: { ...state.dice, doubles: 0 },
        message: `刑務所にいくことになったよ！`,
      };
    }

    case 'jailFree': {
      const newState = updateCurrentPlayer(state, {
        getOutOfJailCards: player.getOutOfJailCards + 1,
      });
      return {
        ...newState,
        turnPhase: 'endTurn',
        message: `刑務所から出られるカードをゲットしたよ！`,
      };
    }

    case 'repair': {
      let cost = 0;
      for (const propId of player.properties) {
        const ps = state.propertyStates[propId];
        if (!ps) continue;
        if (ps.houses === 5) cost += action.perHotel;
        else cost += ps.houses * action.perHouse;
      }
      const newState = updateCurrentPlayer(state, {
        money: player.money - cost,
      });
      return {
        ...newState,
        turnPhase: 'endTurn',
        message: `しゅうり代として$${cost}はらったよ`,
      };
    }

    case 'moveNearest': {
      const nearestPos = findNearestSpace(
        player.position,
        action.spaceType,
        state.board,
      );
      const passedGo = nearestPos < player.position;
      let newState = { ...state };
      if (passedGo) {
        const dividend = distributeSocialDividend(state, nearestPos);
        newState = {
          ...newState,
          players: dividend.players,
          publicFund: dividend.newPublicFund,
          message: `GOをとおりすぎた！みんなに$${dividend.othersBonus}ずつ、自分は$${dividend.selfBonus}の社会配当をもらったよ！`,
        };
      } else {
        newState = updateCurrentPlayer(newState, { position: nearestPos });
      }
      return handleLanding(newState);
    }
  }
}

// ── 初期状態 ──

export function createInitialGameState(): GameState {
  return {
    phase: 'setup',
    players: [],
    currentPlayerIndex: 0,
    board: BOARD_SPACES,
    propertyStates: createPropertyStates(),
    cards: {
      chance: shuffleCards(CHANCE_CARDS),
      communityChest: shuffleCards(COMMUNITY_CHEST_CARDS),
    },
    dice: { values: [1, 1], doubles: 0, rolled: false },
    turnPhase: 'roll',
    auction: null,
    trade: null,
    currentCard: null,
    message: 'ゲームをはじめよう！',
    winnerId: null,
    turnCount: 0,
  };
}

// ── Reducer ──

export function gameReducer(state: GameState, action: GameAction): GameState {
  // 勝者が決まった後は、状態を作り直すアクションしか受け付けない。
  // ゲームは破産者が手番のまま終わるため、受け付けると破産者がさいころを振って物件を買える
  if (
    state.phase === 'finished' &&
    action.type !== 'START_GAME' &&
    action.type !== 'RESUME_GAME'
  ) {
    return state;
  }

  const result = gameReducerInner(state, action);
  if (result.phase !== 'playing') return result;

  // forceSell中にプラスになったら、中断前の進行に戻す
  if (result.turnPhase === 'forceSell') {
    const player = getCurrentPlayer(result);
    if (player.money >= 0) {
      return {
        ...result,
        turnPhase: phaseAfterInterruption(result.dice),
        message: 'おかねがプラスにもどったよ！',
      };
    }
    // まだマイナスで物件もない → 破産
    if (player.properties.length === 0) {
      return checkNegativeMoney(result);
    }
    return result;
  }

  // オークション中はスキップ
  if (result.turnPhase === 'auction') return result;

  // 通常時の所持金マイナスチェック
  const settled = checkNegativeMoney(result);

  // 手番終了の直後に移った先の負債処理が走ると、案内の上書きで資産イベントと景気の通知が消えるため、前に残す
  if (action.type === 'END_TURN' && settled !== result) {
    return {
      ...settled,
      message: [result.message, settled.message].filter(Boolean).join(' '),
    };
  }

  // 刑務所のロールの罰金で破産すると、手番が移ってさいころが戻り、出目が画面に残らないため通知に含める
  if (
    action.type === 'ROLL_FOR_JAIL' &&
    settled.currentPlayerIndex !== result.currentPlayerIndex
  ) {
    const [d1, d2] = result.dice.values;
    return { ...settled, message: `${d1}と${d2}がでたよ！${settled.message}` };
  }
  return settled;
}

function gameReducerInner(state: GameState, action: GameAction): GameState {
  switch (action.type) {
    // ── START_GAME ──
    case 'START_GAME': {
      const players: Player[] = action.playerNames.map((name, i) => ({
        ...createInitialPlayer(
          `player-${i}`,
          name,
          action.playerTokens[i] ?? '🚗',
        ),
        // 信用スコア拡張: 機能 ON の場合のみ初期値を付与（OFF時は undefined）
        creditScore: action.features?.creditScore
          ? CREDIT_SCORE_INITIAL
          : undefined,
      }));
      const firstPlayer = getPlayerAt(players, 0);
      // P1 拡張: 株式機能 ON のときだけ市場を初期化（OFF時は undefined のまま既存挙動）
      const stockMarket = action.features?.stocks
        ? createInitialStockMarket()
        : undefined;
      // P2-c 拡張: 保険機能 ON のときだけ保険加入状態を初期化（OFF時は undefined）
      const insuranceState = action.features?.insurance ? {} : undefined;
      return {
        ...state,
        phase: 'playing',
        players,
        currentPlayerIndex: 0,
        propertyStates: createPropertyStates(),
        cards: {
          chance: shuffleCards(CHANCE_CARDS),
          communityChest: shuffleCards(COMMUNITY_CHEST_CARDS),
        },
        dice: { values: [1, 1], doubles: 0, rolled: false },
        turnPhase: 'roll',
        auction: null,
        trade: null,
        currentCard: null,
        message: `${firstPlayer.name}のばんだよ！サイコロをふろう！`,
        winnerId: null,
        features: action.features,
        stockMarket,
        insuranceState,
        // P2-a 拡張: ターン数・景気ステータスを初期化
        turnCount: 0,
        economyStatus: action.features?.macroEconomy ? 'normal' : undefined,
        // 累進課税拡張: 公共基金を初期化（progressiveTax ON 時のみ）
        publicFund: action.features?.progressiveTax ? 0 : undefined,
        // 行動経済学拡張: 機能が作動する条件（stocks かつ behavioralBias）のときだけ初期化
        behavioralBias: isBehavioralBiasActive(action.features)
          ? createInitialBiasState()
          : undefined,
        // P3 拡張: 暗号資産の値動きのシード（altAssets ON 時のみ）
        cryptoSeed: action.features?.altAssets ? createCryptoSeed() : undefined,
      };
    }

    // ── ROLL_DICE ──
    case 'ROLL_DICE': {
      const player = getCurrentPlayer(state);

      // 刑務所内の場合
      if (player.inJail) {
        // ROLL_FOR_JAIL で処理するのでここでは通常ロールのみ
        const [d1, d2] = rollDice();
        return {
          ...state,
          dice: { values: [d1, d2], doubles: state.dice.doubles, rolled: true },
          turnPhase: 'moving',
          message: `${d1}と${d2}がでたよ！`,
        };
      }

      const [d1, d2] = rollDice();
      const isDoubles = d1 === d2;
      const newDoublesCount = isDoubles ? state.dice.doubles + 1 : 0;

      // 3回連続ゾロ目 → 刑務所
      if (newDoublesCount >= 3) {
        const newState = updateCurrentPlayer(state, {
          position: 10,
          inJail: true,
          jailTurns: 0,
        });
        return {
          ...newState,
          dice: { values: [d1, d2], doubles: 0, rolled: true },
          turnPhase: 'endTurn',
          message: `3かいれんぞくゾロ目！刑務所にいくことになったよ！`,
        };
      }

      return {
        ...state,
        dice: { values: [d1, d2], doubles: newDoublesCount, rolled: true },
        turnPhase: 'moving',
        message: `${d1}と${d2}がでたよ！${isDoubles ? 'ゾロ目だからもういっかい！' : ''}`,
      };
    }

    // ── FINISH_MOVING ──
    case 'FINISH_MOVING': {
      const player = getCurrentPlayer(state);
      const steps = state.dice.values[0] + state.dice.values[1];
      const oldPos = player.position;
      const newPos = (oldPos + steps) % 40;
      const passedGo = oldPos !== 0 && newPos < oldPos;

      let newState = { ...state };
      if (passedGo && !player.inJail) {
        const dividend = distributeSocialDividend(state, newPos);
        let goMessage = `GOをとおりすぎた！みんなに$${dividend.othersBonus}ずつ、自分は$${dividend.selfBonus}の社会配当をもらったよ！`;
        if (dividend.taxPaid > 0)
          goMessage += ` 💰税金$${dividend.taxPaid}を公共基金に納めたよ。`;
        if (dividend.interestPaid > 0)
          goMessage += ` 🏦ローン利息$${dividend.interestPaid}を引き落としたよ。`;
        if (dividend.redistributionAmount > 0)
          goMessage += ` 🎁公共基金から$${dividend.redistributionAmount}が再分配されたよ！`;
        newState = {
          ...newState,
          players: dividend.players,
          publicFund: isProgressiveTaxEnabled(state)
            ? dividend.newPublicFund
            : state.publicFund,
          message: goMessage,
        };
      } else {
        newState = updateCurrentPlayer(newState, {
          position: newPos,
        });
      }

      newState = { ...newState, turnPhase: 'landed' };
      return handleLanding(newState);
    }

    // ── BUY_PROPERTY ──
    case 'BUY_PROPERTY': {
      const player = getCurrentPlayer(state);
      const space = getSpaceAt(state.board, player.position);
      if (
        space.price === undefined ||
        space.price === 0 ||
        !isPurchasableSpace(state.propertyStates, space.id)
      )
        return state;

      // 信用スコア拡張: スコアが低い場合、高額物件の購入を制限
      if (
        isCreditScoreEnabled(state) &&
        player.creditScore !== undefined &&
        isCreditScorePurchaseBlocked(player.creditScore, space.price)
      ) {
        return {
          ...state,
          message: `信用スコアが低いため$${space.price}の物件は購入できないよ（現在のスコア: ${player.creditScore}）`,
        };
      }

      const newState = updateCurrentPlayer(state, {
        money: player.money - space.price,
        properties: [...player.properties, space.id],
      });

      return {
        ...newState,
        ...transferProperties(state, [
          { propertyId: space.id, ownerId: player.id },
        ]),
        turnPhase: 'endTurn',
        message: `${space.name}を$${space.price}で買ったよ！`,
      };
    }

    // ── DECLINE_PURCHASE ──
    case 'DECLINE_PURCHASE': {
      const player = getCurrentPlayer(state);
      const space = getSpaceAt(state.board, player.position);
      // 購入できないマスでオークションを始めると、落札時に物件の状態が見つからず例外になる
      if (!isPurchasableSpace(state.propertyStates, space.id)) return state;

      const startingBid = space.price ?? 0;
      const auction: AuctionState = {
        propertyId: space.id,
        currentBid: startingBid,
        currentBidderId: null,
        passedPlayerIds: [],
        activePlayerIndex: state.currentPlayerIndex,
        sellerId: null,
      };

      return {
        ...state,
        auction,
        turnPhase: 'auction',
        message: `${space.name}のオークションをはじめるよ！開始価格は$${startingBid}！`,
      };
    }

    // ── PLACE_BID ──
    case 'PLACE_BID': {
      if (!state.auction) return state;
      const auction = state.auction;
      const activeBidder = getPlayerAt(
        state.players,
        auction.activePlayerIndex,
      );

      // 初回入札時は開始価格と同額を許容、2回目以降は現在のビッドより大きい必要がある
      const minBid =
        auction.currentBidderId === null
          ? auction.currentBid
          : auction.currentBid + 1;
      if (action.amount < minBid) return state;

      const newAuction: AuctionState = {
        ...auction,
        currentBid: action.amount,
        currentBidderId: activeBidder.id,
        activePlayerIndex: nextAuctionPlayer(state, auction),
      };

      return {
        ...state,
        auction: newAuction,
        message: `${activeBidder.name}が$${action.amount}でビッドしたよ！`,
      };
    }

    // ── PASS_AUCTION ──
    case 'PASS_AUCTION': {
      if (!state.auction) return state;
      const auction = state.auction;
      const activeBidder = getPlayerAt(
        state.players,
        auction.activePlayerIndex,
      );

      const newPassedIds = [...auction.passedPlayerIds, activeBidder.id];
      const activePlayers = state.players.filter(
        (p) => !p.isBankrupt && !newPassedIds.includes(p.id),
      );

      // 終了判定:
      //   入札者あり → 残りが入札者だけ (1人以下) になったら終了
      //   入札者なし → 全員がパスする (0人) まで終了させない（次の人に回す）
      const auctionEnded = auction.currentBidderId
        ? activePlayers.length <= 1
        : activePlayers.length === 0;

      if (auctionEnded) {
        // 落札者がいれば物件を渡す
        if (auction.currentBidderId) {
          const winner = getPlayerOrThrow(
            state.players,
            auction.currentBidderId,
          );
          const space = getSpaceByIdOrThrow(auction.propertyId, state.board);
          const transferred = transferProperties(state, [
            {
              propertyId: auction.propertyId,
              ownerId: winner.id,
              isMortgaged: false,
            },
          ]);
          const newPlayers = state.players.map((p) => {
            if (p.id === winner.id) {
              return {
                ...p,
                money: p.money - auction.currentBid,
                properties: [...p.properties, auction.propertyId],
              };
            }
            // 売却オークションの場合、売り手にお金を渡し物件を除去
            if (auction.sellerId && p.id === auction.sellerId) {
              return {
                ...p,
                money: p.money + auction.currentBid,
                properties: p.properties.filter(
                  (id) => id !== auction.propertyId,
                ),
              };
            }
            return p;
          });
          return {
            ...state,
            ...transferred,
            players: newPlayers,
            auction: null,
            turnPhase: phaseAfterInterruption(state.dice),
            message: `${winner.name}が$${auction.currentBid}で${space.name}を落札したよ！`,
          };
        }

        // 誰も入札しなかった
        // 売却オークション (SELL_PROPERTY 由来) の場合は、売却者に開始価格を入金し
        // 物件は空白地化する
        if (auction.sellerId) {
          const space = getSpaceByIdOrThrow(auction.propertyId, state.board);
          const newPlayers = state.players.map((p) => {
            if (p.id === auction.sellerId) {
              return {
                ...p,
                money: p.money + auction.currentBid,
                properties: p.properties.filter(
                  (id) => id !== auction.propertyId,
                ),
              };
            }
            return p;
          });
          return {
            ...state,
            ...transferProperties(state, [
              {
                propertyId: auction.propertyId,
                ownerId: null,
                houses: 0,
                isMortgaged: false,
              },
            ]),
            players: newPlayers,
            auction: null,
            turnPhase: phaseAfterInterruption(state.dice),
            message: `だれも買わなかったよ。${space.name}は$${auction.currentBid}で空き地になったよ！`,
          };
        }

        // 通常オークション (DECLINE_PURCHASE 由来) で誰も入札しなかった場合
        return {
          ...state,
          auction: null,
          turnPhase: phaseAfterInterruption(state.dice),
          message: 'だれも入札しなかったよ。競売おわり！',
        };
      }

      const newAuction: AuctionState = {
        ...auction,
        passedPlayerIds: newPassedIds,
        activePlayerIndex: nextAuctionPlayer(state, {
          ...auction,
          passedPlayerIds: newPassedIds,
        }),
      };

      return {
        ...state,
        auction: newAuction,
        message: `${activeBidder.name}がパスしたよ！`,
      };
    }

    // ── DRAW_CARD ──
    case 'DRAW_CARD': {
      const player = getCurrentPlayer(state);
      const space = getSpaceAt(state.board, player.position);

      const isChance = space.type === 'chance';
      const deck = isChance ? state.cards.chance : state.cards.communityChest;
      const { card, newDeck } = drawCard(
        deck,
        isChance ? 'chance' : 'communityChest',
      );

      const newCards = isChance
        ? { ...state.cards, chance: newDeck }
        : { ...state.cards, communityChest: newDeck };

      return {
        ...state,
        cards: newCards,
        currentCard: card,
        turnPhase: 'action',
        message: card.text,
      };
    }

    // ── DISMISS_CARD ──
    case 'DISMISS_CARD': {
      if (!state.currentCard) return state;
      const card = state.currentCard;
      const newState = { ...state, currentCard: null };
      return applyCardEffect(newState, card);
    }

    // ── PAY_TAX ──
    case 'PAY_TAX': {
      const player = getCurrentPlayer(state);
      const space = getSpaceAt(state.board, player.position);
      if (space.price === undefined || space.price === 0) return state;

      const newState = updateCurrentPlayer(state, {
        money: player.money - space.price,
      });

      return {
        ...newState,
        turnPhase: 'endTurn',
        message: `$${space.price}のぜいきんをはらったよ`,
      };
    }

    // ── BUILD_HOUSE ──
    case 'BUILD_HOUSE': {
      const player = getCurrentPlayer(state);
      if (
        !canBuildHouse(
          action.propertyId,
          player.id,
          state.propertyStates,
          state.board,
        )
      )
        return state;

      const space = getSpaceById(action.propertyId, state.board);
      if (space?.houseCost === undefined || space.houseCost === 0) return state;
      // 所持金が足りない建設は受け付けない（建設の画面のボタンと同じ条件）
      if (player.money < space.houseCost) return state;

      const currentPropState = getPropertyState(
        state.propertyStates,
        action.propertyId,
      );
      const newPropertyStates: Record<string, PropertyState> = {
        ...state.propertyStates,
        [action.propertyId]: {
          ...currentPropState,
          houses: currentPropState.houses + 1,
        },
      };

      const newState = updateCurrentPlayer(state, {
        money: player.money - space.houseCost,
      });

      const houseName = currentPropState.houses + 1 === 5 ? 'ホテル' : 'おうち';
      // P1 拡張: 物件の家・ホテル建設で、手番の終わりに対象エリアの株価を上昇
      const boostedState = applyHousePriceBoost(
        newState,
        space.color,
        HOUSE_PRICE_BOOST,
      );
      return {
        ...boostedState,
        propertyStates: newPropertyStates,
        message: `${space.name}に${houseName}をたてたよ！`,
      };
    }

    // ── SELL_HOUSE ──
    case 'SELL_HOUSE': {
      const player = getCurrentPlayer(state);
      if (
        !canSellHouse(
          action.propertyId,
          player.id,
          state.propertyStates,
          state.board,
        )
      )
        return state;

      const space = getSpaceById(action.propertyId, state.board);
      if (space?.houseCost === undefined || space.houseCost === 0) return state;

      const currentPropState = getPropertyState(
        state.propertyStates,
        action.propertyId,
      );
      const sellPrice = Math.floor(space.houseCost / 2);
      const newPropertyStates: Record<string, PropertyState> = {
        ...state.propertyStates,
        [action.propertyId]: {
          ...currentPropState,
          houses: currentPropState.houses - 1,
        },
      };

      const newState = updateCurrentPlayer(state, {
        money: player.money + sellPrice,
      });

      // P1 拡張: 家・ホテル売却で、手番の終わりに対象エリアの株価を下降（建設と対称）
      const boostedState = applyHousePriceBoost(
        newState,
        space.color,
        -HOUSE_PRICE_BOOST,
      );
      return {
        ...boostedState,
        propertyStates: newPropertyStates,
        message: `${space.name}のおうちをうったよ！$${sellPrice}もらったよ`,
      };
    }

    // ── FORCE_BUY (P1.2拡張: 3〜5倍可変買い) ──
    case 'FORCE_BUY': {
      const player = getCurrentPlayer(state);
      const space = getSpaceAt(state.board, player.position);
      const propState = state.propertyStates[space.id];
      if (!propState?.ownerId || propState.ownerId === player.id) return state;

      // P1.2 拡張: 開発度（家・ホテル数）に応じた可変乗数（3〜5倍）。ポイズンピル発動時は追加ボーナス
      const multiplier = calculateForceBuyMultiplier(
        propState.houses,
        propState.poisonPillActive,
      );
      const cost = Math.floor((space.price ?? 0) * multiplier);
      if (player.money < cost) return state;

      const ownerId = propState.ownerId;
      const owner = getPlayerOrThrow(state.players, ownerId);
      const toOwner = Math.floor(cost * 0.6);

      // 家の取り壊し: 建設費の半額を元の持ち主に返す
      const houseSellBack =
        propState.houses > 0 && space.houseCost !== undefined
          ? Math.floor(space.houseCost * propState.houses * 0.5)
          : 0;

      const newPlayers = state.players.map((p) => {
        if (p.id === player.id) {
          return {
            ...p,
            money: p.money - cost,
            properties: [...p.properties, space.id],
          };
        }
        if (p.id === ownerId) {
          return {
            ...p,
            money: p.money + toOwner + houseSellBack,
            properties: p.properties.filter((id) => id !== space.id),
          };
        }
        return p;
      });

      const multiplierDisplay = multiplier.toFixed(1);
      return {
        ...state,
        ...transferProperties(state, [
          {
            propertyId: space.id,
            ownerId: player.id,
            houses: 0,
            isMortgaged: false,
          },
        ]),
        players: newPlayers,
        turnPhase: 'endTurn',
        message: `${player.name}が${space.name}を${multiplierDisplay}ばいがいしたよ！（${owner.name}に$${toOwner}${houseSellBack > 0 ? `+おうち分$${houseSellBack}` : ''}）`,
      };
    }

    case 'DECLINE_FORCE_BUY': {
      return { ...state, turnPhase: 'endTurn' };
    }

    // ── ACTIVATE_POISON_PILL (ポイズンピル防衛策の発動) ──
    case 'ACTIVATE_POISON_PILL': {
      const player = getCurrentPlayer(state);
      const propState = state.propertyStates[action.propertyId];
      if (
        !propState ||
        propState.ownerId !== player.id ||
        propState.poisonPillActive
      )
        return state;
      return {
        ...state,
        propertyStates: {
          ...state.propertyStates,
          [action.propertyId]: { ...propState, poisonPillActive: true },
        },
      };
    }

    // ── SELL_PROPERTY (オークション形式で売り出し) ──
    case 'SELL_PROPERTY': {
      const player = getCurrentPlayer(state);
      const space = getSpaceById(action.propertyId, state.board);
      if (!space) return state;

      const propState = state.propertyStates[action.propertyId];
      if (!propState || propState.ownerId !== player.id) return state;
      // 家が建っている物件は売れない（先に家を売る必要がある）
      if (propState.houses > 0) return state;

      // 開始価格はオーナーなしの状態の購入価格（最低価格）
      const startingBid = space.price ?? 0;

      // 売り手以外でオークション開始
      const firstBidderIndex = nextActivePlayer(
        state.players,
        state.currentPlayerIndex,
      );
      const auction: AuctionState = {
        propertyId: space.id,
        currentBid: startingBid,
        currentBidderId: null,
        passedPlayerIds: [player.id], // 売り手は入札に参加しない
        activePlayerIndex: firstBidderIndex,
        sellerId: player.id,
      };

      return {
        ...state,
        auction,
        turnPhase: 'auction',
        message: `${player.name}が${space.name}を$${startingBid}で売りだしたよ！いくらで買う？`,
      };
    }

    // ── OPEN/CLOSE_BUILD_DIALOG ──
    case 'OPEN_BUILD_DIALOG': {
      return { ...state, turnPhase: 'build' };
    }
    case 'CLOSE_BUILD_DIALOG': {
      return {
        ...state,
        turnPhase: phaseAfterInterruption(state.dice),
      };
    }

    // ── OPEN/CLOSE_SELL_DIALOG ──
    case 'OPEN_SELL_DIALOG': {
      return { ...state, turnPhase: 'sell' };
    }
    case 'CLOSE_SELL_DIALOG': {
      return {
        ...state,
        turnPhase: phaseAfterInterruption(state.dice),
      };
    }

    // ── OPEN_TRADE_DIALOG ──
    case 'OPEN_TRADE_DIALOG': {
      const player = getCurrentPlayer(state);
      const trade = {
        fromPlayerId: player.id,
        toPlayerId: action.targetPlayerId,
        offerProperties: [],
        offerMoney: 0,
        offerJailCards: 0,
        requestProperties: [],
        requestMoney: 0,
        requestJailCards: 0,
      };
      return { ...state, trade, turnPhase: 'trade' };
    }

    case 'CLOSE_TRADE_DIALOG': {
      return {
        ...state,
        trade: null,
        turnPhase: phaseAfterInterruption(state.dice),
      };
    }

    // ── PROPOSE_TRADE ──
    case 'PROPOSE_TRADE': {
      if (!validateTradeOffer(state, action.offer).isValid) return state;
      return {
        ...state,
        trade: action.offer,
        turnPhase: 'tradeConfirm',
        message: `とりひきのていあんがきたよ！`,
      };
    }

    // ── ACCEPT_TRADE ──
    case 'ACCEPT_TRADE': {
      if (!state.trade) return state;
      if (!validateTradeOffer(state, state.trade).isValid) return state;
      const offer = state.trade;
      const fromPlayer = getPlayerOrThrow(state.players, offer.fromPlayerId);
      const toPlayer = getPlayerOrThrow(state.players, offer.toPlayerId);

      // プロパティの移転
      const newFromProps = fromPlayer.properties
        .filter((id) => !offer.offerProperties.includes(id))
        .concat(offer.requestProperties);
      const newToProps = toPlayer.properties
        .filter((id) => !offer.requestProperties.includes(id))
        .concat(offer.offerProperties);

      // お金の移動
      const fromMoney =
        fromPlayer.money - offer.offerMoney + offer.requestMoney;
      const toMoney = toPlayer.money + offer.offerMoney - offer.requestMoney;

      // 刑務所カードの移転
      const fromJailCards =
        fromPlayer.getOutOfJailCards -
        offer.offerJailCards +
        offer.requestJailCards;
      const toJailCards =
        toPlayer.getOutOfJailCards +
        offer.offerJailCards -
        offer.requestJailCards;

      // propertyStatesのオーナー更新
      const transferred = transferProperties(state, [
        ...offer.offerProperties.map((propertyId) => ({
          propertyId,
          ownerId: offer.toPlayerId,
        })),
        ...offer.requestProperties.map((propertyId) => ({
          propertyId,
          ownerId: offer.fromPlayerId,
        })),
      ]);

      const newPlayers = state.players.map((p) => {
        if (p.id === offer.fromPlayerId)
          return {
            ...p,
            money: fromMoney,
            properties: newFromProps,
            getOutOfJailCards: fromJailCards,
          };
        if (p.id === offer.toPlayerId)
          return {
            ...p,
            money: toMoney,
            properties: newToProps,
            getOutOfJailCards: toJailCards,
          };
        return p;
      });

      return {
        ...state,
        ...transferred,
        players: newPlayers,
        trade: null,
        turnPhase: phaseAfterInterruption(state.dice),
        message: `とりひきがせいりつしたよ！`,
      };
    }

    // ── REJECT_TRADE ──
    case 'REJECT_TRADE': {
      return {
        ...state,
        trade: null,
        turnPhase: phaseAfterInterruption(state.dice),
        message: `とりひきをことわったよ`,
      };
    }

    // ── PAY_JAIL_FINE ──
    case 'PAY_JAIL_FINE': {
      const player = getCurrentPlayer(state);
      const newState = updateCurrentPlayer(state, {
        money: player.money - JAIL_FINE,
        inJail: false,
        jailTurns: 0,
      });
      return {
        ...newState,
        turnPhase: 'roll',
        dice: { ...state.dice, rolled: false },
        message: `$${JAIL_FINE}はらって刑務所をでたよ！サイコロをふろう！`,
      };
    }

    // ── USE_JAIL_CARD ──
    case 'USE_JAIL_CARD': {
      const player = getCurrentPlayer(state);
      if (player.getOutOfJailCards <= 0) return state;
      const newState = updateCurrentPlayer(state, {
        getOutOfJailCards: player.getOutOfJailCards - 1,
        inJail: false,
        jailTurns: 0,
      });
      return {
        ...newState,
        turnPhase: 'roll',
        dice: { ...state.dice, rolled: false },
        message: `カードをつかって刑務所をでたよ！サイコロをふろう！`,
      };
    }

    // ── ROLL_FOR_JAIL ──
    case 'ROLL_FOR_JAIL': {
      const player = getCurrentPlayer(state);
      const [d1, d2] = rollDice();
      const isDoubles = d1 === d2;

      if (isDoubles) {
        // ゾロ目で脱出 → 通常の移動アニメーションで進める
        const newState = updateCurrentPlayer(state, {
          inJail: false,
          jailTurns: 0,
        });
        return {
          ...newState,
          dice: { values: [d1, d2], doubles: 0, rolled: true },
          turnPhase: 'moving',
          message: `ゾロ目がでたよ！${d1}と${d2}！刑務所をぬけだしたよ！`,
        };
      }

      // ゾロ目でない
      const newJailTurns = player.jailTurns + 1;

      // 最大試行回数に達したら → 罰金を払って強制出獄、出目の分だけ進む
      if (newJailTurns >= MAX_JAIL_TURNS) {
        const newState = updateCurrentPlayer(state, {
          money: player.money - JAIL_FINE,
          inJail: false,
          jailTurns: 0,
        });
        return {
          ...newState,
          dice: { values: [d1, d2], doubles: 0, rolled: true },
          turnPhase: 'moving',
          message: `${MAX_JAIL_TURNS}かいゾロ目がでなかったから$${JAIL_FINE}はらって刑務所をでたよ！`,
        };
      }

      // 1〜2回目の失敗 → 刑務所続行
      const newState = updateCurrentPlayer(state, {
        jailTurns: newJailTurns,
      });

      return {
        ...newState,
        dice: { values: [d1, d2], doubles: 0, rolled: true },
        turnPhase: 'endTurn',
        message: `ゾロ目がでなかったよ…もう1かい刑務所にいるよ`,
      };
    }

    // ── DECLARE_BANKRUPTCY ──
    case 'DECLARE_BANKRUPTCY': {
      const player = getCurrentPlayer(state);
      const creditorId = action.creditorId;

      // 物件をすべて没収または債権者に渡す
      const transferred = transferProperties(
        state,
        player.properties.map((propertyId) =>
          creditorId
            ? { propertyId, ownerId: creditorId, houses: 0 }
            : { propertyId, ownerId: null, houses: 0, isMortgaged: false },
        ),
      );
      let newPlayers = state.players.map((p) => p);

      // お金を債権者に渡す
      if (creditorId) {
        newPlayers = newPlayers.map((p) => {
          if (p.id === creditorId)
            return { ...p, money: p.money + player.money };
          return p;
        });
      }

      newPlayers = newPlayers.map((p) => {
        if (p.id === player.id)
          return {
            ...p,
            isBankrupt: true,
            money: 0,
            properties: [],
            // 信用スコア拡張: 破産でスコアが大幅に下がる
            creditScore:
              isCreditScoreEnabled(state) && p.creditScore !== undefined
                ? calculateCreditScoreOnBankruptcy(p.creditScore)
                : p.creditScore,
          };
        return p;
      });

      return passTurnAfterBankruptcy(
        { ...state, ...transferred },
        newPlayers,
        player.name,
      );
    }

    // ── END_TURN ──
    case 'END_TURN': {
      const player = getCurrentPlayer(state);
      const isDoubles =
        state.dice.values[0] === state.dice.values[1] && state.dice.rolled;

      // ゾロ目でかつ刑務所でなければもう一度
      if (isDoubles && !player.inJail && state.dice.doubles > 0) {
        return {
          ...state,
          turnPhase: 'roll',
          dice: { ...state.dice, rolled: false },
          message: `ゾロ目だからもういっかい！${player.name}のばんがつづくよ！`,
        };
      }

      const {
        state: nextState,
        eventMessages,
        economyMessage,
      } = advanceTurn(state);
      const nextPlayer = getCurrentPlayer(nextState);
      // 移った先が所持金マイナスなら直後の負債処理が案内を出すため、実行できない操作を勧める告知は付けない
      const isNextPlayerInDebt = nextPlayer.money < 0;
      const turnAnnouncement = isNextPlayerInDebt
        ? ''
        : nextPlayer.inJail
          ? `${nextPlayer.name}のばんだよ！刑務所にいるよ`
          : `${nextPlayer.name}のばんだよ！サイコロをふろう！`;

      return {
        ...nextState,
        message: [...eventMessages, turnAnnouncement, economyMessage.trim()]
          .filter(Boolean)
          .join(' '),
      };
    }

    // ── RESUME_GAME ──
    case 'RESUME_GAME': {
      const saved = action.savedState;
      // 破産者に手番が残ったまま保存されたゲームは、次の手番へ移す。
      // そのまま復元すると、破産者がさいころを振って物件を買える
      if (saved.phase === 'playing') {
        const player = getCurrentPlayer(saved);
        if (player.isBankrupt) {
          return passTurnAfterBankruptcy(
            { ...saved, currentCard: null },
            saved.players,
            player.name,
          );
        }
      }
      // 移動中の保存データは、ここで移動を完了させる。FINISH_MOVING を送るのは
      // さいころの演出の完了だけで、復元後は演出が走らないため、そのままだと進行できない。
      return saved.turnPhase === 'moving'
        ? gameReducerInner(saved, { type: 'FINISH_MOVING' })
        : saved;
    }

    // ── P1 拡張: 株式（需要供給モデル） ──
    case 'OPEN_STOCK_DIALOG': {
      if (!isStocksEnabled(state)) return state;
      return { ...state, turnPhase: 'stock' };
    }
    case 'CLOSE_STOCK_DIALOG': {
      if (state.turnPhase !== 'stock') return state;
      return {
        ...state,
        turnPhase: phaseAfterInterruption(state.dice),
      };
    }
    case 'BUY_STOCK': {
      const player = getCurrentPlayer(state);
      const result = validateStockBuy(
        state,
        player.id,
        action.color,
        action.shares,
      );
      if (!result.ok) return state;
      return applyStockTrade(
        state,
        player.id,
        action.color,
        action.shares,
        -result.cost,
      );
    }
    case 'SELL_STOCK': {
      const player = getCurrentPlayer(state);
      const result = validateStockSell(
        state,
        player.id,
        action.color,
        action.shares,
      );
      if (!result.ok) return state;
      return applyStockTrade(
        state,
        player.id,
        action.color,
        -action.shares,
        result.proceeds,
      );
    }

    // ── P3 拡張: 新アセットクラス（暗号資産・VC・ESG） ──
    case 'OPEN_ALT_ASSET_DIALOG': {
      if (!state.features?.altAssets) return state;
      return { ...state, turnPhase: 'altAsset' };
    }
    case 'CLOSE_ALT_ASSET_DIALOG': {
      if (state.turnPhase !== 'altAsset') return state;
      return {
        ...state,
        turnPhase: phaseAfterInterruption(state.dice),
      };
    }
    case 'BUY_CRYPTO': {
      if (!state.features?.altAssets) return state;
      const player = getCurrentPlayer(state);
      if (action.amount <= 0 || player.money < action.amount) return state;
      const currentPrice =
        player.cryptoHolding?.currentPrice ?? CRYPTO_INITIAL_PRICE;
      const newUnits = action.amount / currentPrice;
      const newHolding: CryptoHolding = player.cryptoHolding
        ? {
            units: player.cryptoHolding.units + newUnits,
            initialPrice:
              (player.cryptoHolding.units * player.cryptoHolding.initialPrice +
                action.amount) /
              (player.cryptoHolding.units + newUnits),
            currentPrice,
          }
        : buyCrypto(action.amount, currentPrice);
      return updateCurrentPlayer(state, {
        money: player.money - action.amount,
        cryptoHolding: newHolding,
      });
    }
    case 'SELL_CRYPTO': {
      if (!state.features?.altAssets) return state;
      const player = getCurrentPlayer(state);
      if (!player.cryptoHolding) return state;
      const proceeds = sellCrypto(player.cryptoHolding);
      return updateCurrentPlayer(state, {
        money: player.money + proceeds,
        cryptoHolding: undefined,
      });
    }
    case 'INVEST_VC': {
      if (!state.features?.altAssets) return state;
      const player = getCurrentPlayer(state);
      if (action.amount <= 0 || player.money < action.amount) return state;
      const newVC: VCInvestment = {
        amount: action.amount,
        investedTurn: state.turnCount ?? 0,
      };
      return updateCurrentPlayer(state, {
        money: player.money - action.amount,
        vcInvestments: [...(player.vcInvestments ?? []), newVC],
      });
    }
    case 'BUY_ESG': {
      if (!state.features?.altAssets) return state;
      const player = getCurrentPlayer(state);
      if (action.amount <= 0 || player.money < action.amount) return state;
      const newESG: ESGHolding = {
        amount: action.amount,
        investedTurn: state.turnCount ?? 0,
      };
      return updateCurrentPlayer(state, {
        money: player.money - action.amount,
        esgHoldings: [...(player.esgHoldings ?? []), newESG],
      });
    }
    case 'SELL_ESG': {
      if (!state.features?.altAssets) return state;
      const player = getCurrentPlayer(state);
      const holdings = player.esgHoldings ?? [];
      const holding = holdings[action.index];
      if (!holding) return state;
      const newHoldings = holdings.filter((_, i) => i !== action.index);
      return updateCurrentPlayer(state, {
        money: player.money + holding.amount,
        esgHoldings: newHoldings.length > 0 ? newHoldings : undefined,
      });
    }

    // ── ローン拡張: 借入 ──
    case 'TAKE_LOAN': {
      const currentPlayer = getCurrentPlayer(state);
      if (currentPlayer.id !== action.playerId || currentPlayer.isBankrupt) {
        return state;
      }
      const validation = validateTakeLoan(
        state,
        action.playerId,
        action.amount,
      );
      if (!validation.ok) return state;
      const newPlayers = state.players.map((p) => {
        if (p.id !== action.playerId) return p;
        return {
          ...p,
          money: p.money + action.amount,
          loanBalance: (p.loanBalance ?? 0) + action.amount,
          loanType: action.loanType,
        };
      });
      const rateLabel = action.loanType === 'fixed' ? '固定金利' : '変動金利';
      return {
        ...state,
        players: newPlayers,
        message: `$${action.amount}を${rateLabel}で借りたよ！`,
      };
    }

    // ── ローン拡張: 返済 ──
    case 'REPAY_LOAN': {
      const currentPlayer = getCurrentPlayer(state);
      if (currentPlayer.id !== action.playerId || currentPlayer.isBankrupt) {
        return state;
      }
      const validation = validateRepayLoan(
        state,
        action.playerId,
        action.amount,
      );
      if (!validation.ok) return state;
      const newPlayers = state.players.map((p) => {
        if (p.id !== action.playerId) return p;
        const newBalance = Math.max(0, (p.loanBalance ?? 0) - action.amount);
        return {
          ...p,
          money: p.money - action.amount,
          loanBalance: newBalance,
          loanType: newBalance === 0 ? undefined : p.loanType,
        };
      });
      return {
        ...state,
        players: newPlayers,
        message: `ローンを$${action.amount}返済したよ！`,
      };
    }

    // ── 累進課税拡張: 節税（寄付控除） ──
    // 次のGO通過時にこの寄付額分を課税所得から控除する。
    // 実際の控除はdistributeSocialDividend内で行われるため、
    // ここでは寄付額を一時的にstateに保存する仕組みは設けず、
    // 即時に公共基金へ寄付として反映する（控除はGO計算で推算）。
    case 'DONATE': {
      const currentPlayerForDonate = getCurrentPlayer(state);
      if (
        currentPlayerForDonate.id !== action.playerId ||
        currentPlayerForDonate.isBankrupt
      ) {
        return state;
      }
      if (!isProgressiveTaxEnabled(state)) return state;
      if (!Number.isInteger(action.amount) || action.amount <= 0) return state;
      const player = state.players.find((p) => p.id === action.playerId);
      if (!player || player.money < action.amount) return state;
      const newPlayers = state.players.map((p) => {
        if (p.id !== action.playerId) return p;
        return {
          ...p,
          money: p.money - action.amount,
          pendingDonation: (p.pendingDonation ?? 0) + action.amount,
        };
      });
      const newPublicFund = (state.publicFund ?? 0) + action.amount;
      const redistributionAmount =
        calculatePublicFundRedistribution(newPublicFund);
      const activePlayers = newPlayers.filter((p) => !p.isBankrupt);
      const perCapita =
        redistributionAmount > 0 && activePlayers.length > 0
          ? Math.floor(redistributionAmount / activePlayers.length)
          : 0;
      const distributedTotal = perCapita * activePlayers.length;
      const finalPublicFund = newPublicFund - distributedTotal;
      const finalPlayers =
        perCapita > 0
          ? newPlayers.map((p) =>
              p.isBankrupt ? p : { ...p, money: p.money + perCapita },
            )
          : newPlayers;
      let donateMsg = `$${action.amount}を公共基金に寄付したよ！`;
      if (distributedTotal > 0)
        donateMsg += ` 🎁公共基金から$${distributedTotal}が再分配されたよ！`;
      return {
        ...state,
        players: finalPlayers,
        publicFund: finalPublicFund,
        message: donateMsg,
      };
    }

    // ── P2-c 拡張: 不動産保険 ──
    case 'BUY_INSURANCE': {
      if (!isInsuranceEnabled(state)) return state;
      const player = getCurrentPlayer(state);
      const propState = state.propertyStates[action.propertyId];
      // 自分が所有している物件のみ保険加入可
      if (!propState || propState.ownerId !== player.id) return state;
      // 火災リスクのある不動産（property）のみ保険対象。鉄道・公共施設は除外
      const space = getSpaceById(action.propertyId, state.board);
      if (!space || space.type !== 'property') return state;
      // すでに加入済みなら変更なし
      if (isPropertyInsured(state.insuranceState, action.propertyId))
        return state;
      const premium = calculatePremium(space.price ?? 0);
      // 保険料が払えない場合は加入不可
      if (player.money < premium) return state;
      const newInsuranceState = {
        ...state.insuranceState,
        [action.propertyId]: true,
      };
      const newState = updateCurrentPlayer(state, {
        money: player.money - premium,
      });
      return {
        ...newState,
        insuranceState: newInsuranceState,
        message: `${space?.name ?? action.propertyId}に保険をかけたよ！$${premium}の保険料をはらったよ`,
      };
    }
    case 'CANCEL_INSURANCE': {
      if (!isInsuranceEnabled(state)) return state;
      const player = getCurrentPlayer(state);
      const propState = state.propertyStates[action.propertyId];
      if (!propState || propState.ownerId !== player.id) return state;
      if (!isPropertyInsured(state.insuranceState, action.propertyId))
        return state;
      const rest: Record<string, boolean> = { ...(state.insuranceState ?? {}) };
      delete rest[action.propertyId];
      const space = getSpaceById(action.propertyId, state.board);
      return {
        ...state,
        insuranceState: rest,
        message: `${space?.name ?? action.propertyId}の保険をかいじょしたよ`,
      };
    }
  }
}

// ── P1 ヘルパー: 株売買の共通処理（需要供給で株価変動） ──
// sharesDelta: プレイヤーの保有株変化（正: 買い、負: 売り）
// moneyDelta: プレイヤーの所持金変化（負: 買い、正: 売り）
// 価格更新は calculateNextPrice を介して STOCK_MIN_PRICE 下限保証つき。
function applyStockTrade(
  state: GameState,
  playerId: string,
  color: ColorGroup,
  sharesDelta: number,
  moneyDelta: number,
): GameState {
  const newPlayers = state.players.map((p) => {
    if (p.id !== playerId) return p;
    const currentShares = p.stocks?.[color] ?? 0;
    const nextShares = currentShares + sharesDelta;
    const newStocks = { ...(p.stocks ?? {}), [color]: nextShares };
    if (nextShares <= 0) delete newStocks[color];
    return { ...p, money: p.money + moneyDelta, stocks: newStocks };
  });
  const market = state.stockMarket?.[color];
  if (!market) return { ...state, players: newPlayers };
  // 行動経済学拡張: 売買を記録し、閾値を超えたらバブルに入れる（買いは正・売りは負）。
  let biasPatch: Pick<GameState, 'behavioralBias' | 'message'> | null = null;
  if (isBehavioralBiasActive(state.features)) {
    const recorded = recordStockTrade(
      state.behavioralBias ?? createInitialBiasState(),
      color,
      sharesDelta,
      state.turnCount ?? 0,
      getPricingEconomyStatus(state),
    );
    biasPatch = {
      behavioralBias: recorded.state,
      message: recorded.event ? recorded.event.message : state.message,
    };
  }
  // 売買 1 株あたり ±PRICE_DELTA_PER_SHARE で価格を動かす（買い=上昇／売り=下降）
  const priceDelta = sharesDelta * PRICE_DELTA_PER_SHARE;
  const nextPrice = calculateNextPrice(market.pricePerShare, priceDelta);
  const newStockMarket = {
    ...state.stockMarket,
    [color]: {
      ...market,
      bankShares: market.bankShares - sharesDelta,
      pricePerShare: nextPrice,
    },
  };
  return {
    ...state,
    players: newPlayers,
    stockMarket: newStockMarket,
    ...(biasPatch ?? {}),
  };
}

// ── P1 ヘルパー: 家・ホテル建設/売却による株価ブースト ──
/**
 * 家・ホテルの建設・売却による値動きを保留に加える。株価への反映は advanceTurn で行う。
 * stocks 機能 OFF または対象色の市場が未初期化なら何もしない（既存挙動互換）。
 * @param state 現在のゲーム状態
 * @param color 建設・売却した物件のカラーグループ
 * @param delta 株価の変化額（建設は正、売却は負）
 * @returns 値動きを保留に加えた状態。何もしない場合は元のまま
 */
function applyHousePriceBoost(
  state: GameState,
  color: ColorGroup | undefined,
  delta: number,
): GameState {
  if (!isStocksEnabled(state) || !color) return state;
  const stockMarket = addPendingHouseBoost(state.stockMarket, color, delta);
  return stockMarket ? { ...state, stockMarket } : state;
}

// ── 競売の次のプレイヤーを探すヘルパー ──
function nextAuctionPlayer(state: GameState, auction: AuctionState): number {
  const total = state.players.length;
  let next = (auction.activePlayerIndex + 1) % total;
  let count = 0;
  while (
    (getPlayerAt(state.players, next).isBankrupt ||
      auction.passedPlayerIds.includes(getPlayerAt(state.players, next).id)) &&
    count < total
  ) {
    next = (next + 1) % total;
    count++;
  }
  return next;
}

// ── P3 ヘルパー: 暗号資産の値動きのシード ──
/**
 * 暗号資産の値動きに混ぜるゲームごとのシードを作る。
 * シードがゲームごとに変わるため、同じ席・同じターンの値動きがゲームの間で揃わない。
 *
 * @returns 0 以上 `CRYPTO_SEED_MAX` 以下の整数
 */
function createCryptoSeed(): number {
  return getSecureRandomInt(0, CRYPTO_SEED_MAX);
}

// ── P3 ヘルパー: 手番終了時の新アセットクラス処理 ──

/**
 * 暗号資産の価格を更新する。
 *
 * @param player - 更新前のプレイヤー
 * @param nextTurnCount - 進めた後の手番数
 * @param cryptoSeed - 値動きに混ぜるゲームごとのシード
 * @returns 価格が変わらなければ同じ参照のプレイヤー
 */
function updateCryptoPrice(
  player: Player,
  nextTurnCount: number,
  cryptoSeed: number,
): Player {
  const holding = player.cryptoHolding;
  if (!holding) return player;
  const newPrice = calculateNextCryptoPrice(
    holding.currentPrice,
    holding.initialPrice,
    nextTurnCount,
    player.id,
    cryptoSeed,
  );
  if (newPrice === holding.currentPrice) return player;
  return { ...player, cryptoHolding: { ...holding, currentPrice: newPrice } };
}

/**
 * 満期を迎えた VC 投資の結果を表す文言を返す。
 *
 * @param result - 精算結果
 * @param amount - 投資額
 * @returns 表示用の結果
 */
function vcResultText(
  result: ReturnType<typeof resolveVCInvestment>,
  amount: number,
): string {
  if (result.type === 'unicorn') return '大成功（10倍）';
  if (result.type === 'bankrupt') return '倒産（全額消失）';
  return result.payout > amount ? '一部回収（+50%）' : '一部回収（-50%）';
}

/**
 * 満期を迎えた VC 投資を精算し、結果のメッセージを `messages` に追加する。
 *
 * @param player - 精算前のプレイヤー
 * @param nextTurnCount - 進めた後の手番数
 * @param diceSum - 出目の合計。さいころを振っていない手番は null
 * @param messages - メッセージの追加先
 * @returns 精算がなければ同じ参照のプレイヤー
 */
function settleVCInvestments(
  player: Player,
  nextTurnCount: number,
  diceSum: number | null,
  messages: string[],
): Player {
  if (diceSum === null) return player;
  const investments = player.vcInvestments ?? [];
  const matured = investments.filter((vc) => isVCMatured(vc, nextTurnCount));
  if (matured.length === 0) return player;

  let totalPayout = 0;
  for (const vc of matured) {
    const result = resolveVCInvestment(vc.amount, diceSum);
    totalPayout += result.payout;
    messages.push(
      `${player.name}のVC投資が満期を迎え、${vcResultText(result, vc.amount)}で$${result.payout}を受け取りました。`,
    );
  }
  const remaining = investments.filter((vc) => !matured.includes(vc));
  return {
    ...player,
    money: player.money + totalPayout,
    vcInvestments: remaining.length > 0 ? remaining : undefined,
  };
}

/**
 * ESG 配当（購入から ESG_DIVIDEND_INTERVAL ターンごと）を支払い、
 * メッセージを `messages` に追加する。
 *
 * @param player - 支払い前のプレイヤー
 * @param nextTurnCount - 進めた後の手番数
 * @param messages - メッセージの追加先
 * @returns 配当がなければ同じ参照のプレイヤー
 */
function payESGDividends(
  player: Player,
  nextTurnCount: number,
  messages: string[],
): Player {
  const dividendTotal = (player.esgHoldings ?? [])
    .filter((h) => isESGDividendTurn(nextTurnCount - h.investedTurn))
    .reduce((sum, h) => sum + calculateESGDividend(h), 0);
  if (dividendTotal <= 0) return player;
  messages.push(
    `${player.name}にESG投資の配当金$${dividendTotal}が支払われました。`,
  );
  return { ...player, money: player.money + dividendTotal };
}

/**
 * 暗号資産価格更新・VC満期判定・ESG配当支払いを一括処理する。
 * 状態にシードが無いときは新しく作って保存するため、その場合だけ結果が乱数に依存する。
 *
 * @param state - 締めくくる手番の出目を持った状態
 * @param nextTurnCount - 進めた後の手番数
 * @returns 変化がなければ同じ参照の状態
 */
function applyAltAssetsEndTurn(
  state: GameState,
  nextTurnCount: number,
): GameState {
  // 振る前の出目は初期値のままなので、VC の精算には使わない
  const diceSum = state.dice.rolled
    ? state.dice.values[0] + state.dice.values[1]
    : null;
  const messages: string[] = [];
  // シードの無い保存データ（シード導入前のもの・不正な値を捨てたもの）は、ここで作って保存する
  const cryptoSeed = state.cryptoSeed ?? createCryptoSeed();

  const players = state.players.map((p) => {
    if (p.isBankrupt) return p;
    const priced = updateCryptoPrice(p, nextTurnCount, cryptoSeed);
    const settled = settleVCInvestments(
      priced,
      nextTurnCount,
      diceSum,
      messages,
    );
    return payESGDividends(settled, nextTurnCount, messages);
  });
  const playersChanged = players.some((p, i) => p !== state.players[i]);

  if (
    !playersChanged &&
    messages.length === 0 &&
    cryptoSeed === state.cryptoSeed
  ) {
    return state;
  }

  return {
    ...state,
    players: playersChanged ? players : state.players,
    message: messages.length > 0 ? messages.join(' ') : state.message,
    cryptoSeed,
  };
}

// ── P2-c ヘルパー: 手番終了時の保険処理 ──
// 1. 10ターン節目なら加入中物件の保険料を徴収
// 2. 全プレイヤーの物件に対して火災チェック（2%）
// 発火した物件は消滅し、保険あり→評価額返金、なし→スクラップ分返金
function applyInsuranceOnEndTurn(
  state: GameState,
  newTurnCount: number,
): GameState {
  let players = state.players;
  let propertyStates = state.propertyStates;
  let insuranceState = state.insuranceState ?? {};
  const messages: string[] = [];

  let playersChanged = false;
  let propertiesChanged = false;
  let insuranceChanged = false;

  // 保険料徴収（10ターン節目のみ）
  if (shouldCollectPremium(newTurnCount)) {
    const nextPlayers = players.map((p) => {
      if (p.isBankrupt) return p;
      let totalPremium = 0;
      for (const propId of p.properties) {
        if (!isPropertyInsured(insuranceState, propId)) continue;
        const space = getSpaceById(propId, state.board);
        totalPremium += calculatePremium(space?.price ?? 0);
      }
      if (totalPremium === 0) return p;
      if (p.money < totalPremium) {
        let removedInsurance = false;
        for (const propId of p.properties) {
          if (isPropertyInsured(insuranceState, propId)) {
            if (!insuranceChanged) {
              insuranceState = { ...insuranceState };
              insuranceChanged = true;
            }
            delete insuranceState[propId];
            removedInsurance = true;
          }
        }
        if (removedInsurance) {
          messages.push(`${p.name}の保険料が払えず、保険が解除されたよ`);
        }
        return p;
      }
      messages.push(`${p.name}の保険料$${totalPremium}を徴収したよ`);
      playersChanged = true;
      return { ...p, money: p.money - totalPremium };
    });
    if (playersChanged || messages.length > 0) {
      players = nextPlayers;
    }
  }

  // 火災チェック（毎ターン、全プレイヤーの全物件）
  const fireMessages: string[] = [];
  const updatedPlayers = players.map((p) => {
    if (p.isBankrupt) return p;
    let moneyDelta = 0;
    const destroyedProps: string[] = [];
    for (const propId of p.properties) {
      const space = getSpaceById(propId, state.board);
      // 不動産（property）のみ火災対象
      if (!space || space.type !== 'property') continue;
      const roll = getSecureRandomInt(1, 100);
      if (roll > FIRE_PROBABILITY * 100) continue;
      // 火災発生
      const insured = isPropertyInsured(insuranceState, propId);
      const payout = calculateFirePayout(space.price ?? 0, insured);
      moneyDelta += payout;
      destroyedProps.push(propId);

      if (!propertiesChanged) {
        propertyStates = { ...propertyStates };
        propertiesChanged = true;
      }
      propertyStates[propId] = { ownerId: null, houses: 0, isMortgaged: false };

      if (!insuranceChanged) {
        insuranceState = { ...insuranceState };
        insuranceChanged = true;
      }
      delete insuranceState[propId];

      fireMessages.push(
        insured
          ? `🔥 ${p.name}の${space.name}で火災！保険で$${payout}補填されたよ`
          : `🔥 ${p.name}の${space.name}で火災！保険なしでスクラップ$${payout}だよ…`,
      );
    }
    if (destroyedProps.length === 0) return p;
    playersChanged = true;
    return {
      ...p,
      money: p.money + moneyDelta,
      properties: p.properties.filter((id) => !destroyedProps.includes(id)),
    };
  });

  const allMessages = [...messages, ...fireMessages];

  // いずれの状態も変更されず、表示するメッセージもない
  if (
    !playersChanged &&
    !propertiesChanged &&
    !insuranceChanged &&
    allMessages.length === 0
  ) {
    return state;
  }

  return {
    ...state,
    ...(playersChanged ? { players: updatedPlayers } : {}),
    ...(propertiesChanged ? { propertyStates } : {}),
    ...(insuranceChanged ? { insuranceState } : {}),
    message: allMessages.length > 0 ? allMessages.join(' / ') : state.message,
  };
}
