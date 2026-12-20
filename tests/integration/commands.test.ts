import { describe, it, expect, beforeAll, afterAll } from '@jest/globals';
import { execFileSync, spawn, spawnSync } from 'child_process';
import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import {
  closeSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  writeFileSync,
} from 'fs';
import { delimiter, join } from 'path';
import { TEST_DIR } from '../setup';

// Every command but login, logout, help and version starts with a login: it
// opens the browser and waits for the partner to sign in, or uses the saved
// token against the live API. So the others run here only against a stub API
// on localhost, with a temporary home folder, never the developer's saved
// login.
describe('CLI Commands Integration', () => {
  const cliPath = join(__dirname, '../../dist/cli.js');

  const vitrin = (args: string[], env: NodeJS.ProcessEnv = {}) =>
    execFileSync('node', [cliPath, ...args], {
      encoding: 'utf-8',
      env: { ...process.env, HOME: TEST_DIR, USERPROFILE: TEST_DIR, ...env },
    });

  describe('vitrin --help', () => {
    it('should display help information', () => {
      const output = vitrin(['--help']);

      expect(output).toContain('Modern CLI for Zid theme development');
      expect(output).toContain('Commands:');
      expect(output).toContain('build');
      expect(output).toContain('preview');
      expect(output).toContain('login');
    });
  });

  describe('vitrin --version', () => {
    it('should display version number', () => {
      expect(vitrin(['--version'])).toMatch(/\d+\.\d+\.\d+/);
    });
  });

  describe('vitrin version', () => {
    const pkg = JSON.parse(
      readFileSync(join(__dirname, '../../package.json'), 'utf-8')
    ) as { name: string; version: string };

    it('should print the package name and version', () => {
      expect(vitrin(['version'])).toContain(`${pkg.name} v${pkg.version}`);
    });

    it('should print the version as JSON with --json', () => {
      expect(vitrin(['version', '--json'])).toContain(
        `"version": "${pkg.version}"`
      );
    });
  });

  // A stub npm on the PATH plays the registry, so these run offline.
  describe('update notice', () => {
    const runWithPublished = (published: string) => {
      const bin = mkdtempSync(join(TEST_DIR, 'bin-'));
      writeFileSync(join(bin, 'npm'), `#!/bin/sh\necho ${published}\n`, {
        mode: 0o755,
      });
      return spawnSync('node', [cliPath, '--version'], {
        encoding: 'utf-8',
        env: {
          ...process.env,
          HOME: TEST_DIR,
          USERPROFILE: TEST_DIR,
          PATH: `${bin}${delimiter}${process.env.PATH}`,
        },
      });
    };

    it('should go to stderr when a newer version is published', () => {
      const { stdout, stderr } = runWithPublished('99.0.0');

      expect(stderr).toContain('Update available');
      expect(stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/);
    });

    it('should not show when the published version is older', () => {
      const { stdout, stderr } = runWithPublished('0.0.1');

      expect(stdout + stderr).not.toContain('Update available');
    });
  });

  describe('Environment Variables', () => {
    it('should respect LOG_LEVEL environment variable', () => {
      expect(vitrin(['--help'], { LOG_LEVEL: 'debug' })).toContain('Commands:');
    });
  });

  // `vitrin status` against a stub API that answers like extension-backend.
  describe('vitrin status', () => {
    const themeId = 'theme-1';
    const versionId = 'version-1';
    const version = { id: versionId, status: 'rejected', version: '1.0.1' };
    const routes: Record<string, unknown> = {
      // The token check every command but login runs first.
      '/v1/market/partner': { id: 1 },
      [`/v2/themes/${themeId}/versions/?page_size=1`]: { results: [version] },
      [`/v2/themes/${themeId}/versions/${versionId}/`]: {
        ...version,
        rejection: {
          reason: 'The cover image is a placeholder.',
          failed_areas: ['listing', 'code'],
          failed_checks: {
            listing: 'Use a real screenshot.',
            code: 'Remove the stray comment.',
          },
          rejected_at: '2026-12-13T12:18:08.429679Z',
        },
      },
      // A version Zid is testing.
      '/v2/themes/theme-2/versions/?page_size=1': {
        results: [{ id: 'version-2', status: 'testing', version: '1.0.2' }],
      },
      '/v2/themes/theme-2/versions/version-2/': {
        id: 'version-2',
        status: 'testing',
        version: '1.0.2',
        rejection: null,
        test_errors: null,
      },
      // A draft whose last test failed, submitted again.
      '/v2/themes/theme-3/versions/?page_size=1': {
        results: [{ id: 'version-3', status: 'draft', version: '1.0.3' }],
      },
      '/v2/themes/theme-3/versions/version-3/': {
        id: 'version-3',
        status: 'draft',
        version: '1.0.3',
        rejection: null,
        test_errors: [
          {
            file: 'templates/product.jinja',
            missing: false,
            message: "'price' is not defined",
          },
          { file: 'templates/cart.jinja', missing: true, message: null },
        ],
      },
      'POST /v2/themes/theme-3/versions/version-3/status/': {
        id: 'version-3',
        status: 'testing',
        version: '1.0.3',
      },
    };
    let server: Server;
    let apiUrl: string;
    let bin: string;

    beforeAll(async () => {
      server = createServer((req, res) => {
        const url = req.url ?? '';
        const body =
          req.method === 'POST' ? routes[`POST ${url}`] : routes[url];
        res.writeHead(body ? 200 : 404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(body ?? { detail: 'Not found.' }));
      });
      await new Promise<void>(resolve =>
        server.listen(0, '127.0.0.1', resolve)
      );
      apiUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

      mkdirSync(join(TEST_DIR, '.vitrin'), { recursive: true });
      writeFileSync(
        join(TEST_DIR, '.vitrin', 'config.json'),
        JSON.stringify({ access_token: 'test-token' })
      );
      // A stub npm, so the update check stays offline.
      bin = mkdtempSync(join(TEST_DIR, 'bin-'));
      writeFileSync(join(bin, 'npm'), '#!/bin/sh\necho 0.0.1\n', {
        mode: 0o755,
      });
    });

    afterAll(async () => {
      await new Promise(resolve => server.close(resolve));
    });

    // Async, so this process keeps answering the CLI's requests. The output
    // goes to a file: the CLI exits right after it logs an error, and on macOS
    // that cuts off a long output written to a pipe.
    const run = (args: string[]) =>
      new Promise<{ code: number | null; output: string }>(resolve => {
        const logPath = join(mkdtempSync(join(TEST_DIR, 'out-')), 'output');
        const log = openSync(logPath, 'w');
        const child = spawn('node', [cliPath, ...args], {
          env: {
            ...process.env,
            HOME: TEST_DIR,
            USERPROFILE: TEST_DIR,
            PATH: `${bin}${delimiter}${process.env.PATH}`,
            VITRIN_API_URL: apiUrl,
            // Never the real dashboard, should the token check fail.
            VITRIN_PARTNER_URL: apiUrl,
            NO_COLOR: '1',
            // Jest's NODE_ENV=test silences the CLI's logger.
            NODE_ENV: '',
          },
          stdio: ['ignore', log, log],
        });
        child.on('close', code => {
          closeSync(log);
          resolve({ code, output: readFileSync(logPath, 'utf-8') });
        });
      });

    // A rejected version cannot go straight back to review, so each run ends
    // with that refusal and never waits at the status menu.
    const submit = ['status', '-t', themeId, '--target', 'pending_review'];

    it("should show staff's message and each failed area", async () => {
      const { output } = await run(submit);

      expect(output).toContain('Current status: Rejected (rejected)');
      expect(output).toContain(
        'Last rejection (2026-12-13): The cover image is a placeholder.'
      );
      expect(output).toContain('• Listing: Use a real screenshot.');
      expect(output).toContain('• Code: Remove the stray comment.');
    }, 20000);

    it('should report an error without its stack trace', async () => {
      const { code, output } = await run(submit);

      expect(code).toBe(1);
      expect(output).toContain(
        'Transition rejected → pending_review is not allowed for partners'
      );
      expect(output).not.toMatch(/^\s+at /m);
    }, 20000);

    it('should add the stack trace with --debug', async () => {
      const { output } = await run(['--debug', ...submit]);

      expect(output).toMatch(/^\s+at /m);
    }, 20000);

    it('should only let a version in testing be withdrawn', async () => {
      const { code, output } = await run([
        'status',
        '-t',
        'theme-2',
        '--target',
        'archived',
      ]);

      expect(code).toBe(1);
      expect(output).toContain('Current status: Testing (testing)');
      expect(output).toContain(
        'Transition testing → archived is not allowed for partners. Allowed: draft'
      );
    }, 20000);

    it('should list the files the last test failed on, then submit', async () => {
      const { code, output } = await run([
        'status',
        '-t',
        'theme-3',
        '--target',
        'pending_review',
        '-y',
      ]);

      expect(code).toBe(0);
      expect(output).toContain(
        'The last theme test failed. Fix these files, then submit again:'
      );
      expect(output).toContain(
        "• templates/product.jinja: 'price' is not defined"
      );
      expect(output).toContain('• templates/cart.jinja: the file is missing');
      expect(output).toContain('Status updated: Draft → Testing');
      expect(output).toContain('Zid is testing this version.');
    }, 20000);
  });
});
