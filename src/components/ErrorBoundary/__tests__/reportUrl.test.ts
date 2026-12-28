import { expect, test } from 'vitest';
import { buildReportUrl } from '../reportUrl';

test('エラーメッセージは 500 文字までで切り詰めて URL に含める', () => {
  const body = new URL(buildReportUrl(`${'a'.repeat(500)}b`)).searchParams.get(
    'body',
  );

  expect(body).toContain(`\n\n${'a'.repeat(500)}\n\n`);
});

test.each([
  [
    'Chromium',
    'Error: x\n    at f (https://genzouw.github.io/monopo/assets/index-AbC_1-2.js:9:120)\n    at https://genzouw.github.io/monopo/assets/index-AbC_1-2.js:9:340',
  ],
  [
    'Safari / Firefox',
    'f@https://genzouw.github.io/monopo/assets/index-AbC_1-2.js:9:120\n@https://genzouw.github.io/monopo/assets/index-AbC_1-2.js:9:340',
  ],
])('%s の書式のスタックトレースから発生箇所を URL に含める', (_, stack) => {
  const error = new Error('x');
  error.stack = stack;

  const body = new URL(buildReportUrl(error)).searchParams.get('body');

  expect(body).toContain(
    '## 発生箇所\n\nassets/index-AbC_1-2.js:9:120\nassets/index-AbC_1-2.js:9:340\n\n',
  );
});

test('発生箇所は先頭の 5 件までを URL に含める', () => {
  const error = new Error('x');
  error.stack = [1, 2, 3, 4, 5, 6]
    .map((line) => `f@https://example.com/assets/index-a.js:${line}:1`)
    .join('\n');

  const body = new URL(buildReportUrl(error)).searchParams.get('body');

  expect(body).toContain('assets/index-a.js:5:1\n\n## 直前の操作');
  expect(body).not.toContain('assets/index-a.js:6:1');
});

test('Error でない値が投げられた場合は、発生箇所を取得できないと示す', () => {
  const body = new URL(buildReportUrl('x')).searchParams.get('body');

  expect(body).toContain('## 発生箇所\n\n（取得できませんでした）\n\n');
});
