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

    // 高さが足りないときに所持金の欄が縮むと、金額が切れて読めない
    const clippedHeight = await page
      .locator('[class*="_allPlayers_"]')
      .evaluate((el) => el.scrollHeight - el.clientHeight);
    expect(clippedHeight).toBeLessThanOrEqual(0);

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

// ホームインジケーターのある iPhone の値（CSS ピクセル）
for (const { name, viewport, insets } of [
  {
    name: '縦向き',
    viewport: { width: 393, height: 852 },
    insets: { top: 0, left: 0, right: 0, bottom: 34 },
  },
  {
    // 盤面のマスが下限の 24px に近づく、高さに余裕が無い画面
    name: '低い縦向き',
    viewport: { width: 393, height: 659 },
    insets: { top: 0, left: 0, right: 0, bottom: 34 },
  },
  {
    name: '横向き',
    viewport: { width: 812, height: 325 },
    insets: { top: 0, left: 50, right: 50, bottom: 21 },
  },
]) {
  test(`${name}の画面で盤面とボタンがホームインジケーターの領域と重ならない`, async ({
    page,
    browserName,
  }) => {
    test.skip(
      browserName !== 'chromium',
      'safe area の再現に Chromium の CDP を使うため',
    );
    const safeBottom = viewport.height - insets.bottom;

    await page.setViewportSize(viewport);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets });
    await page.addInitScript(
      (s) => localStorage.setItem('monopo-save', s),
      readFileSync('e2e/fixtures/save-board.json', 'utf8'),
    );
    await page.goto('./');
    await page.getByRole('button', { name: 'つづきからあそぶ' }).click();

    const spaces = page.locator(SPACE);
    await expect(spaces).toHaveCount(40);
    const rects = await spaces.evaluateAll((els) =>
      els.map((el) => {
        const { width, height, bottom } = el.getBoundingClientRect();
        return { minSide: Math.min(width, height), bottom };
      }),
    );
    expect(Math.max(...rects.map((r) => r.bottom))).toBeLessThanOrEqual(
      safeBottom,
    );
    expect(Math.min(...rects.map((r) => r.minSide))).toBeGreaterThanOrEqual(
      MIN_TARGET_PX,
    );

    // 操作欄は、最後までスクロールしたときに一番下のボタンが重ならなければよい
    const buttonBottoms = await page
      .locator('[class*="_gameBoard_"]')
      .evaluate((board) => {
        board.scrollTop = board.scrollHeight;
        return Array.from(
          board.querySelectorAll('[class*="_actions_"] button'),
          (el) => el.getBoundingClientRect().bottom,
        );
      });
    // ボタンが 1 件も見つからないと Math.max が -Infinity になり、下の検査が通ってしまう
    expect(buttonBottoms.length).toBeGreaterThan(0);
    expect(Math.max(...buttonBottoms)).toBeLessThanOrEqual(safeBottom);

    // 操作欄をスクロールしても、盤面は画面内に残る
    for (const space of await spaces.all()) {
      await expect(space).toBeInViewport({ ratio: 1 });
    }
    // メッセージ欄は、右上の音声ボタンより左で終わるか、下から始まる
    const messageBox = await page.locator('[class*="_message_"]').boundingBox();
    const muteBox = await page
      .getByRole('button', { name: 'ミュート' })
      .boundingBox();
    const gap = Math.max(
      muteBox!.x - (messageBox!.x + messageBox!.width),
      messageBox!.y - (muteBox!.y + muteBox!.height),
    );
    expect(gap).toBeGreaterThanOrEqual(0);
  });
}
