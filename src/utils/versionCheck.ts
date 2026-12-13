import { execSync } from 'child_process';
import chalk from 'chalk';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { isNewerSemVer } from './version.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

export function checkForUpdates(): void {
  try {
    const packagePath = join(__dirname, '../../package.json');
    const currentVersion = (
      JSON.parse(readFileSync(packagePath, 'utf8')) as { version: string }
    ).version;

    const latestVersion = execSync('npm view @zidsa/vitrin-cli version', {
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'ignore'],
    }).trim();

    // stderr, so it never mixes into output a script reads, such as --json.
    if (isNewerSemVer(latestVersion, currentVersion)) {
      console.error(chalk.yellow.bold('\n📦 Update available!'));
      console.error(chalk.yellow(`Current version: ${currentVersion}`));
      console.error(chalk.yellow(`Latest version: ${latestVersion}`));
      console.error(chalk.cyan('Run: npm update -g @zidsa/vitrin-cli\n'));
    }
  } catch {
    // Silently ignore errors (offline, npm issues, etc.)
  }
}
