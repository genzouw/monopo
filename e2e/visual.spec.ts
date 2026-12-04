import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';

// 描画は OS・フォントで変わる。基準画像は CI の Linux ランナーで作るため、それ以外では比較しない
test.skip(
  process.platform !== 'linux' || !process.env.CI,
  '基準画像は CI の Linux ランナーで作成・比較する',
);

// 手番の開始時（turnPhase: "roll"）の保存データ。互換性テスト用の save-v1.json とは分けて持つ
const save = readFileSync('e2e/fixtures/save-board.json', 'utf8');

test(
  'セットアップ画面の見た目が基準画像と一致する',
  { tag: '@visual' },
  async ({ page }) => {
    await page.goto('./');
    await expect(page.locator('#root')).not.toBeEmpty();
    await expect(page).toHaveScreenshot('setup.png');
  },
);

test(
  '保存データから再開した盤面の見た目が基準画像と一致する',
  { tag: '@visual' },
  async ({ page }) => {
    await page.addInitScript(
      (s) => localStorage.setItem('monopo-save', s),
      save,
    );
    await page.goto('./');
    await page.getByRole('button', { name: 'つづきからあそぶ' }).click();
    // 再開が効かずにセットアップ画面のまま撮ることを防ぐ
    await expect(
      page.getByRole('button', { name: 'さいころをふる！' }),
    ).toBeVisible();
    await expect(page).toHaveScreenshot('board.png');
  },
);
