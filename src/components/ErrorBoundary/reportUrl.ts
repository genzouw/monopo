const NEW_ISSUE_URL = 'https://github.com/genzouw/monopo/issues/new';
const MAX_MESSAGE_LENGTH = 500;
const MAX_STACK_POSITIONS = 5;

/**
 * スタックトレースから、本番ビルドのファイル名・行・列だけを取り出す。
 * スタックトレースの書式はブラウザごとに違うため、共通して含まれる位置の部分だけを使う。
 *
 * @param error - 描画中に投げられた値
 * @returns スタックトレースに現れる順の位置。取り出せないときは空の配列
 */
function extractStackPositions(error: unknown): string[] {
  if (!(error instanceof Error)) return [];
  const matches = (error.stack ?? '').matchAll(/assets\/[\w.-]+\.js:\d+:\d+/g);
  return Array.from(matches, (match) => match[0]).slice(0, MAX_STACK_POSITIONS);
}

/**
 * 表示中の版のコミット SHA を、ビルド時に index.html へ埋め込んだ meta 要素から読む。
 *
 * @returns コミット SHA。手元のビルドなど、埋め込まれていないときは null
 */
function readBuildCommit(): string | null {
  return (
    document
      .querySelector('meta[name="build-commit"]')
      ?.getAttribute('content') ?? null
  );
}

/**
 * 例外の内容を入力済みにした、GitHub の Issue 作成画面の URL を作る。
 * Issue は公開されるため、プレイヤー名を含むゲームの状態は渡さない。
 *
 * @param error - 描画中に投げられた値
 * @returns Issue 作成画面の URL
 */
export function buildReportUrl(error: unknown): string {
  const message = String(error).slice(0, MAX_MESSAGE_LENGTH);
  const positions =
    extractStackPositions(error).join('\n') || '（取得できませんでした）';
  const commit = readBuildCommit() ?? '（取得できませんでした）';
  const url = new URL(NEW_ISSUE_URL);
  url.searchParams.set('title', 'fix: 🐛 ゲーム中にエラー画面が表示された');
  url.searchParams.set(
    'body',
    `## エラー\n\n${message}\n\n## 発生箇所\n\n${positions}\n\n## コミット\n\n${commit}\n\n## 直前の操作\n\n（何をしたときに起きたかを書いてください）\n`,
  );
  return url.href;
}
