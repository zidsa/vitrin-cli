import { mkdirSync, mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

// Each test file gets its own folder: Jest runs files in parallel workers, and
// one file's cleanup must not delete a folder another file is working in.
export const TEST_DIR = mkdtempSync(join(tmpdir(), 'vitrin-cli-test-'));
export const TEST_THEME_DIR = join(TEST_DIR, 'test-theme');

declare const beforeAll: (fn: () => void) => void;
declare const afterAll: (fn: () => void) => void;

const noop = (): void => undefined;

beforeAll(() => {
  mkdirSync(TEST_THEME_DIR, { recursive: true });
});

afterAll(() => {
  rmSync(TEST_DIR, { recursive: true, force: true });
});

global.console = {
  ...console,
  log: noop,
  info: noop,
  warn: noop,
  error: console.error,
};

export const mockApiResponse = (data: any, status = 200) => ({
  data,
  status,
  statusText: 'OK',
  headers: {},
  config: {} as any,
});

export const createMockTheme = () => ({
  id: 'test-theme-123',
  name: { en: 'Test Theme' },
  slug: 'test-theme',
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
});

export const createMockVersion = () => ({
  id: 'version-456',
  theme: 'test-theme-123',
  version: '1.0.0',
  status: 'draft',
  created_at: new Date().toISOString(),
});
