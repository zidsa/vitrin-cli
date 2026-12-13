/**
 * The partners dashboard: where `vitrin login` signs the CLI in and partners
 * complete a theme's listing. VITRIN_PARTNER_URL overrides it on a developer's
 * machine.
 */
export const DEFAULT_PARTNER_URL = 'https://partners.zid.sa';

export const partnerDashboardUrl = (): string =>
  process.env.VITRIN_PARTNER_URL || DEFAULT_PARTNER_URL;
