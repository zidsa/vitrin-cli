import {
  describe,
  it,
  expect,
  jest,
  beforeEach,
  afterEach,
  afterAll,
} from '@jest/globals';
import { mkdirSync, rmSync, writeFileSync, readFileSync, existsSync } from 'fs';
import { join } from 'path';
import { homedir } from 'os';

// AuthManager keeps the login in ~/.vitrin/config.json, a path fixed when it
// loads. The home folder is a temporary one, so no test reads or changes the
// developer's real login.
jest.mock('os', () => {
  const actual = jest.requireActual<typeof import('os')>('os');
  const { mkdtempSync } = jest.requireActual<typeof import('fs')>('fs');
  const { join } = jest.requireActual<typeof import('path')>('path');
  const home = mkdtempSync(join(actual.tmpdir(), 'vitrin-auth-home-'));
  return { ...actual, homedir: () => home };
});
// open and the logger's chalk are ESM-only, and getVersion uses import.meta,
// none of which this Jest setup can load.
jest.mock('open', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('../../../src/utils/getVersion', () => ({
  getVersion: () => '9.9.9',
}));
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

import open from 'open';
import { AuthManager } from '../../../src/core/auth';

if (homedir() === jest.requireActual<typeof import('os')>('os').homedir()) {
  throw new Error('auth tests must not run against the real home folder');
}

const configDir = join(homedir(), '.vitrin');
const configPath = join(configDir, 'config.json');

const writeConfig = (config: object) => {
  mkdirSync(configDir, { recursive: true });
  writeFileSync(configPath, JSON.stringify(config));
};

describe('AuthManager', () => {
  let authManager: AuthManager;

  beforeEach(() => {
    rmSync(configDir, { recursive: true, force: true });
    // A fresh manager each time: the shared one caches the token it read.
    authManager = new (AuthManager as unknown as new () => AuthManager)();
  });

  afterAll(() => {
    rmSync(homedir(), { recursive: true, force: true });
  });

  describe('getToken', () => {
    it('should return null when no token exists', async () => {
      expect(await authManager.getToken()).toBeNull();
    });

    it('should return token when it exists', async () => {
      writeConfig({ access_token: 'test-token-123' });

      expect(await authManager.getToken()).toBe('test-token-123');
    });
  });

  describe('setToken', () => {
    it('should save token to config file', async () => {
      expect(await authManager.setToken('new-token-456')).toBe(true);

      const config = JSON.parse(readFileSync(configPath, 'utf-8'));
      expect(config.access_token).toBe('new-token-456');
    });
  });

  describe('clearToken', () => {
    it('should remove token from config', async () => {
      writeConfig({ access_token: 'token-to-clear' });

      await authManager.clearToken();

      expect(existsSync(configPath)).toBe(false);
      expect(await authManager.getToken()).toBeNull();
    });
  });

  describe('requireAuth', () => {
    it('should throw error when no token exists and login fails', async () => {
      // A real login opens the browser and waits for its callback.
      jest
        .spyOn(authManager, 'login')
        .mockRejectedValue(new Error('no browser'));

      await expect(authManager.requireAuth()).rejects.toThrow(
        'Authentication required. Run "vitrin login" to authenticate.'
      );
    });

    it('should not throw when token exists', async () => {
      writeConfig({ access_token: 'valid-token' });

      await expect(authManager.requireAuth()).resolves.toBe('valid-token');
    });
  });

  // `vitrin login` opens the partners dashboard's CLI page, which sends the
  // partner's token back to this local server.
  describe('login', () => {
    let port = 47000 + Math.floor(Math.random() * 1000);

    beforeEach(() => {
      port += 1;
      jest.mocked(open).mockReset();
      jest
        .mocked(open)
        .mockResolvedValue(
          undefined as unknown as Awaited<ReturnType<typeof open>>
        );
    });

    afterEach(() => {
      delete process.env.VITRIN_PARTNER_URL;
    });

    // The server starts listening just after login() returns its promise.
    const callback = async (
      init: RequestInit,
      query = ''
    ): Promise<Response> => {
      for (let attempt = 0; attempt < 40; attempt++) {
        try {
          return await fetch(
            `http://localhost:${port}/auth/callback${query}`,
            init
          );
        } catch {
          await new Promise(resolve => setTimeout(resolve, 25));
        }
      }
      throw new Error('The login server never started');
    };

    it('should open the CLI page on the new partners dashboard', async () => {
      const done = authManager.login(port);
      // Sign in before asserting, so a failure never leaves the server up.
      await callback({}, '?token=t');
      await done;

      expect(open).toHaveBeenCalledWith(
        'https://partners.zid.sa/cli/authorized'
      );
    });

    it('should open the dashboard VITRIN_PARTNER_URL names', async () => {
      process.env.VITRIN_PARTNER_URL = 'https://partners.zid.dev';
      const done = authManager.login(port);
      // Sign in before asserting, so a failure never leaves the server up.
      await callback({}, '?token=t');
      await done;

      expect(open).toHaveBeenCalledWith(
        'https://partners.zid.dev/cli/authorized'
      );
    });

    it('should save the token the dashboard posts', async () => {
      const done = authManager.login(port);
      const response = await callback({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: 'posted-token' }),
      });

      await done;
      expect(response.ok).toBe(true);
      expect(await authManager.getToken()).toBe('posted-token');
    });

    it('should save the token from a page load, the fallback when a browser blocks the post', async () => {
      const done = authManager.login(port);
      const response = await callback({}, '?token=loaded-token');

      await done;
      expect(response.ok).toBe(true);
      expect(await authManager.getToken()).toBe('loaded-token');
    });
  });
});
