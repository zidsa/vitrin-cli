import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import axios from 'axios';
import { ApiService } from '../../../src/core/api';
import { mockApiResponse, createMockTheme, createMockVersion } from '../../setup';

// auth and the logger import ESM-only packages (open, chalk), and getVersion
// uses import.meta, none of which this Jest setup can load.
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
    loading: jest.fn(),
    log: jest.fn(),
  },
}));

// api.ts builds its singleton at import, so create() needs a client by default.
jest.mock('axios', () => ({
  __esModule: true,
  default: {
    create: jest.fn(() => ({
      interceptors: {
        request: { use: jest.fn() },
        response: { use: jest.fn() },
      },
      defaults: { headers: {} },
    })),
  },
}));
const mockedAxios = axios as jest.Mocked<typeof axios>;

describe('ApiService', () => {
  let apiService: ApiService;
  let mockAxiosInstance: any;

  beforeEach(() => {
    mockAxiosInstance = {
      get: jest.fn(),
      post: jest.fn(),
      patch: jest.fn(),
      delete: jest.fn(),
      interceptors: {
        request: { use: jest.fn() },
        response: { use: jest.fn() },
      },
      defaults: {
        baseURL: 'https://api.zid.sa',
        headers: {},
      },
    };

    mockedAxios.create = jest.fn().mockReturnValue(mockAxiosInstance);
    apiService = new ApiService();
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  // The base URL is set on every request, so a saved VITRIN_API_URL applies
  // without rebuilding the client.
  describe('base URL', () => {
    const savedApiUrl = process.env.VITRIN_API_URL;

    afterEach(() => {
      if (savedApiUrl === undefined) delete process.env.VITRIN_API_URL;
      else process.env.VITRIN_API_URL = savedApiUrl;
    });

    const baseURLOfNextRequest = async () => {
      const [onRequest] =
        mockAxiosInstance.interceptors.request.use.mock.calls[0];
      const config = await onRequest({ url: '/v2/themes/', headers: {} });
      return config.baseURL;
    };

    it('should use the Zid API when no environment variable is set', async () => {
      delete process.env.VITRIN_API_URL;
      expect(await baseURLOfNextRequest()).toBe('https://api.zid.sa');
    });

    it('should use VITRIN_API_URL when set', async () => {
      process.env.VITRIN_API_URL = 'https://custom-api.zid.sa';
      expect(await baseURLOfNextRequest()).toBe('https://custom-api.zid.sa');
    });
  });

  describe('getThemes', () => {
    it('should fetch themes successfully', async () => {
      const mockThemes = {
        count: 2,
        results: [createMockTheme(), createMockTheme()],
      };

      mockAxiosInstance.get.mockResolvedValue(mockApiResponse(mockThemes));

      const result = await apiService.getThemes();
      
      expect(mockAxiosInstance.get).toHaveBeenCalledWith('/v2/themes/', {
        params: undefined,
      });
      expect(result).toEqual(mockThemes);
    });

    it('should handle API errors', async () => {
      mockAxiosInstance.get.mockRejectedValue(new Error('Network error'));

      await expect(apiService.getThemes()).rejects.toThrow('Network error');
    });
  });

  describe('getAllThemes', () => {
    it('fetches every theme type, NGO themes included', async () => {
      mockAxiosInstance.get.mockImplementation((_url: string, config: any) =>
        Promise.resolve(
          mockApiResponse({
            count: 1,
            results: [{ id: config.params.type ?? 'theme' }],
          })
        )
      );

      const result = await apiService.getAllThemes();

      expect(mockAxiosInstance.get).toHaveBeenCalledWith('/v2/themes/', {
        params: { page_size: 100, type: 'ngo' },
      });
      expect(result.map(theme => theme.id)).toEqual([
        'theme',
        'product_landing_page',
        'ngo',
      ]);
    });
  });

  describe('getLinkableThemes', () => {
    beforeEach(() => {
      mockAxiosInstance.get.mockImplementation((_url: string, config: any) =>
        Promise.resolve(
          mockApiResponse({
            count: 1,
            results: [{ id: config.params.type ?? 'theme' }],
          })
        )
      );
    });

    it('offers themes and NGO themes to a theme project', async () => {
      const result = await apiService.getLinkableThemes('theme');

      expect(result.map(theme => theme.id)).toEqual(['theme', 'ngo']);
    });

    it('offers themes and NGO themes to an NGO project', async () => {
      const result = await apiService.getLinkableThemes('ngo');

      expect(result.map(theme => theme.id)).toEqual(['theme', 'ngo']);
    });

    it('offers only product landing pages to a landing page project', async () => {
      const result = await apiService.getLinkableThemes(
        'product_landing_page'
      );

      expect(result.map(theme => theme.id)).toEqual(['product_landing_page']);
    });
  });

  describe('createTheme', () => {
    it('should create a theme successfully', async () => {
      const themeData = {
        name: { en: 'New Theme' },
        description: { en: 'Theme description' },
        slug: 'new-theme',
      };

      const mockTheme = createMockTheme();
      mockAxiosInstance.post.mockResolvedValue(mockApiResponse(mockTheme));

      const result = await apiService.createTheme(themeData);

      expect(mockAxiosInstance.post).toHaveBeenCalledWith('/v2/themes/', themeData);
      expect(result).toEqual(mockTheme);
    });

    it('sends the ngo theme type in the payload', async () => {
      const themeData = {
        name: { en: 'NGO Theme' },
        description: { en: 'NGO theme description' },
        slug: 'ngo-theme',
        type: 'ngo' as const,
      };

      const mockTheme = createMockTheme();
      mockAxiosInstance.post.mockResolvedValue(mockApiResponse(mockTheme));

      await apiService.createTheme(themeData);

      expect(mockAxiosInstance.post).toHaveBeenCalledWith(
        '/v2/themes/',
        expect.objectContaining({ type: 'ngo' })
      );
    });
  });

  describe('createThemeVersion', () => {
    it('should create a theme version successfully', async () => {
      const themeId = 'theme-123';
      const versionData = {
        version: '1.0.0',
        changelog: { en: 'Initial version' },
      };

      const mockVersion = createMockVersion();
      mockAxiosInstance.post.mockResolvedValue(mockApiResponse(mockVersion));

      const result = await apiService.createThemeVersion(themeId, versionData);

      expect(mockAxiosInstance.post).toHaveBeenCalledWith(
        `/v2/themes/${themeId}/versions/`,
        versionData
      );
      expect(result).toEqual(mockVersion);
    });
  });

  describe('installTheme', () => {
    it('should install a theme on a store', async () => {
      const storeId = '123';
      const themeId = 'theme-456';
      const versionId = 'version-789';

      const mockInstallation = { id: 'install-123', status: 'installed' };
      mockAxiosInstance.post.mockResolvedValue(mockApiResponse(mockInstallation));

      const result = await apiService.installTheme(storeId, themeId, versionId);

      expect(mockAxiosInstance.post).toHaveBeenCalledWith(
        '/v2/stores/themes/install/',
        { theme_id: themeId, version_id: versionId },
        { headers: { 'store-id': storeId } }
      );
      expect(result).toEqual(mockInstallation);
    });
  });
});