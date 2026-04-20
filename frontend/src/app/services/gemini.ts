import OpenAI from 'openai';

const GEMINI_TEXT_MODEL = 'gemini-3-pro-preview';
const GEMINI_IMAGE_MODEL = 'gemini-3-pro-image-preview';
const TRANSIENT_STATUS_CODES = new Set([429, 500, 503]);

type ErrorWithStatus = Error & { status?: number };

type GeminiGenerateContentResponse = {
    candidates?: Array<{
        content?: {
            parts?: Array<{
                text?: string;
                inlineData?: {
                    mimeType?: string;
                    data?: string;
                };
            }>;
        };
    }>;
};

const getClient = () => new OpenAI({
    baseURL: process.env.GEMINI_API_BASE_URL + '/v1',
    apiKey: process.env.GEMINI_API_KEY,
});

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const getErrorStatus = (error: unknown): number | undefined => {
    if (typeof error !== 'object' || error === null || !('status' in error)) {
        return undefined;
    }

    const status = (error as { status?: unknown }).status;
    return typeof status === 'number' ? status : undefined;
};

const withTimeout = async <T>(fn: () => Promise<T>, timeoutMs: number, label: string): Promise<T> => {
    let timeoutId: ReturnType<typeof setTimeout> | undefined;

    const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => {
            const timeoutError = new Error(`${label} timed out after ${timeoutMs}ms`) as ErrorWithStatus;
            timeoutError.status = 408;
            reject(timeoutError);
        }, timeoutMs);
    });

    const startTime = Date.now();

    try {
        const result = await Promise.race([fn(), timeoutPromise]);
        const elapsed = Date.now() - startTime;
        return result;
    } catch (error) {
        const elapsed = Date.now() - startTime;
        throw error;
    } finally {
        if (timeoutId) {
            clearTimeout(timeoutId);
        }
    }
};

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 2, label = 'unknown'): Promise<T> {
    let attempt = 0;

    while (true) {
        try {
            if (attempt > 0) {
            }
            return await fn();
        } catch (error) {
            const status = getErrorStatus(error);
            const shouldRetry = typeof status === 'number' && TRANSIENT_STATUS_CODES.has(status) && attempt < maxRetries;

            if (!shouldRetry) {
                if (attempt > 0) {
                }
                throw error;
            }

            const delayMs = 1000 * (2 ** attempt);
            await sleep(delayMs);
            attempt += 1;
        }
    }
}

export async function generateAdviceWithTools(
    messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[],
    tools: OpenAI.Chat.Completions.ChatCompletionTool[]
): Promise<OpenAI.Chat.Completions.ChatCompletion> {
    return withRetry(
        () => withTimeout(
            () => getClient().chat.completions.create({
                model: GEMINI_TEXT_MODEL,
                messages,
                tools,
                tool_choice: 'auto',
            }),
            600_000,
            'Gemini tool chat completion'
        ),
        2,
        'generateAdviceWithTools'
    );
}

export async function generateText(
    messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[]
): Promise<string> {
    const completion = await withRetry(
        () => withTimeout(
            () => getClient().chat.completions.create({
                model: GEMINI_TEXT_MODEL,
                messages,
            }),
            600_000,
            'Gemini text completion'
        ),
        2,
        'generateText'
    );

    const content = completion.choices[0]?.message?.content;
    return typeof content === 'string' ? content : '';
}

export async function generateImage(prompt: string): Promise<{
    mimeType: string;
    base64Data: string;
    dataUrl: string;
} | null> {
    const baseURL = process.env.GEMINI_API_BASE_URL;
    const apiKey = process.env.GEMINI_API_KEY;

    if (!baseURL || !apiKey) {
        console.error('Gemini image generation failed: GEMINI_API_BASE_URL or GEMINI_API_KEY is missing.');
        return null;
    }

    const endpoint = `${baseURL}/v1beta/models/${GEMINI_IMAGE_MODEL}:generateContent`;

    try {
        return await withRetry(async () => {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 600_000);

            const startTime = Date.now();

            try {
                const response = await fetch(endpoint, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        Authorization: `Bearer ${apiKey}`,
                    },
                    body: JSON.stringify({
                        contents: [{
                            parts: [{
                                text: prompt,
                            }],
                        }],
                        generationConfig: {
                            responseModalities: ['IMAGE', 'TEXT'],
                        },
                    }),
                    signal: controller.signal,
                });

                if (!response.ok) {
                    const errorBody = await response.text();
                    const requestError = new Error(`Gemini image API error (${response.status}): ${errorBody}`) as ErrorWithStatus;
                    requestError.status = response.status;
                    throw requestError;
                }

                const result = (await response.json()) as GeminiGenerateContentResponse;
                const inlineData = result.candidates?.[0]?.content?.parts?.find((part) => part.inlineData?.data)?.inlineData;

                if (!inlineData?.mimeType || !inlineData.data) {
                    throw new Error('Gemini image response missing inlineData image payload.');
                }

                const elapsed = Date.now() - startTime;

                return {
                    mimeType: inlineData.mimeType,
                    base64Data: inlineData.data,
                    dataUrl: `data:${inlineData.mimeType};base64,${inlineData.data}`,
                };
            } catch (error) {
                if (error instanceof DOMException && error.name === 'AbortError') {
                    const elapsed = Date.now() - startTime;
                    throw new Error('Gemini image request timed out after 600000ms.');
                }
                const elapsed = Date.now() - startTime;
                throw error;
            } finally {
                clearTimeout(timeoutId);
            }
        }, 2, 'generateImage');
    } catch (error) {
        console.error('Gemini image generation failed:', error);
        return null;
    }
}
