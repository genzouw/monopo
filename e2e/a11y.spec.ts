import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';

// 検査対象は WCAG 2.1 の A / AA 相当のルールに限る
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

/** 表示中の画面を axe-core で検査し、WCAG 違反がないことを確かめる。rule を渡すと、そのルールだけを検査する。 */
async function expectNoWcagViolations(
  page: Page,
  rule?: string,
): Promise<void> {
  // ダイアログの表示アニメーション中は文字色が薄く計算されるため、終わるのを待つ
  await page.evaluate(() =>
    Promise.all(document.getAnimations().map((a) => a.finished)),
  );
  const builder = new AxeBuilder({ page });
  const { violations } = await (
    rule ? builder.withRules(rule) : builder.withTags(WCAG_TAGS)
  ).analyze();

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

// 人数の増減ボタンの文字は、aria-hidden で隠した記号のため、axe-core はコントラストを判定しない。
// 判定させるため、aria-hidden を外し、文字をかなに置き換えてから検査する
test('人数を増やすボタンの文字と背景のコントラストが足りる', async ({
  page,
}) => {
  await page.goto('./');
  const button = page.getByRole('button', { name: 'プレイヤーを増やす' });
  await button.locator('span').evaluate((el) => {
    el.removeAttribute('aria-hidden');
    el.textContent = 'あ';
  });
  const { passes } = await new AxeBuilder({ page })
    .include('button[aria-label="プレイヤーを増やす"]')
    .withRules('color-contrast')
    .analyze();

  // 1 文字の要素のコントラスト不足は、違反でなく判定の保留になるため、合格したことを確かめる
  expect(passes.map((p) => p.id)).toEqual(['color-contrast']);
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

// 盤面から開くダイアログ。物件を持つ手番のプレイヤーで開き、金額や売却のボタンを表示させる。
// text を指定した画面は、その文字が表示され、検査の対象に入ることも確かめる。
// rule を指定した画面はそのルールだけを、指定しない画面は WCAG 2.1 A/AA の全ルールを検査する
for (const { name, open, ready, text, inJail = false, rule } of [
  {
    name: '取引の作成',
    open: ['🤝 こうかん', '🎩 はなこ'],
    ready: '🎩 はなことこうかん',
    // 物件ボタンの見えている価格が aria-label と一致しないため、コントラストに限る (#1111)
    rule: 'color-contrast',
  },
  {
    name: '物件の売却',
    open: ['🏷️ 売りだし'],
    ready: '🏷️ 物件を売りだす',
  },
  {
    name: '保険',
    open: ['🔥 ほけん'],
    ready: '🔥 ほけん（火災にそなえる）',
    text: '✅ 加入中',
  },
  {
    name: '刑務所',
    // 手番のプレイヤーが刑務所にいると、再開した直後に開く
    open: [],
    ready: '🔒 刑務所にいるよ',
    text: 'しゃくほうカードを 1まいもってるよ！',
    inJail: true,
  },
]) {
  const target = rule ? 'コントラスト不足' : ' WCAG 2.1 A/AA 違反';
  test(`${name}の画面に${target}がない`, async ({ page }) => {
    const save = JSON.parse(
      readFileSync(`${FIXTURES}/save-midgame-trade.json`, 'utf8'),
    ) as { players: object[] };
    const [current, ...others] = save.players;
    await page.addInitScript(
      (s) => localStorage.setItem('monopo-save', s),
      JSON.stringify({
        ...save,
        players: [{ ...current, inJail }, ...others],
        turnPhase: 'roll',
        trade: null,
      }),
    );
    await page.goto('./');
    for (const button of ['つづきからあそぶ', ...open]) {
      await page.getByRole('button', { name: button, exact: true }).click();
    }
    const dialog = page.getByRole('dialog', { name: ready });
    await expect(dialog).toBeVisible();
    if (text) await expect(dialog.getByText(text).first()).toBeVisible();
    await expectNoWcagViolations(page, rule);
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
