/**
 * API configuration for backend communication.
 */

interface ApiConfig {
  baseURL: string;
  timeout: number;
  withCredentials: boolean;
}

/**
 * Resolve the API base URL from environment variables.
 * NEXT_PUBLIC_API_BASE_URL is injected into the browser at build time.
 */
const resolveBaseURL = (): string => {
  const envValue =
    typeof process !== 'undefined'
      ? process.env.NEXT_PUBLIC_API_BASE_URL?.trim()
      : undefined;

  if (envValue) {
    return envValue;
  }

  return 'https://visibletcmdbackend.ling.plus';
};

/**
 * Default API configuration.
 */
export const apiConfig: ApiConfig = {
  baseURL: resolveBaseURL(),


  timeout: 1800000,


  withCredentials: false,
};

/**
 * Get the current API configuration.
 */
export const getApiConfig = (): ApiConfig => {
  return apiConfig;
};

/**
 * Update the API base URL.
 */
export const updateApiBaseURL = (newBaseURL: string): void => {
  apiConfig.baseURL = newBaseURL;
};

export default apiConfig;
