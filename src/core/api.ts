import axios, { AxiosInstance, AxiosRequestConfig, AxiosResponse } from 'axios';
import FormData from 'form-data';
import { createReadStream } from 'fs';
import { basename } from 'path';
import logger from '../utils/logger.js';
import { getVersion } from '../utils/getVersion.js';
import auth from './auth.js';
import type {
  Partner,
  ThemesResponse,
  DevStoresResponse,
  ThemeType,
  Theme,
} from '../types/index.js';
import {
  REVIEW_LOCK_HINT,
  hasListingIssues,
  listingIncompleteHint,
  type ThemeVersionStatus,
} from './themeStatus.js';

/** A 4xx response, with its status and body for callers that need more than the message. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly data: unknown
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** DRF field errors, one `field: message` line per field. */
function fieldErrorLines(data: Record<string, unknown>): string[] {
  return Object.entries(data).flatMap(([key, value]) =>
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(message => typeof message === 'string')
      ? [`${key}: ${value.join(' ')}`]
      : []
  );
}

export class ApiService {
  private client: AxiosInstance;

  constructor() {
    this.client = axios.create({
      timeout: 60000,
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': `vitrin-cli/${getVersion()}`,
        'accept-language': 'en',
      },
    });

    this.setupInterceptors();
  }

  private getBaseURL(): string {
    return process.env.VITRIN_API_URL || 'https://api.zid.sa';
  }

  private extractErrorMessage(data: any): string | null {
    if (!data) return null;

    if (typeof data === 'string') {
      return data;
    }

    if (data.message) {
      if (typeof data.message === 'string') {
        return data.message;
      }
      if (data.message.description) {
        return data.message.description;
      }
    }

    if (data.detail) {
      return data.detail;
    }

    if (data.error) {
      if (typeof data.error === 'string') {
        return data.error;
      }
      if (data.error.message) {
        return data.error.message;
      }
    }

    if (data.errors) {
      if (Array.isArray(data.errors) && data.errors.length > 0) {
        return data.errors[0];
      }
      if (typeof data.errors === 'object') {
        const firstError = Object.values(
          data.errors as Record<string, unknown>
        )[0];
        if (Array.isArray(firstError) && firstError.length > 0) {
          return firstError[0];
        }
        return String(firstError);
      }
    }

    if (data.non_field_errors) {
      if (
        Array.isArray(data.non_field_errors) &&
        data.non_field_errors.length > 0
      ) {
        return data.non_field_errors[0];
      }
    }

    const fieldErrors = fieldErrorLines(data as Record<string, unknown>);
    if (fieldErrors.length > 0) {
      return fieldErrors.join('\n');
    }

    const keys = Object.keys(data as object);
    for (const key of keys) {
      if (
        key !== 'status' &&
        key !== 'statusCode' &&
        typeof data[key] === 'string' &&
        data[key]
      ) {
        return data[key];
      }
    }

    return null;
  }

  private setupInterceptors(): void {
    this.client.interceptors.request.use(
      async config => {
        try {
          config.baseURL = this.getBaseURL();

          const token = await auth.getToken();
          if (token) {
            config.headers['x-partner-token'] = token;
            if (config.url?.includes('/v2/')) {
              config.headers['Authorization'] = `Bearer ${token}`;
            }
            logger.debug(`Added auth token to request: ${config.url}`);

            if (process.env.LOG_LEVEL === 'debug') {
              console.error('[DEBUG API REQUEST]', {
                url: (config.baseURL || '') + (config.url || ''),
                method: config.method,
                headers: config.headers,
                data: config.data,
                params: config.params,
              });
            }
          } else {
            logger.debug('No auth token available');
            if (process.env.LOG_LEVEL === 'debug') {
              console.error(
                '[DEBUG] No auth token found for request to:',
                config.url
              );
            }
          }
        } catch {
          logger.debug('Error getting auth token');
        }
        return config;
      },
      error => Promise.reject(error as Error)
    );

    this.client.interceptors.response.use(
      response => {
        if (process.env.LOG_LEVEL === 'debug') {
          console.error('[DEBUG API RESPONSE SUCCESS]', {
            url: response.config.url,
            status: response.status,
            data: response.data,
          });
        }
        return response;
      },
      async error => {
        const status = error.response?.status;

        if (process.env.LOG_LEVEL === 'debug') {
          console.error('[DEBUG API RESPONSE ERROR]', {
            url: error.config?.url,
            method: error.config?.method,
            status: status,
            statusText: error.response?.statusText,
            data: error.response?.data,
            headers: error.response?.headers,
          });
        }

        if (status === 401) {
          logger.debug(
            `API returned 401. Response: ${JSON.stringify(error.response?.data)}`
          );

          const errorDetail = this.extractErrorMessage(error.response?.data);

          const isTokenValid = await auth.validateToken();

          if (isTokenValid) {
            if (errorDetail) {
              throw new Error(`Unauthorized: ${errorDetail}`);
            } else {
              throw new Error(
                'Unauthorized access to this resource. Please check your permissions or resource ID.'
              );
            }
          }

          await auth.clearToken();
          logger.warn('Your session has expired or is invalid.');

          const isInteractive = process.stdout.isTTY && !process.env.CI;
          if (isInteractive) {
            logger.info(
              'Would you like to authenticate now? Starting login process...'
            );

            try {
              await auth.login();
              logger.success(
                'Re-authentication successful! Retrying your request...'
              );

              const originalRequest = error.config;
              const newToken = await auth.getToken();
              if (newToken && originalRequest) {
                originalRequest.headers['x-partner-token'] = newToken;
                if (originalRequest.url?.includes('/v2/')) {
                  originalRequest.headers['Authorization'] =
                    `Bearer ${newToken}`;
                }
                return this.client.request(
                  originalRequest as AxiosRequestConfig
                );
              }
            } catch {
              logger.error(
                'Re-authentication failed. Please run "vitrin login" manually.'
              );
            }
          }

          if (errorDetail?.toLowerCase().includes('email')) {
            throw new Error(`Authentication failed: ${errorDetail}`);
          } else if (errorDetail) {
            throw new Error(
              `Authentication failed: ${errorDetail}. Please run "vitrin login" to re-authenticate.`
            );
          } else {
            throw new Error(
              'Authentication expired. Please run "vitrin login" to re-authenticate.'
            );
          }
        }

        if (status === 403) {
          logger.debug(
            `API returned 403. Response: ${JSON.stringify(error.response?.data)}`
          );

          const errorDetail = this.extractErrorMessage(error.response?.data);
          if (errorDetail) {
            const hint = errorDetail.includes('waiting for review')
              ? ` ${REVIEW_LOCK_HINT}`
              : '';
            throw new ApiError(
              `Access denied: ${errorDetail}${hint}`,
              status as number,
              error.response?.data
            );
          } else {
            throw new Error(
              'Access denied. Check your permissions for this resource.'
            );
          }
        }

        if (status >= 500) {
          const errorDetail = this.extractErrorMessage(error.response?.data);
          if (errorDetail) {
            throw new Error(`Server error (${status}): ${errorDetail}`);
          } else {
            throw new Error(
              `Server error (${status}). Please try again later.`
            );
          }
        }

        if (status >= 400) {
          const errorDetail = this.extractErrorMessage(error.response?.data);
          if (errorDetail) {
            throw new ApiError(
              errorDetail,
              status as number,
              error.response?.data
            );
          }
        }

        return Promise.reject(error as Error);
      }
    );
  }

  async getPartnerData(): Promise<Partner> {
    try {
      const token = await auth.getToken();
      const response = await this.client.get<any>('/v1/market/partner', {
        headers: {
          'x-partner-token': token || '',
        },
      });

      if (response.data.status === 'object' && response.data.payload) {
        return response.data.payload;
      }

      throw new Error(
        (response.data.message?.description as string | undefined) ||
          'Failed to fetch partner data'
      );
    } catch (error) {
      logger.error('Failed to fetch partner data', error as Error);
      throw error;
    }
  }

  async getThemes(params?: {
    page?: number;
    page_size?: number;
    search?: string;
    type?: ThemeType | undefined;
  }): Promise<ThemesResponse> {
    try {
      const response = await this.client.get('/v2/themes/', { params });
      return response.data;
    } catch (error) {
      logger.error('Failed to fetch themes', error as Error);
      throw error;
    }
  }

  /** Themes of every type; the API lists one type per request (default "theme"). */
  async getAllThemes(): Promise<Theme[]> {
    const responses = await Promise.all([
      this.getThemes({ page_size: 100 }),
      this.getThemes({ page_size: 100, type: 'product_landing_page' }),
      this.getThemes({ page_size: 100, type: 'ngo' }),
    ]);
    return responses.flatMap(response => response.results ?? []);
  }

  /**
   * Themes a project of this type can be linked to: product landing pages for a
   * landing page project, otherwise themes and NGO themes.
   */
  async getLinkableThemes(type?: ThemeType): Promise<Theme[]> {
    if (type === 'product_landing_page') {
      return (await this.getThemes({ page_size: 100, type })).results ?? [];
    }
    const responses = await Promise.all([
      this.getThemes({ page_size: 100 }),
      this.getThemes({ page_size: 100, type: 'ngo' }),
    ]);
    return responses.flatMap(response => response.results ?? []);
  }

  async getTheme(themeId: string): Promise<any> {
    try {
      const response = await this.client.get(`/v2/themes/${themeId}/`);
      return response.data;
    } catch (error) {
      logger.error('Failed to fetch theme', error as Error);
      throw error;
    }
  }

  async deleteTheme(themeId: string): Promise<void> {
    try {
      await this.client.delete(`/v2/themes/${themeId}/`);
    } catch (error) {
      logger.error('Failed to delete theme', error as Error);
      throw error;
    }
  }

  async updateTheme(
    themeId: string,
    data: {
      name?: { en: string; ar?: string };
      description?: { en: string; ar?: string };
    }
  ): Promise<any> {
    try {
      const response = await this.client.patch(`/v2/themes/${themeId}/`, data);
      return response.data;
    } catch (error) {
      logger.error('Failed to update theme', error as Error);
      throw error;
    }
  }

  async getDevStores(): Promise<DevStoresResponse> {
    try {
      const token = await auth.getToken();
      const response = await this.client.get<any>('/v1/market/dev-stores', {
        headers: {
          'x-partner-token': token || '',
        },
      });

      if (response.data.status === 'object' && response.data.payload) {
        return {
          stores: response.data.payload,
          total: response.data.payload.length,
        };
      }

      throw new Error(
        (response.data.message?.description as string | undefined) ||
          'Failed to fetch dev stores'
      );
    } catch (error: any) {
      logger.error('Failed to fetch dev stores', error as Error);
      throw error;
    }
  }

  async createTheme(data: {
    name: { en: string; ar?: string };
    description: { en: string; ar?: string };
    slug: string;
    type?: ThemeType | undefined;
  }): Promise<any> {
    try {
      const response = await this.client.post('/v2/themes/', data);
      return response.data;
    } catch (error: any) {
      const errorMessage = this.extractErrorMessage(error.response?.data);
      if (errorMessage) {
        logger.error(`Failed to create theme: ${errorMessage}`);
        throw new Error(`Failed to create theme: ${errorMessage}`);
      }
      logger.error('Failed to create theme', error as Error);
      throw error;
    }
  }

  async createThemeVersion(
    themeId: string,
    data: {
      version: string;
      changelog: { en: string; ar?: string };
      keep_using_latest?: boolean;
    }
  ): Promise<any> {
    try {
      logger.debug(`Creating theme version for theme ${themeId}`);
      logger.debug(`Version data: ${JSON.stringify(data)}`);

      const response = await this.client.post(
        `/v2/themes/${themeId}/versions/`,
        data
      );

      logger.debug(`Version response: ${JSON.stringify(response.data)}`);
      return response.data;
    } catch (error: any) {
      const errorMessage = this.extractErrorMessage(error.response?.data);
      if (errorMessage) {
        logger.error(`Failed to create theme version: ${errorMessage}`);
        throw new Error(`Failed to create theme version: ${errorMessage}`);
      }
      logger.error('Failed to create theme version', error as Error);
      throw error;
    }
  }

  async uploadThemeArtifact(
    uploadUrl: string,
    uploadFields: Record<string, string>,
    themePath: string
  ): Promise<void> {
    try {
      const form = new FormData();
      form.append('key', uploadFields.key || '');
      form.append('AWSAccessKeyId', uploadFields.AWSAccessKeyId || '');
      form.append('policy', uploadFields.policy || '');
      form.append('signature', uploadFields.signature || '');
      form.append('Content-Type', 'application/zip');
      form.append('file', createReadStream(themePath));

      const response = await axios.post(uploadUrl, form, {
        headers: form.getHeaders(),
        maxContentLength: Infinity,
        maxBodyLength: Infinity,
      });

      if (![200, 201, 204].includes(response.status)) {
        throw new Error(`S3 upload failed with status ${response.status}`);
      }

      logger.success('Theme uploaded to S3 successfully');
    } catch (error: any) {
      const errorMsg = error.response?.data
        ? `S3 upload failed: ${JSON.stringify(error.response.data)}`
        : `Upload failed: ${error.message}`;
      logger.error(errorMsg);
      throw new Error(errorMsg);
    }
  }

  async notifyArtifactUpload(
    themeId: string,
    versionId: string,
    data: {
      key: string;
    }
  ): Promise<any> {
    try {
      const response = await this.client.post(
        `/v2/themes/${themeId}/versions/${versionId}/artifacts/`,
        data
      );
      return response.data;
    } catch (error: any) {
      logger.error(
        'Failed to notify artifact upload:',
        (error.response?.data || error.message) as Error
      );
      throw error;
    }
  }

  async updateThemeVersion(
    themeId: string,
    versionId: string,
    data: {
      changelog?: { en?: string; ar?: string };
    }
  ): Promise<any> {
    try {
      const response = await this.client.patch(
        `/v2/themes/${themeId}/versions/${versionId}/`,
        data
      );
      return response.data;
    } catch (error: any) {
      const errorMessage = this.extractErrorMessage(error.response?.data);
      if (errorMessage) {
        logger.error(`Failed to update theme version: ${errorMessage}`);
        throw new Error(`Failed to update theme version: ${errorMessage}`);
      }
      logger.error('Failed to update theme version', error as Error);
      throw error;
    }
  }

  async updateThemeVersionStatus(
    themeId: string,
    versionId: string,
    status: ThemeVersionStatus
  ): Promise<any> {
    try {
      const response = await this.client.post(
        `/v2/themes/${themeId}/versions/${versionId}/status/`,
        { status }
      );
      return response.data;
    } catch (error: any) {
      if (
        status === 'pending_review' &&
        error instanceof ApiError &&
        hasListingIssues(error.data)
      ) {
        const fields = fieldErrorLines(error.data as Record<string, unknown>);
        throw new ApiError(
          [
            'The theme listing is incomplete:',
            ...fields.map(line => `  • ${line}`),
            listingIncompleteHint(),
          ].join('\n'),
          error.status,
          error.data
        );
      }
      const errorMessage = this.extractErrorMessage(error.response?.data);
      if (errorMessage) {
        logger.error(`Failed to update theme version status: ${errorMessage}`);
        throw new Error(
          `Failed to update theme version status: ${errorMessage}`
        );
      }
      logger.error('Failed to update theme version status', error as Error);
      throw error;
    }
  }

  async listThemeVersions(
    themeId: string,
    params?: { page?: number; page_size?: number }
  ): Promise<any> {
    try {
      const response = await this.client.get(
        `/v2/themes/${themeId}/versions/`,
        { params }
      );
      return response.data;
    } catch (error) {
      logger.error('Failed to list theme versions', error as Error);
      throw error;
    }
  }

  async getThemeVersion(themeId: string, versionId: string): Promise<any> {
    try {
      const response = await this.client.get(
        `/v2/themes/${themeId}/versions/${versionId}/`
      );
      return response.data;
    } catch (error) {
      logger.error('Failed to fetch theme version', error as Error);
      throw error;
    }
  }

  async downloadThemeVersionArtifact(
    themeId: string,
    versionId: string
  ): Promise<{ url: string }> {
    try {
      const response = await this.client.get(
        `/v2/themes/${themeId}/versions/${versionId}/download/`
      );
      return response.data;
    } catch (error: any) {
      const errorMessage = this.extractErrorMessage(error.response?.data);
      if (errorMessage) {
        logger.error(`Failed to get artifact download URL: ${errorMessage}`);
        throw new Error(`Failed to get artifact download URL: ${errorMessage}`);
      }
      logger.error('Failed to get artifact download URL', error as Error);
      throw error;
    }
  }

  async listPresets(
    themeId: string,
    params?: { page?: number; page_size?: number; type?: string }
  ): Promise<any> {
    try {
      const response = await this.client.get(`/v2/themes/${themeId}/presets/`, {
        params,
      });
      return response.data;
    } catch (error) {
      logger.error('Failed to list theme presets', error as Error);
      throw error;
    }
  }

  async getPreset(themeId: string, presetId: string): Promise<any> {
    try {
      const response = await this.client.get(
        `/v2/themes/${themeId}/presets/${presetId}/`
      );
      return response.data;
    } catch (error) {
      logger.error('Failed to fetch theme preset', error as Error);
      throw error;
    }
  }

  async createPreset(
    themeId: string,
    data: {
      type: string;
      name: { en: string; ar?: string };
      images?: string[];
      presets?: Array<{ path: string; settings: Record<string, any> }>;
    }
  ): Promise<any> {
    try {
      const response = await this.client.post(
        `/v2/themes/${themeId}/presets/`,
        data
      );
      return response.data;
    } catch (error: any) {
      const errorMessage = this.extractErrorMessage(error.response?.data);
      if (errorMessage) {
        logger.error(`Failed to create preset: ${errorMessage}`);
        throw new Error(`Failed to create preset: ${errorMessage}`);
      }
      logger.error('Failed to create preset', error as Error);
      throw error;
    }
  }

  async updatePreset(
    themeId: string,
    presetId: string,
    data: {
      type?: string;
      name?: { en: string; ar?: string };
      images?: string[];
      presets?: Array<{ path: string; settings: Record<string, any> }>;
    }
  ): Promise<any> {
    try {
      const response = await this.client.patch(
        `/v2/themes/${themeId}/presets/${presetId}/`,
        data
      );
      return response.data;
    } catch (error: any) {
      const errorMessage = this.extractErrorMessage(error.response?.data);
      if (errorMessage) {
        logger.error(`Failed to update preset: ${errorMessage}`);
        throw new Error(`Failed to update preset: ${errorMessage}`);
      }
      logger.error('Failed to update preset', error as Error);
      throw error;
    }
  }

  async deletePreset(themeId: string, presetId: string): Promise<void> {
    try {
      await this.client.delete(`/v2/themes/${themeId}/presets/${presetId}/`);
    } catch (error) {
      logger.error('Failed to delete preset', error as Error);
      throw error;
    }
  }

  async uploadPresetImage(
    themeId: string,
    filePath: string
  ): Promise<{ url: string }> {
    try {
      const form = new FormData();
      form.append('file', createReadStream(filePath), {
        filename: basename(filePath),
      });
      const response = await this.client.post(
        `/v2/themes/${themeId}/presets/images/`,
        form,
        {
          headers: form.getHeaders(),
          maxContentLength: Infinity,
          maxBodyLength: Infinity,
        }
      );
      return response.data;
    } catch (error: any) {
      const errorMessage = this.extractErrorMessage(error.response?.data);
      if (errorMessage) {
        logger.error(`Failed to upload preset image: ${errorMessage}`);
        throw new Error(`Failed to upload preset image: ${errorMessage}`);
      }
      logger.error('Failed to upload preset image', error as Error);
      throw error;
    }
  }

  async installTheme(
    storeId: string,
    themeId: string,
    versionId: string
  ): Promise<any> {
    try {
      const response = await this.client.post(
        '/v2/stores/themes/install/',
        {
          theme_id: themeId,
          version_id: versionId,
        },
        {
          headers: {
            'store-id': storeId,
          },
        }
      );
      return response.data;
    } catch (error: any) {
      const errorMessage = this.extractErrorMessage(error.response?.data);
      if (errorMessage) {
        logger.error(`Failed to install theme: ${errorMessage}`);
        throw new Error(`Failed to install theme: ${errorMessage}`);
      }
      logger.error('Failed to install theme', error as Error);
      throw error;
    }
  }

  async setDraftSettings(
    storeId: string,
    installationId: string,
    data: { path: string; settings: any }[]
  ): Promise<any> {
    try {
      const response = await this.client.post(
        `/v2/stores/themes/${installationId}/templates/bulk-settings/`,
        data,
        {
          headers: {
            'store-id': storeId,
          },
        }
      );
      return response.data;
    } catch (error: any) {
      const errorMessage = this.extractErrorMessage(error.response?.data);
      if (errorMessage) {
        logger.error(`Failed to set drafted settings: ${errorMessage}`);
        throw new Error(`Failed to set drafted settings: ${errorMessage}`);
      }
      logger.error('Failed to set drafted settings', error as Error);
      throw error;
    }
  }

  async getStoreTheme(storeId: string, installationId: string): Promise<any> {
    try {
      const response = await this.client.get(
        `/v2/stores/themes/${installationId}/`,
        { headers: { 'store-id': storeId } }
      );
      return response.data;
    } catch (error: any) {
      const errorMessage = this.extractErrorMessage(error.response?.data);
      throw errorMessage ? new Error(errorMessage) : error;
    }
  }

  async activateTheme(storeId: string, installationId: string): Promise<any> {
    try {
      const response = await this.client.post(
        `/v2/stores/themes/${installationId}/activate/`,
        {},
        {
          headers: {
            'store-id': storeId,
          },
        }
      );
      return response.data;
    } catch (error: any) {
      const errorMessage = this.extractErrorMessage(error.response?.data);
      if (errorMessage) {
        logger.error(`Failed to activate theme: ${errorMessage}`);
        throw new Error(`Failed to activate theme: ${errorMessage}`);
      }
      logger.error('Failed to activate theme', error as Error);
      throw error;
    }
  }

  async getPreviewUrl(
    storeId: string,
    storeThemeId: string | null = null
  ): Promise<{ url: string }> {
    try {
      const response = await this.client.get(`/v2/stores/preview/`, {
        params: {
          store_theme_id: storeThemeId || 'null',
        },
        headers: {
          'store-id': storeId,
        },
      });
      return response.data;
    } catch (error) {
      logger.error('Failed to get preview URL', error as Error);
      throw error;
    }
  }

  async getProductLandingPagePreviewUrl(
    storeId: string,
    storeThemeId: string
  ): Promise<{ url: string }> {
    try {
      const response = await this.client.post(
        `/v2/stores/themes/${storeThemeId}/product-landing-page-preview/`,
        {},
        { headers: { 'store-id': storeId } }
      );
      return response.data;
    } catch (error: any) {
      const errorMessage = this.extractErrorMessage(error.response?.data);
      throw errorMessage ? new Error(errorMessage) : error;
    }
  }

  setBaseURL(baseURL: string): void {
    process.env.VITRIN_API_URL = baseURL;
  }

  setHeaders(headers: Record<string, string>): void {
    Object.assign(this.client.defaults.headers, headers);
  }

  async request<T = any>(
    config: AxiosRequestConfig
  ): Promise<AxiosResponse<T>> {
    return this.client.request<T>(config);
  }
}

const apiService = new ApiService();
export default apiService;
