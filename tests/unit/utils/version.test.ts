import { describe, it, expect } from '@jest/globals';
import { isNewerSemVer } from '../../../src/utils/version';

describe('isNewerSemVer', () => {
  it.each([
    ['1.5.1', '1.5.0'],
    ['1.6.0', '1.5.9'],
    ['2.0.0', '1.99.99'],
    ['1.10.0', '1.9.0'],
  ])('should treat %s as newer than %s', (candidate, current) => {
    expect(isNewerSemVer(candidate, current)).toBe(true);
  });

  it.each([
    ['1.5.0', '1.5.0'],
    ['1.4.0', '1.5.0'],
    ['1.9.0', '1.10.0'],
    ['', '1.5.0'],
    ['not a version', '1.5.0'],
    ['1.6.0', undefined],
  ])('should not treat %s as newer than %s', (candidate, current) => {
    expect(isNewerSemVer(candidate, current)).toBe(false);
  });
});
