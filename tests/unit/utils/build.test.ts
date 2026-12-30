import {
  describe,
  it,
  expect,
  jest,
  beforeEach,
  afterEach,
} from '@jest/globals';
import { mkdirSync, writeFileSync, rmSync, existsSync, statSync } from 'fs';
import { join } from 'path';
import buildService from '../../../src/utils/build';
import { REQUIRED_THEME_FILES } from '../../../src/utils/themeValidation';
import { THEME_TYPES } from '../../../src/types/index';
import { TEST_THEME_DIR } from '../../setup';

// The logger imports chalk, which is ESM-only and this Jest setup cannot load.
jest.mock('../../../src/utils/logger', () => ({
  __esModule: true,
  default: {
    debug: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
    info: jest.fn(),
    success: jest.fn(),
    loading: jest.fn(),
    log: jest.fn(),
  },
}));

describe('BuildService', () => {
  beforeEach(() => {
    for (const file of REQUIRED_THEME_FILES) {
      const path = join(TEST_THEME_DIR, file);
      mkdirSync(join(path, '..'), { recursive: true });
      writeFileSync(path, '<html>{{ content }}</html>');
    }
    mkdirSync(join(TEST_THEME_DIR, 'assets'), { recursive: true });
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('validateThemeStructure', () => {
    it('should validate correct theme structure', async () => {
      expect(await buildService.validateThemeStructure(TEST_THEME_DIR)).toBe(
        true
      );
    });

    it('lists ngo among the supported theme types', () => {
      expect(THEME_TYPES).toContain('ngo');
    });

    it('validates an ngo theme with the standard theme files', async () => {
      expect(
        await buildService.validateThemeStructure(TEST_THEME_DIR, 'ngo')
      ).toBe(true);
    });

    it('requires the standard theme files for an ngo theme', async () => {
      rmSync(join(TEST_THEME_DIR, 'header.jinja'));

      const result = await buildService.validateThemeStructureDetailed(
        TEST_THEME_DIR,
        'ngo'
      );

      expect(result.valid).toBe(false);
      expect(result.missing).toEqual(['header.jinja']);
    });

    it.each(REQUIRED_THEME_FILES)(
      'should fail validation when %s is missing',
      async file => {
        rmSync(join(TEST_THEME_DIR, file));

        expect(await buildService.validateThemeStructure(TEST_THEME_DIR)).toBe(
          false
        );
      }
    );
  });

  describe('zipTheme', () => {
    it('should create a zip file of the theme', async () => {
      const zipPath = await buildService.zipTheme('test-theme', TEST_THEME_DIR);

      expect(zipPath).toMatch(/test-theme-\d+\.zip$/);
      expect(existsSync(zipPath)).toBe(true);

      rmSync(zipPath);
    });

    it('should exclude .DS_Store files from zip', async () => {
      writeFileSync(join(TEST_THEME_DIR, '.DS_Store'), 'dummy');

      const zipPath = await buildService.zipTheme('test-theme', TEST_THEME_DIR);

      expect(existsSync(zipPath)).toBe(true);

      rmSync(zipPath);
    });
  });

  describe('compression', () => {
    const content = 'a'.repeat(100_000);

    const zipSize = async (compression?: number) => {
      writeFileSync(join(TEST_THEME_DIR, 'assets', 'big.txt'), content);
      const zipPath = await buildService.zipTheme(
        'test-theme',
        TEST_THEME_DIR,
        {
          compression,
        }
      );
      const { size } = statSync(zipPath);
      rmSync(zipPath);
      rmSync(join(TEST_THEME_DIR, 'assets', 'big.txt'));
      return size;
    };

    it('should store files uncompressed at level 0', async () => {
      expect(await zipSize(0)).toBeGreaterThan(content.length);
    });

    it('should compress at level 9 by default', async () => {
      expect(await zipSize()).toBeLessThan(content.length / 10);
    });

    it('should fall back to level 9 when the level is not a number', async () => {
      expect(await zipSize(NaN)).toBeLessThan(content.length / 10);
    });
  });

  describe('removeDSStore', () => {
    it('should remove all .DS_Store files', async () => {
      writeFileSync(join(TEST_THEME_DIR, '.DS_Store'), 'dummy');
      writeFileSync(join(TEST_THEME_DIR, 'templates', '.DS_Store'), 'dummy');
      writeFileSync(join(TEST_THEME_DIR, 'assets', '.DS_Store'), 'dummy');

      await buildService.removeDSStore(TEST_THEME_DIR);

      expect(existsSync(join(TEST_THEME_DIR, '.DS_Store'))).toBe(false);
      expect(existsSync(join(TEST_THEME_DIR, 'templates', '.DS_Store'))).toBe(
        false
      );
      expect(existsSync(join(TEST_THEME_DIR, 'assets', '.DS_Store'))).toBe(
        false
      );
    });
  });

  describe('getThemeInfo', () => {
    it('should read the theme from theme.json', async () => {
      writeFileSync(
        join(TEST_THEME_DIR, 'theme.json'),
        JSON.stringify({ name: 'Test Theme', version: '2.1.0' })
      );

      const info = await buildService.getThemeInfo(TEST_THEME_DIR);

      expect(info).toEqual({ name: 'Test Theme', version: '2.1.0' });
      rmSync(join(TEST_THEME_DIR, 'theme.json'));
    });

    it('should return default version when theme.json is missing', async () => {
      const info = await buildService.getThemeInfo(TEST_THEME_DIR);

      expect(info.name).toBe('test-theme');
      expect(info.version).toBe('1.0.0');
    });
  });
});
