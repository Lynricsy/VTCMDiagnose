import 'server-only';

const EXA_SEARCH_ENDPOINT = 'https://api.exa.ai/search';
const EXA_TIMEOUT_MS = 15_000;

export interface ExaSearchResult {
    title: string;
    url: string;
    publishedDate?: string;
    author?: string;
    text?: string;
    highlights?: string[];
    score?: number;
}

type SearchExaOptions = {
    numResults?: number;
    type?: 'auto' | 'keyword' | 'neural';
    useAutoprompt?: boolean;
    category?: string;
};

type ExaSearchApiResult = {
    title?: string;
    url?: string;
    publishedDate?: string;
    author?: string;
    text?: string;
    highlights?: string[];
    score?: number;
};

type ExaSearchApiResponse = {
    results?: ExaSearchApiResult[];
};

export async function searchExa(
    query: string,
    options?: {
        numResults?: number;
        type?: 'auto' | 'keyword' | 'neural';
        useAutoprompt?: boolean;
        category?: string;
    }
): Promise<ExaSearchResult[]> {
    const normalizedQuery = query?.trim();
    if (!normalizedQuery) {
        console.error('Exa search failed: query is empty.');
        return [];
    }

    const apiKey = process.env.EXA_API_KEY;
    if (!apiKey) {
        console.error('Exa search failed: EXA_API_KEY is not configured.');
        return [];
    }

    const mergedOptions: SearchExaOptions = {
        numResults: options?.numResults ?? 5,
        type: options?.type ?? 'auto',
        useAutoprompt: options?.useAutoprompt,
        category: options?.category,
    };

    const requestBody: Record<string, unknown> = {
        query: normalizedQuery,
        type: mergedOptions.type,
        numResults: mergedOptions.numResults,
        contents: {
            text: { maxCharacters: 1000 },
            highlights: { numSentences: 3 },
        },
    };

    if (typeof mergedOptions.useAutoprompt === 'boolean') {
        requestBody.useAutoprompt = mergedOptions.useAutoprompt;
    }

    if (mergedOptions.category) {
        requestBody.category = mergedOptions.category;
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), EXA_TIMEOUT_MS);

    try {
        const response = await fetch(EXA_SEARCH_ENDPOINT, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-api-key': apiKey,
            },
            body: JSON.stringify(requestBody),
            signal: controller.signal,
            cache: 'no-store',
        });

        if (!response.ok) {
            const errorBody = await response.text().catch(() => '');
            console.error('Exa search failed with non-OK response:', {
                status: response.status,
                statusText: response.statusText,
                body: errorBody.slice(0, 500),
            });
            return [];
        }

        const data = (await response.json()) as ExaSearchApiResponse;
        if (!Array.isArray(data.results)) {
            return [];
        }

        return data.results
            .filter((item): item is ExaSearchApiResult => Boolean(item?.url && item?.title))
            .map((item) => ({
                title: item.title as string,
                url: item.url as string,
                publishedDate: item.publishedDate,
                author: item.author,
                text: item.text,
                highlights: Array.isArray(item.highlights) ? item.highlights : undefined,
                score: typeof item.score === 'number' ? item.score : undefined,
            }));
    } catch (error: unknown) {
        if (error instanceof Error && error.name === 'AbortError') {
            console.error(`Exa search timed out after ${EXA_TIMEOUT_MS}ms.`);
            return [];
        }

        console.error('Exa search request error:', error);
        return [];
    } finally {
        clearTimeout(timeoutId);
    }
}

export const exaSearchToolDefinition = {
    type: 'function' as const,
    function: {
        name: 'web_search',
        description: 'Search the web for current medical information, treatment guidelines, research findings, and health resources. Use this when you need up-to-date information about symptoms, diseases, treatments, or medical recommendations.',
        parameters: {
            type: 'object',
            properties: {
                query: {
                    type: 'string',
                    description: 'The search query. Be specific and include medical/health-related terms.'
                },
                num_results: {
                    type: 'number',
                    description: 'Number of results to return (1-10). Default 5.'
                }
            },
            required: ['query']
        }
    }
};

export function formatSearchResultsForLLM(results: ExaSearchResult[]): string {
    if (results.length === 0) {
        return 'Search Results:\n\nNo relevant results found.';
    }

    const lines: string[] = ['Search Results:', ''];

    results.forEach((result, index) => {
        const headerParts = [`[${index + 1}] Title: "${result.title}"`, `URL: ${result.url}`];

        if (result.publishedDate) {
            headerParts.push(`Date: ${result.publishedDate}`);
        }

        lines.push(headerParts.join(' | '));

        const normalizedText = (result.text ?? '').replace(/\s+/g, ' ').trim();
        const truncatedText = normalizedText.length > 500
            ? `${normalizedText.slice(0, 500)}...`
            : normalizedText;

        lines.push(`    Content: ${truncatedText || 'No content available.'}`);

        if (Array.isArray(result.highlights) && result.highlights.length > 0) {
            const keyPoints = result.highlights
                .map((highlight) => highlight.trim())
                .filter(Boolean)
                .join('; ');

            if (keyPoints) {
                lines.push(`    Key Points: ${keyPoints}`);
            }
        }

        lines.push('');
    });

    return lines.join('\n').trimEnd();
}
