import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';

// 検査対象は WCAG 2.1 の A / AA 相当のルールに限る
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

/** 表示中の画面を axe-core で検査し、WCAG 違反がないことを確かめる。 */
async function expectNoWcagViolations(page: Page): Promise<void> {
  // ダイアログの表示アニメーション中は文字色が薄く計算されるため、終わるのを待つ
  await page.evaluate(() =>
    Promise.all(document.getAnimations().map((a) => a.finished)),
  );
  const { violations } = await new AxeBuilder({ page })
    .withTags(WCAG_TAGS)
    .analyze();

  // 失敗時は違反ルール ID と件数を一覧で示し、詳細はメッセージに JSON で出す
  expect(
    violations.map((v) => `${v.id} (${v.nodes.length} node(s))`),
    JSON.stringify(violations, null, 2),
  ).toEqual([]);
}

/** 保存データを読み込ませて、ゲームを途中から再開する。 */
async function resumeGame(page: Page, save: string): Promise<void> {
  await page.addInitScript((s) => localStorage.setItem('monopo-save', s), save);
  await page.goto('./');
  await page.getByRole('button', { name: 'つづきからあそぶ' }).click();
}

test('起動直後の画面に WCAG 2.1 A/AA 違反がない', async ({ page }) => {
  await page.goto('./');

  // 描画前に解析すると空の DOM を検査してしまうため、#root の描画を待つ
  await expect(page.locator('#root')).not.toBeEmpty();
  await expectNoWcagViolations(page);
});

// ready は、目的の画面が開いたことを確かめるための要素
const FIXTURES = 'src/game/__tests__/__fixtures__';
for (const { name, file, ready } of [
  {
    name: '盤面',
    file: 'e2e/fixtures/save-board.json',
    ready: { role: 'button', name: 'さいころをふる！' },
  },
  {
    name: 'カード',
    file: `${FIXTURES}/save-midgame-card.json`,
    ready: { role: 'dialog', name: 'チャンスカード' },
  },
  {
    name: '競売',
    file: `${FIXTURES}/save-midgame-auction.json`,
    ready: { role: 'dialog', name: 'オークション！' },
  },
  {
    name: '取引の確認',
    file: `${FIXTURES}/save-midgame-trade.json`,
    ready: { role: 'dialog', name: 'へのていあん' },
  },
] as const) {
  test(`${name}の画面に WCAG 2.1 A/AA 違反がない`, async ({ page }) => {
    await resumeGame(page, readFileSync(file, 'utf8'));
    await expect(
      page.getByRole(ready.role, { name: ready.name }),
    ).toBeVisible();
    await expectNoWcagViolations(page);
  });
}

// 表示と名前で桁区切りの有無がずれないことを、4 桁のローン残高で確かめる
test('4 桁のローン残高がある盤面に WCAG 2.1 A/AA 違反がない', async ({
  page,
}) => {
  const save = JSON.parse(
    readFileSync('e2e/fixtures/save-board.json', 'utf8'),
  ) as { players: { loanBalance?: number }[] };
  await resumeGame(
    page,
    JSON.stringify({
      ...save,
      players: save.players.map((p) => ({ ...p, loanBalance: 1200 })),
    }),
  );
  await expect(
    page.getByRole('button', {
      name: '🚗 たろう 所持金 $1,500 (信用スコア) 500 (ローン残高) $1200 詳細を見る',
      exact: true,
    }),
  ).toBeVisible();
  await expectNoWcagViolations(page);
});
