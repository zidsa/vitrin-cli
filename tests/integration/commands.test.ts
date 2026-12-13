import { describe, it, expect } from '@jest/globals';
import { execFileSync } from 'child_process';
import { readFileSync } from 'fs';
import { join } from 'path';
import { TEST_DIR } from '../setup';

// Every command but login, logout, help and version starts with a login: it
// opens the browser and waits for the partner to sign in, or uses the saved
// token against the live API. So only those run here, against a temporary
// home folder, never the developer's saved login.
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

  describe('Environment Variables', () => {
    it('should respect LOG_LEVEL environment variable', () => {
      expect(vitrin(['--help'], { LOG_LEVEL: 'debug' })).toContain('Commands:');
    });
  });
});
