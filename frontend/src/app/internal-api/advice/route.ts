import { NextRequest, NextResponse } from 'next/server';
import type OpenAI from 'openai';

import { generateAdviceWithTools, generateImage } from '@/app/services/gemini';
import {
    exaSearchToolDefinition,
    formatSearchResultsForLLM,
    searchExa,
    type ExaSearchResult,
} from '@/app/services/exa';
import { generateImagePrompts } from '@/app/services/imagePromptGenerator';
import { createTask, completeTask, failTask } from './taskStore';

export const maxDuration = 660;

const SYSTEM_PROMPT = `You are a professional TCM (Traditional Chinese Medicine) diagnosis consultant.
Based on the patient's symptoms and diagnosis information, provide structured medical advice.

You have access to a web_search tool that can search for current medical information.
Use it to find relevant treatment guidelines, research, and health resources.

Response format requirements:
- Write in English
- Structure your response with clear sections using markdown headers (##)
- Include practical, actionable treatment recommendations
- Be evidence-based when possible
- Include both TCM and modern medicine perspectives when relevant
- Do NOT include a "References" or "Sources" section at the end — references are handled separately by the system
- Do NOT use numbered citations like [1], [2] in your text`;

const MAX_ROUNDS = 5;
const DEFAULT_ANSWER_TEXT = 'Unable to generate advice. Please try again.';

type AdviceRequestBody = {
    question?: unknown;
};

type WebSearchToolArgs = {
    query?: unknown;
    num_results?: unknown;
};

function parseWebSearchToolArgs(rawArgs: string): WebSearchToolArgs {
    try {
        const parsed = JSON.parse(rawArgs) as unknown;
        return (typeof parsed === 'object' && parsed !== null) ? (parsed as WebSearchToolArgs) : {};
    } catch (error) {
        console.error('Failed to parse web_search tool arguments:', error);
        return {};
    }
}

function normalizeNumResults(value: unknown): number {
    const numeric = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(numeric)) {
        return 5;
    }

    const rounded = Math.round(numeric);
    return Math.min(Math.max(rounded, 1), 10);
}

function extractAssistantText(
    content: OpenAI.Chat.Completions.ChatCompletionAssistantMessageParam['content'] | null | undefined
): string {
    if (typeof content === 'string') {
        return content;
    }

    if (!Array.isArray(content)) {
        return '';
    }

    return content
        .map((part) => {
            if ('text' in part && typeof part.text === 'string') {
                return part.text;
            }
            return '';
        })
        .join('\n')
        .trim();
}

function escapeHtml(value: string): string {
    return value
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');
}

/**
 * Core background workflow for an advice task.
 * Completion and failure are written back through taskStore helpers.
 */
async function processAdviceTask(taskId: string, question: string): Promise<void> {
    const taskStart = Date.now();

    try {
        const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: question },
        ];

        const tools: OpenAI.Chat.Completions.ChatCompletionTool[] = [
            exaSearchToolDefinition as OpenAI.Chat.Completions.ChatCompletionTool,
        ];
        const collectedSources: ExaSearchResult[] = [];


        for (let round = 0; round < MAX_ROUNDS; round += 1) {
            const roundStart = Date.now();

            const completion = await generateAdviceWithTools(messages, tools);
            const choice = completion.choices[0];
            const assistantMessage = choice?.message;


            if (!assistantMessage) {
                break;
            }

            messages.push(assistantMessage);

            const toolCalls = assistantMessage.tool_calls ?? [];
            const hasToolCalls = choice?.finish_reason === 'tool_calls' || toolCalls.length > 0;

            if (!hasToolCalls) {
                break;
            }

            if (toolCalls.length === 0) {
                break;
            }


            for (const toolCall of toolCalls) {
                if (toolCall.type !== 'function') {
                    continue;
                }

                if (toolCall.function.name !== 'web_search') {
                    messages.push({
                        role: 'tool',
                        tool_call_id: toolCall.id,
                        content: `Unsupported tool: ${toolCall.function.name}`,
                    });
                    continue;
                }

                const args = parseWebSearchToolArgs(toolCall.function.arguments);
                const query = typeof args.query === 'string' ? args.query.trim() : '';
                if (!query) {
                    messages.push({
                        role: 'tool',
                        tool_call_id: toolCall.id,
                        content: 'Search Results:\n\nNo relevant results found.',
                    });
                    continue;
                }

                const searchStart = Date.now();

                const results = await searchExa(query, {
                    numResults: normalizeNumResults(args.num_results),
                });


                collectedSources.push(...results);

                const formattedResults = formatSearchResultsForLLM(results);
                messages.push({
                    role: 'tool',
                    tool_call_id: toolCall.id,
                    content: formattedResults,
                });
            }

        }

        const toolCallingElapsed = Date.now() - taskStart;

        const finalAssistantMessage = [...messages]
            .reverse()
            .find((message): message is OpenAI.Chat.Completions.ChatCompletionAssistantMessageParam => message.role === 'assistant');
        const answerText = extractAssistantText(finalAssistantMessage?.content) || DEFAULT_ANSWER_TEXT;


        const uniqueSources = Array.from(
            new Map(collectedSources.map((source) => [source.url, source])).values()
        );


        let sourcesHtml = '';
        if (uniqueSources.length > 0) {
            const sourceItems = uniqueSources
                .map((source) => {
                    const safeHref = escapeHtml(source.url);
                    const safeTitle = escapeHtml(source.title || source.url);
                    return `<li><a href="${safeHref}" target="_blank" rel="noopener noreferrer">${safeTitle}</a></li>`;
                })
                .join('\n');

            sourcesHtml = `<div class="llm-sources"><ol>\n${sourceItems}\n</ol></div>`;
        }

        const imageStart = Date.now();
        const imagePrompts = await generateImagePrompts(answerText);

        const imageGenStart = Date.now();
        const imageResults = await Promise.allSettled(
            imagePrompts.map(async (prompt, idx) => {
                const singleStart = Date.now();
                const result = await generateImage(prompt);
                return {
                    prompt,
                    image_url: result?.dataUrl || null,
                };
            })
        );


        const images = imageResults.map((result, index) => {
            if (result.status === 'fulfilled') {
                return result.value;
            }

            return {
                prompt: imagePrompts[index] || 'Default image',
                image_url: null,
            };
        });

        const totalElapsed = Date.now() - taskStart;
        const successImages = images.filter((img) => img.image_url !== null).length;

        completeTask(taskId, {
            answer_text: answerText,
            html: answerText,
            sources_html: sourcesHtml,
            image_results: images,
        });
    } catch (error) {
        const totalElapsed = Date.now() - taskStart;
        if (error instanceof Error) {
        }
        const message = error instanceof Error ? error.message : 'Failed to generate advice.';
        failTask(taskId, message);
    }
}

export async function POST(request: NextRequest) {

    let requestBody: AdviceRequestBody;
    try {
        requestBody = (await request.json()) as AdviceRequestBody;
    } catch (error) {
        return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
    }

    const question = typeof requestBody.question === 'string' ? requestBody.question.trim() : '';
    if (!question) {
        return NextResponse.json({ error: 'Invalid request: question must be a non-empty string.' }, { status: 400 });
    }

    const taskId = crypto.randomUUID();
    createTask(taskId);



    processAdviceTask(taskId, question).catch((err: unknown) => {
        const message = err instanceof Error ? err.message : 'Unknown background task error.';
        failTask(taskId, message);
    });

    return NextResponse.json({ task_id: taskId }, { status: 202 });
}
