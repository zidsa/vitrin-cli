import { Command } from 'commander';
import inquirer from 'inquirer';
import chalk from 'chalk';
import logger from '../utils/logger.js';
import auth from '../core/auth.js';
import api from '../core/api.js';
import { ThemeManager } from '../core/theme.js';
import {
  ALLOWED_STATUS_TRANSITIONS,
  STATUS_LABELS,
  THEME_VERSION_STATUSES,
  getPartnerAllowedTransitions,
  isThemeVersionStatus,
  TESTING_NOTICE,
  rejectionLines,
  testErrorLines,
  type ThemeTestError,
  type ThemeVersionRejection,
  type ThemeVersionStatus,
} from '../core/themeStatus.js';

interface StatusOptions {
  theme?: string;
  version?: string;
  target?: string;
  yes?: boolean;
}

const dimCurrent = (s: string): string => chalk.bold(s);

async function resolveThemeId(options: StatusOptions): Promise<string> {
  if (options.theme) return options.theme;

  const config = await new ThemeManager(process.cwd()).getConfig();
  if (config.id) return config.id;

  throw new Error(
    'No theme found. Run inside a linked theme directory or pass --theme <id>.'
  );
}

interface ResolvedVersion {
  id: string;
  status: ThemeVersionStatus;
  version: string;
  rejection: ThemeVersionRejection | null;
  test_errors: ThemeTestError[] | null;
}

async function resolveVersion(
  themeId: string,
  options: StatusOptions
): Promise<ResolvedVersion> {
  let versionId = options.version;
  if (!versionId) {
    const list = await api.listThemeVersions(themeId, { page_size: 1 });
    const latest = list?.results?.[0];
    if (!latest) {
      throw new Error(
        `Theme ${themeId} has no versions yet. Push a version first.`
      );
    }
    versionId = latest.id as string;
  }

  // Only the single version carries its last rejection and test errors, not
  // the list.
  const v = (await api.getThemeVersion(themeId, versionId)) as ResolvedVersion;
  return {
    id: v.id,
    status: v.status,
    version: v.version,
    rejection: v.rejection ?? null,
    test_errors: v.test_errors ?? null,
  };
}

async function pickTargetStatus(
  current: ThemeVersionStatus,
  preset?: string
): Promise<ThemeVersionStatus> {
  const info = getPartnerAllowedTransitions(current);

  if (info.partnerBlocked) {
    throw new Error(info.reason ?? `No transitions allowed from ${current}.`);
  }

  if (info.allowed.length === 0) {
    throw new Error(
      `No transitions allowed from "${STATUS_LABELS[current]}" (terminal state).`
    );
  }

  if (preset) {
    if (!isThemeVersionStatus(preset)) {
      throw new Error(
        `Unknown status "${preset}". Valid: ${THEME_VERSION_STATUSES.join(', ')}.`
      );
    }
    if (!info.allowed.includes(preset)) {
      throw new Error(
        `Transition ${current} → ${preset} is not allowed for partners. Allowed: ${info.allowed.join(', ') || '(none)'}`
      );
    }
    return preset;
  }

  const { target } = await inquirer.prompt<{ target: ThemeVersionStatus }>([
    {
      type: 'list',
      name: 'target',
      message: `Current status: ${STATUS_LABELS[current]}. Move to:`,
      choices: info.allowed.map(s => ({
        name: `${STATUS_LABELS[s]} (${s})`,
        value: s,
      })),
    },
  ]);
  return target;
}

const statusCommand = new Command('status')
  .description('View or change a theme version status')
  .option('-t, --theme <id>', 'Theme ID (defaults to linked theme in cwd)')
  .option('-v, --version <id>', 'Version ID (defaults to latest version)')
  .option(
    '-s, --target <status>',
    `Target status (${THEME_VERSION_STATUSES.join('|')})`
  )
  .option('-y, --yes', 'Skip confirmation prompt')
  .action(async (options: StatusOptions) => {
    try {
      await auth.requireAuth();

      const themeId = await resolveThemeId(options);
      const version = await resolveVersion(themeId, options);

      const info = getPartnerAllowedTransitions(version.status);

      logger.info(
        `Theme ${chalk.cyan(themeId)} · version ${chalk.cyan(version.version)} (${chalk.dim(version.id)})`
      );
      logger.info(
        `Current status: ${chalk.bold(STATUS_LABELS[version.status])} (${version.status})`
      );
      for (const line of rejectionLines(version.rejection)) {
        logger.warn(line);
      }
      for (const line of testErrorLines(version.test_errors)) {
        logger.warn(line);
      }

      if (info.partnerBlocked) {
        logger.warn(info.reason ?? 'No transitions allowed.');
        logger.info(
          `Backend table: ${dimCurrent(version.status)} → ${(ALLOWED_STATUS_TRANSITIONS[version.status] ?? []).join(', ') || '(none)'} (admin only)`
        );
        return;
      }

      logger.info(
        `Allowed transitions: ${info.allowed.length > 0 ? info.allowed.map(s => chalk.green(s)).join(', ') : chalk.dim('(none)')}`
      );

      if (info.allowed.length === 0 && !options.target) {
        logger.info(
          `${STATUS_LABELS[version.status]} is a terminal state for partners.`
        );
        return;
      }

      const target = await pickTargetStatus(version.status, options.target);

      if (!options.yes) {
        const { confirm } = await inquirer.prompt<{ confirm: boolean }>([
          {
            type: 'confirm',
            name: 'confirm',
            message: `Change status: ${STATUS_LABELS[version.status]} → ${STATUS_LABELS[target]}?`,
            default: false,
          },
        ]);
        if (!confirm) {
          logger.info('Cancelled.');
          return;
        }
      }

      logger.loading('Updating status...');
      const updated = (await api.updateThemeVersionStatus(
        themeId,
        version.id,
        target
      )) as { status: string };

      logger.success(
        `✅ Status updated: ${STATUS_LABELS[version.status]} → ${STATUS_LABELS[updated.status as ThemeVersionStatus] ?? updated.status}`
      );
      if (updated.status === 'testing') {
        logger.info(TESTING_NOTICE);
      }
    } catch (error) {
      logger.error('Status change failed:', error as Error);
      process.exit(1);
    }
  });

statusCommand.addHelpText(
  'after',
  `
Statuses:
  draft, testing, pending_review, in_review, approved, rejected,
  published, deprecated, archived

Partner-allowed transitions (Zid makes the others):
  draft           → pending_review, archived
  testing         → draft        (withdraw the submission)
  pending_review  → draft        (withdraw the review request)
  in_review       → draft        (withdraw the review request)
  approved        → archived
  rejected        → draft, archived
  published       → deprecated
  archived        → draft

Submitting a draft (--target pending_review) runs Zid's theme test first, while
the version is in testing. A failed test sends it back to draft, and
\`vitrin status\` lists the files to fix. An update that passes is published,
unless Zid reviews the theme by hand; a new theme waits for Zid staff to
review, approve and publish it. Partners cannot change the status of a
deprecated version. The CLI shows the allowed targets for the current state
and validates the transition before calling the API.

Before you submit, complete the theme listing on the partners dashboard: name,
short description and description in Arabic and English, a cover image, at
least one gallery image and a support email.

Examples:
  $ vitrin status                              # interactive: shows current + allowed
  $ vitrin status --target pending_review      # submit the latest draft
  $ vitrin status --target draft               # withdraw the review request
  $ vitrin status -v <version-id> -s archived  # archive a specific version
`
);

export default statusCommand;
