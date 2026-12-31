import { describe, it, expect } from '@jest/globals';
import {
  CHANGELOG_EDITABLE_STATUSES,
  THEME_VERSION_STATUSES,
  getPartnerAllowedTransitions,
  hasListingIssues,
  rejectionLines,
  submitForReviewSteps,
  testErrorLines,
} from '../../../src/core/themeStatus';

describe('getPartnerAllowedTransitions', () => {
  it('never lets a partner publish, approve or reject a version', () => {
    for (const status of THEME_VERSION_STATUSES) {
      const { allowed } = getPartnerAllowedTransitions(status);
      expect(allowed).not.toContain('published');
      expect(allowed).not.toContain('approved');
      expect(allowed).not.toContain('rejected');
    }
  });

  it('leaves an approved version only to be archived', () => {
    expect(getPartnerAllowedTransitions('approved').allowed).toEqual([
      'archived',
    ]);
  });

  it.each(['testing', 'pending_review', 'in_review'] as const)(
    'lets a partner withdraw a %s version back to draft',
    status => {
      const info = getPartnerAllowedTransitions(status);
      expect(info.partnerBlocked).toBe(false);
      expect(info.allowed).toEqual(['draft']);
    }
  );

  it('blocks every change to a deprecated version', () => {
    const info = getPartnerAllowedTransitions('deprecated');
    expect(info.partnerBlocked).toBe(true);
    expect(info.allowed).toEqual([]);
  });

  it('lets a draft be submitted or archived', () => {
    expect(getPartnerAllowedTransitions('draft').allowed).toEqual([
      'pending_review',
      'archived',
    ]);
  });
});

describe('CHANGELOG_EDITABLE_STATUSES', () => {
  it('offers a changelog edit on draft and rejected versions only', () => {
    expect(CHANGELOG_EDITABLE_STATUSES).toEqual(['draft', 'rejected']);
  });
});

describe('hasListingIssues', () => {
  it.each([
    { 'short_description.en': ['This field is required.'] },
    { 'name.ar': ['This field is required.'] },
    { 'description.en': ['This field is required.'] },
    { 'meta.image': ['Add a cover image.'] },
  ])('recognises the listing field in %j', data => {
    expect(hasListingIssues(data)).toBe(true);
  });

  it.each([
    { error: 'Invalid transition from draft to pending_review' },
    { detail: 'Only Zid staff can publish a theme version.' },
    { version: ['A version with this number already exists.'] },
    null,
    'Bad request',
  ])('ignores %j', data => {
    expect(hasListingIssues(data)).toBe(false);
  });
});

describe('submitForReviewSteps', () => {
  it('submits a draft for review', () => {
    expect(submitForReviewSteps('v-1', 'draft')).toEqual([
      'vitrin status -v v-1 --target pending_review',
    ]);
  });

  it('moves a rejected version back to draft before submitting it', () => {
    expect(submitForReviewSteps('v-1', 'rejected')).toEqual([
      'vitrin status -v v-1 --target draft',
      'vitrin status -v v-1 --target pending_review',
    ]);
  });

  it('treats a version without a status as a draft', () => {
    expect(submitForReviewSteps('v-1', undefined)).toEqual([
      'vitrin status -v v-1 --target pending_review',
    ]);
  });

  it('needs no step for a version that is already live', () => {
    expect(submitForReviewSteps('v-1', 'published')).toEqual([]);
  });

  it('names the theme when given one', () => {
    expect(submitForReviewSteps('v-1', 'draft', 't-1')).toEqual([
      'vitrin status -t t-1 -v v-1 --target pending_review',
    ]);
  });
});

describe('rejectionLines', () => {
  const rejection = {
    reason: 'The cover image is a placeholder.',
    failed_areas: ['listing', 'code'],
    failed_checks: {
      listing: 'Use a real screenshot.',
      code: 'Remove the stray comment.',
    },
    rejected_at: '2026-12-13T12:18:08.429679Z',
  };

  it('shows nothing for a version that was never rejected', () => {
    expect(rejectionLines(null)).toEqual([]);
    expect(rejectionLines(undefined)).toEqual([]);
  });

  it("gives staff's message, then each failed area with its comment", () => {
    expect(rejectionLines(rejection)).toEqual([
      'Last rejection (2026-12-13): The cover image is a placeholder.',
      '  • Listing: Use a real screenshot.',
      '  • Code: Remove the stray comment.',
    ]);
  });

  it('names an area it does not know as the API does, and one without a comment alone', () => {
    expect(
      rejectionLines({
        ...rejection,
        failed_areas: ['assets', 'scripts'],
        failed_checks: { assets: 'Compress the images.' },
      })
    ).toEqual([
      'Last rejection (2026-12-13): The cover image is a placeholder.',
      '  • assets: Compress the images.',
      '  • Scripts',
    ]);
  });
});

describe('testErrorLines', () => {
  it('shows nothing for a version whose last test did not fail', () => {
    expect(testErrorLines(null)).toEqual([]);
    expect(testErrorLines(undefined)).toEqual([]);
  });

  it('lists each failing file with why it failed', () => {
    expect(
      testErrorLines([
        {
          file: 'templates/product.jinja',
          missing: false,
          message: "'price' is not defined",
        },
        { file: 'templates/cart.jinja', missing: true, message: null },
        { file: 'templates/home.jinja', missing: false, message: null },
      ])
    ).toEqual([
      'The last theme test failed. Fix these files, then submit again:',
      "  • templates/product.jinja: 'price' is not defined",
      '  • templates/cart.jinja: the file is missing',
      '  • templates/home.jinja: failed the check',
    ]);
  });
});
