import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';

// WCAG 2.2 の達成基準 2.5.8 が定める、押せる領域の最小の大きさ（CSS ピクセル）
const MIN_TARGET_PX = 24;
// 盤面のマス。CSS Modules が付けるハッシュを避けて、元のクラス名の部分で照合する
const SPACE = 'button[class*="_miniSpace_"]';

for (const { name, viewport } of [
  { name: '縦向き', viewport: { width: 393, height: 659 } },
  { name: '横向き', viewport: { width: 734, height: 343 } },
  { name: '小さい横向き', viewport: { width: 568, height: 320 } },
]) {
  test(`${name}の画面で盤面のマスが 24px 以上あり、主要ボタンが 1 行になる`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.addInitScript(
      (s) => localStorage.setItem('monopo-save', s),
      readFileSync('e2e/fixtures/save-board.json', 'utf8'),
    );
    await page.goto('./');
    await page.getByRole('button', { name: 'つづきからあそぶ' }).click();

    const spaces = page.locator(SPACE);
    await expect(spaces).toHaveCount(40);
    // 大きさが足りていても、画面の外に出たマスは見えない
    for (const space of await spaces.all()) {
      await expect(space).toBeInViewport({ ratio: 1 });
    }
    const minSide = await spaces.evaluateAll((els) =>
      Math.min(
        ...els.flatMap((el) => {
          const { width, height } = el.getBoundingClientRect();
          return [width, height];
        }),
      ),
    );
    expect(minSide).toBeGreaterThanOrEqual(MIN_TARGET_PX);

    // 主要ボタンの文言が語の途中で折り返すと、子どもが読みにくくなる
    const lineCount = await page
      .getByRole('button', { name: /さいころをふる/ })
      .evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return new Set(Array.from(range.getClientRects(), (r) => r.bottom))
          .size;
      });
    expect(lineCount).toBe(1);
  });
}
