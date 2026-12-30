import { Command } from 'commander';
import { resolve, basename } from 'path';
import logger from '../utils/logger.js';
import buildService from '../utils/build.js';
import { ThemeManager } from '../core/theme.js';
import type { BuildOptions } from '../types/index.js';
import { themeTypeLabel, themeTypeLabelLower } from '../utils/themeType.js';

const buildCommand = new Command('build')
  .description('Build a theme, NGO theme or product landing page package')
  .argument(
    '[path]',
    'Path to theme, NGO theme or product landing page directory',
    '.'
  )
  .option('-n, --name <name>', 'Name for the build output')
  .option('-o, --output <path>', 'Output directory for the build')
  .option('-c, --compression <level>', 'Compression level (0-9)', '9')
  .option('-e, --exclude <patterns...>', 'Exclude patterns')
  .option(
    '--validate',
    'Validate theme, NGO theme or product landing page structure before building'
  )
  .action(async (themePath: string, options) => {
    try {
      const resolvedPath = resolve(themePath);
      const buildName =
        (options.name as string | undefined) || basename(resolvedPath);
      const { type } = await new ThemeManager(resolvedPath).getConfig();
      const projectLabel = themeTypeLabel(type);
      const projectLabelLower = themeTypeLabelLower(type);

      logger.info(`Building ${projectLabelLower}: ${buildName}`);
      logger.info(`Source path: ${resolvedPath}`);

      if (options.validate) {
        logger.loading(`Validating ${projectLabelLower} structure...`);
        const isValid = await buildService.validateThemeStructure(
          resolvedPath,
          type
        );
        if (!isValid) {
          logger.error(`${projectLabel} validation failed`);
          process.exit(1);
        }
        logger.success(`${projectLabel} structure is valid`);
      }

      logger.loading(`Compiling ${projectLabelLower} assets...`);
      const assetResult = await buildService.runAssetBuild(resolvedPath, line =>
        logger.info(`  ${line}`)
      );
      if (!assetResult.ran) {
        logger.info(`Asset build skipped: ${assetResult.reason}`);
      } else {
        logger.success(`Assets built with ${assetResult.installer}`);
      }

      logger.loading('Cleaning .DS_Store files...');
      await buildService.removeDSStore(resolvedPath);

      const buildOptions: BuildOptions = {
        name: buildName,
        path: resolvedPath,
        output: options.output,
        compression: parseInt(options.compression as string),
        exclude: options.exclude,
        useTemp: false,
      };

      const outputPath = await buildService.zipTheme(
        buildName,
        resolvedPath,
        buildOptions
      );
      logger.success(`${projectLabel} build completed: ${outputPath}`);
    } catch (error) {
      logger.error('Build failed:', error as Error);
      process.exit(1);
    }
  });

buildCommand.addHelpText(
  'after',
  `
Examples:
  $ vitrin build                          Build current directory
  $ vitrin build ./my-theme              Build specific theme
  $ vitrin build ./my-landing --validate Build and validate a product landing page
  $ vitrin build --name my-theme         Build with custom name
  $ vitrin build --validate              Validate before building
  $ vitrin build --exclude "*.log" "tmp/*"  Exclude specific patterns
`
);

export default buildCommand;
