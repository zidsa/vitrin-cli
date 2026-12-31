import type { ThemeType } from '../types/index.js';

export function themeTypeLabel(type?: ThemeType): string {
  switch (type) {
    case 'product_landing_page':
      return 'Product Landing Page';
    case 'ngo':
      return 'NGO Theme';
    default:
      return 'Theme';
  }
}

export function themeTypeLabelLower(type?: ThemeType): string {
  switch (type) {
    case 'product_landing_page':
      return 'product landing page';
    case 'ngo':
      return 'NGO theme';
    default:
      return 'theme';
  }
}
