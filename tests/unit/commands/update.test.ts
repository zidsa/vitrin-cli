import { describe, it, expect, jest, beforeEach } from '@jest/globals';

// These modules pull in ESM-only packages (chalk, open) this Jest setup cannot
// load, and `update` only needs their calls.
jest.mock('../../../src/core/auth', () => ({
  __esModule: true,
  default: { requireAuth: jest.fn() },
}));
jest.mock('../../../src/core/api', () => ({
  __esModule: true,
  default: {
    createThemeVersion: jest.fn(),
    uploadThemeArtifact: jest.fn(),
    notifyArtifactUpload: jest.fn(),
  },
}));
jest.mock('../../../src/utils/build', () => ({
  __esModule: true,
  default: {
    removeDSStore: jest.fn(),
    zipTheme: jest.fn(() => Promise.resolve('/tmp/theme.zip')),
  },
}));
jest.mock('../../../src/core/theme', () => ({ ThemeManager: jest.fn() }));
jest.mock('../../../src/utils/logger', () => ({
  __esModule: true,
  default: {
    debug: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
    info: jest.fn(),
    success: jest.fn(),
    loading: jest.fn(),
  },
}));

import apiService from '../../../src/core/api';
import logger from '../../../src/utils/logger';
import updateCommand from '../../../src/commands/update';

// What `update` prints once Zid answers with a version in this status.
const updateTo = async (status: string): Promise<string[]> => {
  jest.mocked(apiService.createThemeVersion).mockResolvedValue({
    theme_version: { id: 'v-1', status },
    upload_url: 'https://upload.example',
    upload_fields: {},
    key: 'themes/t-1/v-1.zip',
  } as never);

  await updateCommand.parseAsync(
    ['t-1', '.', '--version', '1.0.1', '--changelog', 'Fixes', '--build'],
    { from: 'user' }
  );

  return jest.mocked(logger.info).mock.calls.map(([line]) => String(line));
};

describe('vitrin update', () => {
  beforeEach(() => {
    jest.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Error(`process.exit(${code})`);
    }) as never);
  });

  it('reports a new draft as a draft and how to submit it', async () => {
    const lines = await updateTo('draft');

    expect(lines).toContain('Theme version is in draft status.');
    expect(lines).toContain(
      '  $ vitrin status -t t-1 -v v-1 --target pending_review'
    );
    expect(lines).toContain('Status: Draft');
  });

  it('reports a reused rejected version as rejected, with the steps to resubmit it', async () => {
    const lines = await updateTo('rejected');

    expect(lines).toContain('Theme version is in rejected status.');
    expect(lines).toContain('  $ vitrin status -t t-1 -v v-1 --target draft');
    expect(lines).toContain(
      '  $ vitrin status -t t-1 -v v-1 --target pending_review'
    );
    expect(lines).toContain('Status: Rejected');
    expect(lines).not.toContain('Status: Draft');
  });

  it('reports a live version updated in place as published, with nothing to submit', async () => {
    const lines = await updateTo('published');

    expect(lines).toContain('Theme version is in published status.');
    expect(lines.some(line => line.includes('Submit it with'))).toBe(false);
    expect(lines.some(line => line.startsWith('  $ '))).toBe(false);
    expect(lines).toContain('Status: Published');
  });
});
