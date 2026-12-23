import { expect, test } from 'vitest';
import { buildReportUrl } from '../reportUrl';

test('エラーメッセージは 500 文字までで切り詰めて URL に含める', () => {
  const body = new URL(buildReportUrl(`${'a'.repeat(500)}b`)).searchParams.get(
    'body',
  );

  expect(body).toContain(`\n\n${'a'.repeat(500)}\n\n`);
});
