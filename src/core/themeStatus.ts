export const THEME_VERSION_STATUSES = [
  'draft',
  'pending_review',
  'in_review',
  'approved',
  'rejected',
  'published',
  'deprecated',
  'archived',
] as const;

export type ThemeVersionStatus = (typeof THEME_VERSION_STATUSES)[number];

export const STATUS_LABELS: Record<ThemeVersionStatus, string> = {
  draft: 'Draft',
  pending_review: 'Pending Review',
  in_review: 'In Review',
  approved: 'Approved',
  rejected: 'Rejected',
  published: 'Published',
  deprecated: 'Deprecated',
  archived: 'Archived',
};

export const ALLOWED_STATUS_TRANSITIONS: Record<
  ThemeVersionStatus,
  ThemeVersionStatus[]
> = {
  draft: ['pending_review', 'archived'],
  pending_review: ['draft', 'in_review'],
  in_review: ['draft', 'approved', 'rejected'],
  approved: ['published', 'rejected', 'archived'],
  rejected: ['draft', 'archived'],
  published: ['deprecated'],
  deprecated: [],
  archived: ['draft'],
};

export const PARTNER_BLOCKED_FROM_STATUSES: ThemeVersionStatus[] = [
  'deprecated',
];

// Zid staff review, approve, reject and publish versions.
export const PARTNER_BLOCKED_TARGET_STATUSES: ThemeVersionStatus[] = [
  'in_review',
  'approved',
  'rejected',
  'published',
];

// The API refuses a changelog edit on any other status: the version is frozen
// or waiting for review.
export const CHANGELOG_EDITABLE_STATUSES: ThemeVersionStatus[] = [
  'draft',
  'rejected',
];

export const DRAFT_UPLOAD_NOTICE =
  'This upload is a draft. Stores keep the published version until you ' +
  'submit this one for review and Zid staff approve and publish it.';

export const REVIEW_LOCK_HINT =
  'Run `vitrin status --target draft` to withdraw the review request.';

const partnerDashboardUrl = (): string =>
  process.env.VITRIN_PARTNER_URL || 'https://partner.zid.sa';

export const listingIncompleteHint = (): string =>
  `Complete the theme listing on the partners dashboard (${partnerDashboardUrl()}), ` +
  'then submit again. The CLI cannot set the short description or images.';

/** Whether a 400 body names listing fields, e.g. `short_description.en` or `meta.image`. */
export function hasListingIssues(data: unknown): boolean {
  return (
    typeof data === 'object' &&
    data !== null &&
    Object.keys(data).some(key =>
      /^(name|short_description|description|meta)\./.test(key)
    )
  );
}

/**
 * The commands that send an uploaded version to review. A rejected version
 * goes back to draft first; a published one (Zid's own themes ship in place)
 * needs none. Pass the theme id when the command may run outside the theme's
 * directory.
 */
export function submitForReviewSteps(
  versionId: string,
  status: string | undefined,
  themeId?: string
): string[] {
  if (status === 'published') return [];
  const command = (target: ThemeVersionStatus): string =>
    `vitrin status ${themeId ? `-t ${themeId} ` : ''}-v ${versionId} --target ${target}`;
  return status === 'rejected'
    ? [command('draft'), command('pending_review')]
    : [command('pending_review')];
}

/** A version's last rejection, as the API sends it until the version is next approved. */
export interface ThemeVersionRejection {
  reason: string;
  failed_areas: string[];
  failed_checks: Record<string, string>;
  rejected_at: string;
}

const REVIEW_AREA_LABELS: Record<string, string> = {
  listing: 'Listing',
  pricing: 'Pricing',
  configuration: 'Configuration',
  code: 'Code',
  scripts: 'Scripts',
};

/** Why Zid staff rejected a version: their message, then each failed area. */
export function rejectionLines(
  rejection: ThemeVersionRejection | null | undefined
): string[] {
  if (!rejection) return [];
  const lines = [
    `Last rejection (${rejection.rejected_at.slice(0, 10)}): ${rejection.reason}`,
  ];
  for (const area of rejection.failed_areas) {
    const comment = rejection.failed_checks[area];
    lines.push(
      `  • ${REVIEW_AREA_LABELS[area] ?? area}${comment ? `: ${comment}` : ''}`
    );
  }
  return lines;
}

export interface PartnerTransitionInfo {
  current: ThemeVersionStatus;
  allowed: ThemeVersionStatus[];
  partnerBlocked: boolean;
  reason?: string;
}

export function getPartnerAllowedTransitions(
  current: ThemeVersionStatus
): PartnerTransitionInfo {
  if (PARTNER_BLOCKED_FROM_STATUSES.includes(current)) {
    return {
      current,
      allowed: [],
      partnerBlocked: true,
      reason: `Partners cannot change the status of a version that is ${STATUS_LABELS[current].toLowerCase()}.`,
    };
  }
  const fromTable = ALLOWED_STATUS_TRANSITIONS[current];
  return {
    current,
    allowed: fromTable.filter(
      s => !PARTNER_BLOCKED_TARGET_STATUSES.includes(s)
    ),
    partnerBlocked: false,
  };
}

export function isThemeVersionStatus(s: string): s is ThemeVersionStatus {
  return (THEME_VERSION_STATUSES as readonly string[]).includes(s);
}
