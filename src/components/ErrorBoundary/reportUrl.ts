const NEW_ISSUE_URL = 'https://github.com/genzouw/monopo/issues/new';
const MAX_MESSAGE_LENGTH = 500;

/**
 * 例外の内容を入力済みにした、GitHub の Issue 作成画面の URL を作る。
 * Issue は公開されるため、プレイヤー名を含むゲームの状態は渡さない。
 *
 * @param error - 描画中に投げられた値
 * @returns Issue 作成画面の URL
 */
export function buildReportUrl(error: unknown): string {
  const message = String(error).slice(0, MAX_MESSAGE_LENGTH);
  const url = new URL(NEW_ISSUE_URL);
  url.searchParams.set('title', 'fix: 🐛 ゲーム中にエラー画面が表示された');
  url.searchParams.set(
    'body',
    `## エラー\n\n${message}\n\n## 直前の操作\n\n（何をしたときに起きたかを書いてください）\n`,
  );
  return url.href;
}
