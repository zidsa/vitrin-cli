import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import axios from 'axios';

// api.ts builds its singleton at import, so create() needs a client by default.
jest.mock('axios', () => ({
  __esModule: true,
  default: {
    create: jest.fn(() => ({
      interceptors: { request: { use: jest.fn() }, response: { use: jest.fn() } },
      defaults: { headers: {} },
    })),
  },
}));
// auth and logger pull in ESM-only packages (open, chalk), and getVersion uses
// import.meta, none of which this Jest setup can load.
jest.mock('../../../src/utils/getVersion', () => ({
  getVersion: () => '9.9.9',
}));
jest.mock('../../../src/core/auth', () => ({
  __esModule: true,
  default: {
    getToken: jest.fn(),
    validateToken: jest.fn(),
    clearToken: jest.fn(),
    login: jest.fn(),
  },
}));
jest.mock('../../../src/utils/logger', () => ({
  __esModule: true,
  default: {
    debug: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
    info: jest.fn(),
    success: jest.fn(),
  },
}));

import { ApiError, ApiService } from '../../../src/core/api';

const mockedAxios = axios as jest.Mocked<typeof axios>;

type ErrorHandler = (error: unknown) => Promise<unknown>;

const LISTING_ISSUES = {
  'short_description.en': ['This field is required.'],
  'short_description.ar': ['This field is required.'],
  'meta.image': ['Add a cover image.'],
  'meta.extra_images': ['Add at least one gallery image.'],
};

const REVIEW_LOCK =
  'This version is waiting for review. Withdraw the review request to change it, then submit it again.';

describe('ApiService review-flow errors', () => {
  let apiService: ApiService;
  let client: { post: jest.Mock; patch: jest.Mock; get: jest.Mock };
  let onResponseError: ErrorHandler;

  const httpError = (status: number, data: unknown) =>
    onResponseError({ response: { status, data }, config: {} });

  beforeEach(() => {
    delete process.env.VITRIN_PARTNER_URL;
    const responseUse = jest.fn();
    client = { post: jest.fn(), patch: jest.fn(), get: jest.fn() };
    mockedAxios.create = jest.fn().mockReturnValue({
      ...client,
      interceptors: { request: { use: jest.fn() }, response: { use: responseUse } },
      defaults: { headers: {} },
    }) as any;
    apiService = new ApiService();
    onResponseError = responseUse.mock.calls[0]![1] as ErrorHandler;
  });

  it('sends the CLI version in the User-Agent', () => {
    expect(mockedAxios.create).toHaveBeenLastCalledWith(
      expect.objectContaining({
        headers: expect.objectContaining({ 'User-Agent': 'vitrin-cli/9.9.9' }),
      })
    );
  });

  it('lists every field and message of a 400 body', async () => {
    const error = await httpError(400, LISTING_ISSUES).catch(e => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(400);
    expect(error.data).toEqual(LISTING_ISSUES);
    expect(error.message).toBe(
      [
        'short_description.en: This field is required.',
        'short_description.ar: This field is required.',
        'meta.image: Add a cover image.',
        'meta.extra_images: Add at least one gallery image.',
      ].join('\n')
    );
  });

  it('keeps a plain error string as it is', async () => {
    await expect(
      httpError(400, { error: 'Invalid transition from draft to approved' })
    ).rejects.toThrow(/^Invalid transition from draft to approved$/);
  });

  it('tells the partner how to withdraw a version waiting for review', async () => {
    await expect(httpError(403, { detail: REVIEW_LOCK })).rejects.toThrow(
      `Access denied: ${REVIEW_LOCK} Run \`vitrin status --target draft\` to withdraw the review request.`
    );
  });

  it('adds no withdraw hint to other 403s', async () => {
    const error = await httpError(403, {
      detail: 'Only Zid staff can publish a theme version.',
    }).catch(e => e);

    expect(error.message).toBe(
      'Access denied: Only Zid staff can publish a theme version.'
    );
  });

  describe('updateThemeVersionStatus', () => {
    it('explains an incomplete listing on submission', async () => {
      client.post.mockImplementation(() => httpError(400, LISTING_ISSUES));

      const error = await apiService
        .updateThemeVersionStatus('t-1', 'v-1', 'pending_review')
        .catch(e => e);

      expect(client.post).toHaveBeenCalledWith(
        '/v2/themes/t-1/versions/v-1/status/',
        { status: 'pending_review' }
      );
      expect(error).toBeInstanceOf(ApiError);
      expect(error.message).toBe(
        [
          'The theme listing is incomplete:',
          '  • short_description.en: This field is required.',
          '  • short_description.ar: This field is required.',
          '  • meta.image: Add a cover image.',
          '  • meta.extra_images: Add at least one gallery image.',
          'Complete the theme listing on the partners dashboard (https://partners.zid.sa), ' +
            'then submit again. The CLI cannot set the short description or images.',
        ].join('\n')
      );
    });

    it('passes other submission errors through unchanged', async () => {
      client.post.mockImplementation(() =>
        httpError(400, { error: 'Invalid transition from archived to pending_review' })
      );

      await expect(
        apiService.updateThemeVersionStatus('t-1', 'v-1', 'pending_review')
      ).rejects.toThrow(/^Invalid transition from archived to pending_review$/);
    });

    it('shows the publish refusal as the API words it', async () => {
      client.post.mockImplementation(() =>
        httpError(403, { detail: 'Only Zid staff can publish a theme version.' })
      );

      await expect(
        apiService.updateThemeVersionStatus('t-1', 'v-1', 'published')
      ).rejects.toThrow(
        /^Access denied: Only Zid staff can publish a theme version\.$/
      );
    });
  });
});
