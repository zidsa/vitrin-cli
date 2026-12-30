import { Command, Option } from 'commander';
import logger from '../utils/logger.js';
import { THEME_TYPES, type ThemeType } from '../types/index.js';
import {
  createThemeFromTemplate,
  registerExistingTheme,
  TEMPLATE_REPO_URL,
} from '../utils/createTheme.js';
import { themeTypeLabel, themeTypeLabelLower } from '../utils/themeType.js';

const newCommand = new Command('new')
  .description('Create a theme or register an existing project')
  .argument(
    '<theme-name>',
    'Theme, NGO theme or product landing page name (lowercase, hyphens)'
  )
  .option('-d, --directory <dir>', 'Target directory for the new theme')
  .option(
    '-e, --from-existing <path>',
    'Use an existing local directory instead of cloning the template'
  )
  .option('--no-git', 'Skip git initialization (only when cloning template)')
  .addOption(
    new Option(
      '-t, --type <type>',
      'Project type: theme, product_landing_page or ngo'
    ).choices([...THEME_TYPES])
  )
  .addOption(
    new Option(
      '--landing',
      'Register a product landing page (layout.jinja + templates/landing.jinja)'
    ).conflicts('type')
  )
  .action(async (themeName: string, options) => {
    const type: ThemeType | undefined =
      (options.type as ThemeType | undefined) ??
      (options.landing ? 'product_landing_page' : undefined);
    const projectLabel = themeTypeLabel(type);
    const projectLabelLower = themeTypeLabelLower(type);
    try {
      if (options.fromExisting) {
        logger.info(`Registering existing ${projectLabelLower}: ${themeName}`);
        logger.info(`Source directory: ${options.fromExisting}`);

        const resolvedPath = await registerExistingTheme({
          themeName,
          existingPath: options.fromExisting,
          type,
          onProgress: msg => logger.loading(msg),
        });

        logger.success(
          `✅ ${projectLabel} "${themeName}" registered at ${resolvedPath}`
        );
        logger.info(`Saved to local .vitrin/theme.json and global registry.`);
        logger.info(`\nNext steps:`);
        logger.info(`  cd ${resolvedPath}`);
        logger.info(`  vitrin build --validate`);
        logger.info(`  vitrin push`);
        return;
      }

      const targetDir = options.directory || themeName;

      logger.info(`Creating new ${projectLabelLower}: ${themeName}`);
      logger.info(`Target directory: ${targetDir}`);
      logger.info(`Template will be cloned from: ${TEMPLATE_REPO_URL}`);

      const resolvedPath = await createThemeFromTemplate({
        themeName,
        targetDir,
        skipGit: !options.git,
        type,
        onProgress: msg => logger.loading(msg),
      });

      logger.success(`✅ Theme "${themeName}" created successfully!`);
      logger.info(`Path: ${resolvedPath}`);
      logger.info(`Saved to local .vitrin/theme.json and global registry.`);
      logger.info(`\nNext steps:`);
      logger.info(`  cd ${targetDir}`);
      logger.info(`  vitrin push  # Push to Zid`);
    } catch (error) {
      logger.error(`Failed to create ${projectLabelLower}:`, error as Error);
      process.exit(1);
    }
  });

newCommand.addHelpText(
  'after',
  `
Examples:
  $ vitrin new my-theme                          Clone the default template
  $ vitrin new my-theme --directory ./themes/x   Clone into a specific directory
  $ vitrin new my-theme --no-git                 Clone without git initialization
  $ vitrin new my-theme --from-existing ./src    Register an existing directory
  $ vitrin new my-page --landing --from-existing ./src
                                                 Register a product landing page
  $ vitrin new my-ngo --type ngo --from-existing ./src
                                                 Register an NGO theme

Notes:
  Cloning fetches the official template from:
    ${TEMPLATE_REPO_URL}
  An internet connection is required when using the default template.

  --from-existing skips the clone and writes a .vitrin/theme.json into the
  directory you specify so you can build/push it without restructuring.

  In both cases, the absolute path is recorded in ~/.vitrin/themes.json so the
  theme is tracked even before you push to Zid.
`
);

export default newCommand;
