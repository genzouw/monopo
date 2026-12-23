import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

vi.mock('../App', () => ({
  default: () => {
    throw new Error('盤面にマスがありません（position: 99）');
  },
}));

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('描画中に例外が出ても白画面にならず、再読み込みと報告の案内を表示する', async () => {
  // React は捕捉した例外も console.error に出すため、このテストでは抑止する
  vi.spyOn(console, 'error').mockImplementation(() => {});
  document.body.innerHTML = '<div id="root"></div>';

  await act(async () => {
    await import('../main');
  });

  expect(screen.getByRole('alert')).toBeInTheDocument();
  expect(
    screen.getByRole('button', { name: 'よみこみなおす' }),
  ).toBeInTheDocument();
  const href = screen.getByRole('link').getAttribute('href') ?? '';
  expect(new URL(href).searchParams.get('body')).toContain(
    '盤面にマスがありません（position: 99）',
  );

  const reload = vi.fn();
  vi.stubGlobal('location', { reload });
  fireEvent.click(screen.getByRole('button', { name: 'よみこみなおす' }));
  expect(reload).toHaveBeenCalledOnce();
});
