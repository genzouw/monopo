import { defineConfig, devices } from '@playwright/test';

/**
 * 本番ビルド (`dist/`) を `vite preview` で配信し、実ブラウザで起動確認する
 * E2E スモークテストの設定。事前に `bun run build` が必要。
 */
export default defineConfig({
  testDir: './e2e',
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // 再試行で成功した（flaky な）テストも、CI では失敗として扱う
  failOnFlakyTests: !!process.env.CI,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: 'http://localhost:4173/monopo/',
    // CI では、失敗した実行のトレースを後の再試行が成功しても残す
    trace: process.env.CI ? 'retain-on-failure' : 'on-first-retry',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    // iPhone 相当 (WebKit・タッチ端末・幅 393px)。deploy.yml では実行しない
    {
      name: 'mobile-safari',
      use: { ...devices['iPhone 15'] },
      // スクリーンショット比較の基準画像は chromium の分だけを持つ
      testIgnore: /visual\.spec\.ts/,
    },
  ],
  webServer: {
    command: 'bun run preview',
    url: 'http://localhost:4173/monopo/',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
