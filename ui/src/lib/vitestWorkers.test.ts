import { expect, test } from 'vitest';
import { DEFAULT_VITEST_WORKERS, vitestWorkers } from './vitestWorkers';

test('takes the workers of a positive whole number, else the default', () => {
  expect(vitestWorkers('2')).toBe(2);
  expect(vitestWorkers('12')).toBe(12);
  for (const value of [undefined, '', '0', '-1', '1.5', ' 2', 'two']) {
    expect(vitestWorkers(value), String(value)).toBe(DEFAULT_VITEST_WORKERS);
  }
});
