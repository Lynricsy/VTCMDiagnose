interface LlmConfig {
  baseURL: string;
  apiKey: string;
  modelId: string;
  timeout: number;
}

const resolveBaseURL = (): string => {
  const v =
    typeof process !== 'undefined'
      ? process.env.NEXT_PUBLIC_TRANSLATION_API_URL?.trim()
      : undefined;
  return v || 'https://ark.cn-beijing.volces.com/api/v3';
};

const resolveApiKey = (): string => {
  const v =
    typeof process !== 'undefined'
      ? process.env.NEXT_PUBLIC_TRANSLATION_API_KEY?.trim()
      : undefined;
  if (v) return v;
  console.warn('⚠️ NEXT_PUBLIC_TRANSLATION_API_KEY not set — LLM mention extraction disabled');
  return '';
};

const resolveModelId = (): string => {
  const v =
    typeof process !== 'undefined'
      ? process.env.NEXT_PUBLIC_TRANSLATION_MODEL?.trim()
      : undefined;
  return v || 'doubao-1.5-pro-32k-250115';
};

export const llmConfig: LlmConfig = {
  baseURL: resolveBaseURL(),
  apiKey: resolveApiKey(),
  modelId: resolveModelId(),
  timeout: 30_000,
};

export const getLlmConfig = (): LlmConfig => llmConfig;

export default llmConfig;
