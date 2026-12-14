import { describe, expect, it } from 'vitest';
import { readPositiveInt, readSeed } from '../test-env';

describe('readPositiveInt', () => {
  it('正の整数は数値にし、未指定は undefined を返す', () => {
    expect(readPositiveInt('FC_NUM_RUNS', '10000')).toBe(10000);
    expect(readPositiveInt('FC_NUM_RUNS', undefined)).toBeUndefined();
  });

  it.each([
    '',
    '0',
    '-1',
    '1.5',
    '10,000',
    'abc',
    '9007199254740992',
    '9'.repeat(309),
  ])('%j はエラーにする', (value) => {
    expect(() => readPositiveInt('FC_NUM_RUNS', value)).toThrow(
      'FC_NUM_RUNS は正の整数で指定する',
    );
  });
});

describe('readSeed', () => {
  it('負の値を含む整数と random を受け付け、未指定は undefined を返す', () => {
    expect(readSeed('FC_SEED', '-1049570522')).toBe(-1049570522);
    expect(readSeed('FC_SEED', '0')).toBe(0);
    expect(readSeed('FC_SEED', 'random')).toBe('random');
    expect(readSeed('FC_SEED', undefined)).toBeUndefined();
  });

  it.each([
    '',
    'abc',
    '1.5',
    '1,874',
    'Random',
    '-9007199254740992',
    '9'.repeat(309),
  ])('%j はエラーにする', (value) => {
    expect(() => readSeed('FC_SEED', value)).toThrow(
      'FC_SEED は整数か random で指定する',
    );
  });
});
