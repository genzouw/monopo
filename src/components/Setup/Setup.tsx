import { useState, useEffect, useId } from 'react';
import {
  TOKENS,
  MIN_PLAYERS,
  MAX_PLAYERS,
  MAX_NAME_LENGTH,
  RAW_LENGTH_LIMIT_MULTIPLIER,
} from '../../game/types';
import type { FeatureFlags, GameState } from '../../game/types';
import { loadSetupConfig, saveSetupConfig } from '../../game/storage';
import Button from '../common/Button';
import styles from './Setup.module.css';

type SetupProps = {
  onStart: (names: string[], tokens: string[], features: FeatureFlags) => void;
  onResume?: (() => void) | undefined;
  savedGame?: GameState | null;
};

// P1 拡張: 切り替え可能な拡張機能の一覧。子供向けメタファー名を併記する。
const FEATURE_TOGGLES: Array<{
  key: keyof FeatureFlags;
  label: string;
  description: string;
}> = [
  {
    key: 'stocks',
    label: '📈 おうえんカード（株式）',
    description:
      '色ごとに「おうえんカード」を売り買いできるよ。買うとねだんが上がって、売ると下がるよ。家をたてると人気が出て、つぎの人のばんからねだんが上がるよ',
  },
  {
    key: 'macroEconomy',
    label: '🌐 けいきサイクル（マクロ経済）',
    description:
      'ゲーム中に「好況」「不況」「金融危機」などの景気が変わるよ。景気がよいと家賃が増えて、悪いと減るよ',
  },
  {
    key: 'insurance',
    label: '🔥 ほけん（火災リスク）',
    description:
      '物件ごとに「ほけん」に入れるよ。10ターンごとにほけん料がいるけど、火事になったら全部もどってくるよ。入ってないと火事で80%なくなるから気をつけて',
  },
  {
    key: 'progressiveTax',
    label: '💰 ぜいきん（みんなで分けあう）',
    description:
      'おかねもちはたくさんぜいきんをはらうよ。あつまったおかねは「みんなのきんこ」にたまって、いちばんびんぼうな人にとどけられるよ',
  },
  {
    key: 'loan',
    label: '🏦 おかねをかりる（ローン）',
    description:
      'ぎんこうからおかねをかりられるよ。けいきがよいと利子（りそく）はやすくて、わるくなると高くなるよ。かりたぶんは少しずつかえそうね',
  },
  {
    key: 'creditScore',
    label: '⭐ しんようスコア（信用スコア）',
    description:
      'きちんとおかねをはらうとスコアが上がって、ローンの利子（りそく）がやすくなるよ。ばんざい（破産）すると大きく下がって、高い物件が買えなくなるから気をつけて',
  },
  {
    key: 'behavioralBias',
    label: '🎈 みんなが かうと ねだんが あがる（バブル）',
    description:
      'おうえんカードを みんなが どんどん かうと「バブル」になって、かうときの ねだんが あがるよ。「かわないと そんする！」と あせる きもち（FOMO）に きをつけてね。おうえんカードが ONのときだけ うごくよ',
  },
  {
    key: 'altAssets',
    label: '🪙 あたらしい投資（暗号資産・VC・ESG）',
    description:
      '「ふしぎなコイン」「みらいのかいしゃ」「ちきゅうにやさしい投資」にお金をかけられるよ。ねだんが大きく上がったり下がったりするから気をつけてね',
  },
];
const DEFAULT_NAMES = [
  'プレイヤー1',
  'プレイヤー2',
  'プレイヤー3',
  'プレイヤー4',
];
const DEFAULT_TOKENS: string[] = [TOKENS[0], TOKENS[1], TOKENS[2], TOKENS[3]];
const START_GUIDE_MSG = 'すべてのプレイヤーのなまえを入力してね';
// プレイヤー人数の増減ボタンが無効化されたときの理由文言。
// title 属性と aria-describedby が参照する説明用 span の両方から参照し、
// 文言の二重管理を避ける。
const MIN_PLAYERS_DISABLED_MSG = 'これ以上減らせません';
const MAX_PLAYERS_DISABLED_MSG = 'これ以上増やせません';

/**
 * ゲーム開始前の初期設定画面コンポーネント。
 *
 * プレイヤー人数の増減、各プレイヤーのなまえ入力（文字数カウンター付き）、
 * コマの選択、および保存済みゲームの再開導線を提供する。
 *
 * @param onStart - 入力済みの名前一覧とコマ一覧でゲームを開始するコールバック。
 * @param onResume - 保存済みゲームを再開するコールバック。`savedGame` がある場合のみ表示。
 * @param savedGame - 直前に保存されたゲーム状態。存在すれば「つづきからあそぶ」UI を表示する。
 * @returns セットアップ画面の JSX 要素。
 */
export default function Setup({ onStart, onResume, savedGame }: SetupProps) {
  const baseId = useId();
  const [initialConfig] = useState(() => loadSetupConfig());
  const [playerCount, setPlayerCount] = useState(
    initialConfig?.playerCount ?? MIN_PLAYERS,
  );
  const [names, setNames] = useState<string[]>(
    initialConfig?.names ?? DEFAULT_NAMES,
  );
  const [selectedTokens, setSelectedTokens] = useState<string[]>(
    initialConfig?.tokens ?? DEFAULT_TOKENS,
  );
  // P1 拡張: 機能トグル（既定 OFF＝既存挙動互換）
  const [features, setFeatures] = useState<FeatureFlags>(
    initialConfig?.features ?? {},
  );

  useEffect(() => {
    saveSetupConfig({ playerCount, names, tokens: selectedTokens, features });
  }, [playerCount, names, selectedTokens, features]);

  const toggleFeature = (key: keyof FeatureFlags) => {
    setFeatures((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleNameChange = (index: number, name: string) => {
    // 悪意のある極端に長い文字列によるDoS攻撃を防ぐための定数時間チェック
    // サロゲートペアを考慮し、余裕を持たせた文字数（MAX_NAME_LENGTH * RAW_LENGTH_LIMIT_MULTIPLIER）を上限とする
    if (name.length > MAX_NAME_LENGTH * RAW_LENGTH_LIMIT_MULTIPLIER) return;
    if ([...name].length > MAX_NAME_LENGTH) return;
    // eslint-disable-next-line no-control-regex
    const sanitized = name.replace(/[\x00-\x1F\x7F]/g, '');
    const newNames = [...names];
    newNames[index] = sanitized;
    setNames(newNames);
  };

  const handleTokenChange = (playerIndex: number, token: string) => {
    const newTokens = [...selectedTokens];
    const existingIndex = newTokens.findIndex(
      (t, i) => t === token && i !== playerIndex,
    );
    const previousToken = newTokens[playerIndex];
    // 他のプレイヤーが選んでいたコマなら、自分が使っていたコマと入れ替える
    if (existingIndex !== -1 && previousToken !== undefined)
      newTokens[existingIndex] = previousToken;
    newTokens[playerIndex] = token;
    setSelectedTokens(newTokens);
  };

  const canStart = names
    .slice(0, playerCount)
    .every((n) => n.trim().length > 0);

  return (
    <div className={styles.setup}>
      <div className={styles.title}>🎲 モノポ</div>
      <div className={styles.subtitle}>いっしょにあそぼう！</div>
      {onResume && savedGame && (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 8,
            marginBottom: 16,
            padding: '16px 24px',
            background: 'var(--color-bg-card)',
            borderRadius: 16,
            width: '100%',
          }}
        >
          <div
            style={{
              fontSize: 14,
              color: 'var(--color-text-light)',
              marginBottom: 4,
            }}
          >
            {savedGame.players.map((p) => `${p.token} ${p.name}`).join('・')}
          </div>
          <Button size="large" onClick={onResume}>
            つづきからあそぶ
          </Button>
        </div>
      )}
      <div className={styles.playerCount}>
        <button
          type="button"
          className={styles.countButton}
          onClick={(e) => {
            if (playerCount <= MIN_PLAYERS) {
              e.preventDefault();
              e.stopPropagation();
              return;
            }
            setPlayerCount((c) => c - 1);
          }}
          aria-disabled={playerCount <= MIN_PLAYERS}
          title={
            playerCount <= MIN_PLAYERS
              ? MIN_PLAYERS_DISABLED_MSG
              : 'プレイヤーを減らす'
          }
          aria-label="プレイヤーを減らす"
          aria-describedby={
            playerCount <= MIN_PLAYERS
              ? `${baseId}-min-players-desc`
              : undefined
          }
        >
          <span aria-hidden="true">−</span>
        </button>
        <span role="status">{playerCount}人であそぶ</span>
        <button
          type="button"
          className={styles.countButton}
          onClick={(e) => {
            if (playerCount >= MAX_PLAYERS) {
              e.preventDefault();
              e.stopPropagation();
              return;
            }
            setPlayerCount((c) => c + 1);
          }}
          aria-disabled={playerCount >= MAX_PLAYERS}
          title={
            playerCount >= MAX_PLAYERS
              ? MAX_PLAYERS_DISABLED_MSG
              : 'プレイヤーを増やす'
          }
          aria-label="プレイヤーを増やす"
          aria-describedby={
            playerCount >= MAX_PLAYERS
              ? `${baseId}-max-players-desc`
              : undefined
          }
        >
          <span aria-hidden="true">＋</span>
        </button>
      </div>
      {playerCount <= MIN_PLAYERS && (
        <span
          id={`${baseId}-min-players-desc`}
          className={styles.countDesc}
          role="status"
          aria-live="polite"
        >
          {MIN_PLAYERS_DISABLED_MSG}
        </span>
      )}
      {playerCount >= MAX_PLAYERS && (
        <span
          id={`${baseId}-max-players-desc`}
          className={styles.countDesc}
          role="status"
          aria-live="polite"
        >
          {MAX_PLAYERS_DISABLED_MSG}
        </span>
      )}
      <div className={styles.subtitle}>
        アイコンをタップしてコマをえらべるよ
      </div>
      <div className={styles.playerList}>
        {Array.from({ length: playerCount }, (_, i) => ({
          name: names[i] ?? '',
          token: selectedTokens[i] ?? '',
        })).map(({ name, token }, i) => (
          // 行の添字がそのままプレイヤーの席番号であり、並びの入れ替えが起きない
          // eslint-disable-next-line @eslint-react/no-array-index-key
          <div key={i} className={styles.playerRow}>
            <button
              type="button"
              className={styles.tokenButton}
              onClick={() => {
                const currentIdx = TOKENS.indexOf(
                  token as (typeof TOKENS)[number],
                );
                const nextToken =
                  TOKENS.at((currentIdx + 1) % TOKENS.length) ?? TOKENS[0];
                handleTokenChange(i, nextToken);
              }}
              aria-label={`${name || DEFAULT_NAMES[i]}のコマを変更する（現在のコマ: ${token}）`}
              title={`${name || DEFAULT_NAMES[i]}のコマを変更する（現在のコマ: ${token}）`}
            >
              <span aria-hidden="true">{token}</span>
            </button>
            <input
              className={styles.nameInput}
              value={name}
              onChange={(e) => handleNameChange(i, e.target.value)}
              placeholder={`プレイヤー${i + 1}のなまえ`}
              aria-label={`プレイヤー${i + 1}のなまえ（最大${MAX_NAME_LENGTH}文字）`}
              maxLength={MAX_NAME_LENGTH}
              required
              aria-required="true"
              aria-invalid={name.trim().length === 0}
              aria-errormessage={
                name.trim().length === 0
                  ? `${baseId}-name-error-${i}`
                  : undefined
              }
              aria-describedby={[
                `${baseId}-char-count-${i}`,
                name.trim().length === 0 ? `${baseId}-name-error-${i}` : null,
              ]
                .filter(Boolean)
                .join(' ')}
            />
            <span
              id={`${baseId}-char-count-${i}`}
              className={styles.charCount}
              role="status"
            >
              {[...name].length}/{MAX_NAME_LENGTH}
            </span>
            {name.trim().length === 0 && (
              <span
                id={`${baseId}-name-error-${i}`}
                className={styles.errorMessage}
                role="alert"
              >
                なまえを入力してね
              </span>
            )}
          </div>
        ))}
      </div>

      <Button
        size="large"
        className={styles.startButton}
        onClick={() =>
          onStart(
            names.slice(0, playerCount),
            selectedTokens.slice(0, playerCount),
            features,
          )
        }
        aria-disabled={!canStart}
        title={!canStart ? START_GUIDE_MSG : undefined}
        aria-describedby={!canStart ? `${baseId}-start-hint` : undefined}
      >
        ゲームスタート！
      </Button>
      {!canStart && (
        <p
          id={`${baseId}-start-hint`}
          className={styles.startHint}
          role="status"
        >
          {START_GUIDE_MSG}
        </p>
      )}

      {/* P1 拡張: 機能トグル */}
      <fieldset className={styles.featureSection}>
        <legend className={styles.featureLegend}>🎓 つかえるあそびかた</legend>
        <p className={styles.featureHint}>
          オフのままなら、ふつうのモノポができるよ
        </p>
        {FEATURE_TOGGLES.map(({ key, label, description }) => {
          const checkboxId = `${baseId}-feature-${key}`;
          const descId = `${checkboxId}-desc`;
          const checked = features[key] === true;
          return (
            <label key={key} htmlFor={checkboxId} className={styles.featureRow}>
              <input
                id={checkboxId}
                type="checkbox"
                checked={checked}
                onChange={() => toggleFeature(key)}
                aria-describedby={descId}
              />
              <span className={styles.featureLabel}>{label}</span>
              <span id={descId} className={styles.featureDescription}>
                {description}
              </span>
            </label>
          );
        })}
      </fieldset>
    </div>
  );
}
