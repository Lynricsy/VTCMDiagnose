'use client';
import React, { useState } from 'react';
import { Avatar } from 'antd';
import type { SymptomMention } from '@/app/services/api';

interface ThinkingStep {
    title: string;
    content: string;
}

interface ChatMessageProps {
    role: 'user' | 'assistant';
    message: string;
    thinking?: ThinkingStep[];
    highlightedKeywords?: string[];
    highlightedMentions?: SymptomMention[];
}

const ChatMessage: React.FC<ChatMessageProps> = ({ role, message, thinking, highlightedKeywords = [], highlightedMentions = [] }) => {
    const [isThinkingOpen, setIsThinkingOpen] = useState(true); // Default to open state

    // Handle long strings, especially Chinese medicine symptom names
    const formatContent = (content: string) => {
        // Handle symptom lists in question format
        if (content.includes("Do you have any of the following symptoms?") && content.includes("'")) {
            // Extract all symptoms enclosed in single quotes
            const symptomRegex = /'([^']+)'/g;
            const symptoms = [];
            let match;

            while ((match = symptomRegex.exec(content)) !== null) {
                symptoms.push(match[1]);
            }

            if (symptoms.length > 0) {
                // Format as a question with bulleted list
                return `Do you have any of the following symptoms?\n${symptoms.map(symptom => `• ${symptom}`).join('\n')}`;
            }
        }

        // Keep the existing formatting logic for other cases
        if (content.includes('{') && content.includes('}')) {
            // Create a new content copy
            let formattedContent = content;

            // Use regular expressions to match content in curly braces, handling Chinese quotes and English quotes
            const regex = /\{([^{}]*)\}/g;
            let match;

            while ((match = regex.exec(content)) !== null) {
                const fullMatch = match[0]; // Full match, such as {'insomnia', 'mild cold',...}
                const bracketContent = match[1]; // Content inside curly braces

                // Match all text surrounded by quotes (support single quotes, double quotes, and Chinese quotes)
                const symptomRegex = /(['""'])(.*?)\1/g;
                const symptoms = [];
                let symptomMatch;

                while ((symptomMatch = symptomRegex.exec(bracketContent)) !== null) {
                    symptoms.push(symptomMatch[2]); // Only retain actual content inside quotes
                }

                if (symptoms.length > 0) {
                    // Build text in an unordered list form, adding a line break at the end
                    const listItems = symptoms.map(symptom => `\n• ${symptom}`).join('');

                    // Replace original text inside curly braces, ensuring a line break is added at the end of the list
                    formattedContent = formattedContent.replace(fullMatch, listItems + '\n');
                }
            }

            return formattedContent;
        }

        // Check if content contains Chinese commas or commas separated lists
        if (content.includes('、') || (content.includes('，') && content.length > 20)) {
            // Replace commas and periods with HTML line breaks as separators
            return content
                .split('、')
                .join(',\n')
                .split('，')
                .join(',\n');
        }

        return content;
    };

    // Highlight keywords function
    const escapeHtml = (input: string) => {
        return input
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    };

    const isAsciiWordChar = (ch: string) => /[A-Za-z0-9_]/.test(ch);

    const normalizeForCompare = (input: string) => input
        .normalize('NFKC')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();

    const resolveRangeByText = (text: string, mentionText: string): { start: number; end: number } | null => {
        const exactStart = text.indexOf(mentionText);
        if (exactStart !== -1) {
            return { start: exactStart, end: exactStart + mentionText.length };
        }

        const lowerStart = text.toLowerCase().indexOf(mentionText.toLowerCase());
        if (lowerStart !== -1) {
            return { start: lowerStart, end: lowerStart + mentionText.length };
        }

        return null;
    };

    const getHighlightRanges = (text: string, keywords: string[]) => {
        const normalized = Array.from(new Set(
            (keywords || [])
                .map((k) => (typeof k === 'string' ? k.trim() : ''))
                .filter(Boolean)
        ));

        if (normalized.length === 0) return [] as Array<{ start: number; end: number }>;


        normalized.sort((a, b) => b.length - a.length);

        const lowerText = text.toLowerCase();
        const ranges: Array<{ start: number; end: number }> = [];

        const overlaps = (a: { start: number; end: number }, b: { start: number; end: number }) =>
            a.start < b.end && b.start < a.end;

        const hasOverlap = (candidate: { start: number; end: number }) =>
            ranges.some((r) => overlaps(r, candidate));

        for (const keyword of normalized) {
            const keywordLower = keyword.toLowerCase();
            if (!keywordLower) continue;


            const keywordIsAsciiWord = /^[A-Za-z0-9_]+$/.test(keyword);
            let fromIndex = 0;

            while (fromIndex < lowerText.length) {
                const idx = lowerText.indexOf(keywordLower, fromIndex);
                if (idx === -1) break;

                const candidate = { start: idx, end: idx + keyword.length };

                if (keywordIsAsciiWord) {
                    const prev = candidate.start > 0 ? text[candidate.start - 1] : '';
                    const next = candidate.end < text.length ? text[candidate.end] : '';
                    if ((prev && isAsciiWordChar(prev)) || (next && isAsciiWordChar(next))) {
                        fromIndex = idx + 1;
                        continue;
                    }
                }

                if (!hasOverlap(candidate)) {
                    ranges.push(candidate);
                }


                fromIndex = idx + 1;
            }
        }

        ranges.sort((a, b) => a.start - b.start);
        return ranges;
    };

    const getMentionRanges = (text: string, mentions: SymptomMention[]) => {
        const candidates: Array<{ start: number; end: number; confidence: number }> = [];

        for (const mention of mentions || []) {
            const mentionText = (mention?.text || '').trim();
            if (!mentionText) continue;

            const rawStart = Number.isInteger(mention.start) ? mention.start : -1;
            const rawEnd = Number.isInteger(mention.end) ? mention.end : -1;

            let start = rawStart;
            let end = rawEnd;

            const validRange = start >= 0 && end > start && end <= text.length;
            if (validRange) {
                const spanText = text.slice(start, end);
                if (normalizeForCompare(spanText) !== normalizeForCompare(mentionText)) {
                    const fallback = resolveRangeByText(text, mentionText);
                    if (!fallback) continue;
                    start = fallback.start;
                    end = fallback.end;
                }
            } else {
                const fallback = resolveRangeByText(text, mentionText);
                if (!fallback) continue;
                start = fallback.start;
                end = fallback.end;
            }

            candidates.push({
                start,
                end,
                confidence: typeof mention.confidence === 'number' ? mention.confidence : 0,
            });
        }

        if (candidates.length === 0) return [] as Array<{ start: number; end: number }>;

        candidates.sort((a, b) => {
            if (a.start !== b.start) return a.start - b.start;
            const lenDiff = (b.end - b.start) - (a.end - a.start);
            if (lenDiff !== 0) return lenDiff;
            return b.confidence - a.confidence;
        });

        const ranges: Array<{ start: number; end: number }> = [];
        for (const candidate of candidates) {
            const last = ranges[ranges.length - 1];
            if (!last || candidate.start >= last.end) {
                ranges.push({ start: candidate.start, end: candidate.end });
                continue;
            }

            const candidateLen = candidate.end - candidate.start;
            const lastLen = last.end - last.start;
            if (candidateLen > lastLen) {
                ranges[ranges.length - 1] = { start: candidate.start, end: candidate.end };
            }
        }

        return ranges;
    };

    const highlightKeywords = (text: string, keywords: string[], mentions: SymptomMention[] = []) => {
        const mentionRanges = getMentionRanges(text, mentions);
        const ranges = mentionRanges.length > 0
            ? mentionRanges
            : getHighlightRanges(text, keywords);
        if (ranges.length === 0) return escapeHtml(text);

        let result = '';
        let last = 0;

        for (const r of ranges) {
            result += escapeHtml(text.slice(last, r.start));
            result += `<span class="bg-yellow-200 dark:bg-yellow-700 rounded px-1">${escapeHtml(text.slice(r.start, r.end))}</span>`;
            last = r.end;
        }
        result += escapeHtml(text.slice(last));
        return result;
    };

    // Render thinking steps
    const renderThinking = () => {
        if (!thinking || thinking.length === 0) return null;

        return (
            <div className="mb-5 bg-gradient-to-r from-indigo-50 to-purple-50 dark:from-indigo-900/30 dark:to-purple-900/20 rounded-xl overflow-hidden border border-indigo-100 dark:border-indigo-800/50 shadow-md">
                <div className="flex items-center justify-between p-5 bg-indigo-100/50 dark:bg-indigo-800/30 border-b border-indigo-100 dark:border-indigo-800/50">
                    <div className="font-medium text-indigo-700 dark:text-indigo-300 text-2xl">AI Reasoning Process</div>
                    <button
                        onClick={() => setIsThinkingOpen(!isThinkingOpen)}
                        className="text-lg px-4 py-2 bg-white dark:bg-indigo-800 rounded-md shadow-sm hover:shadow-md transition-all text-indigo-600 dark:text-indigo-200"
                    >
                        {isThinkingOpen ? 'Hide' : 'Show'}
                    </button>
                </div>

                {isThinkingOpen && (
                    <div className="space-y-5 p-5">
                        {thinking.map((step, index) => (
                            <div key={index} className="bg-white dark:bg-slate-800/70 p-5 rounded-lg shadow-sm">
                                <div className="font-bold text-indigo-600 dark:text-indigo-400 text-xl">{step.title}</div>
                                <div className="mt-3 text-gray-700 dark:text-gray-300 whitespace-pre-wrap break-words text-xl" style={{ fontSize: '1.5rem', lineHeight: '2rem' }}>
                                    {formatContent(step.content)}
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        );
    };

    return (
        <div className="flex items-start w-full">
            <div className="flex-shrink-0 mt-1 mr-5">
                <Avatar
                    size={64}
                    src={role === 'user' ? '/user-avatar.jpg' : '/ai-avatar.jpg'}
                    style={{
                        boxShadow: '0 2px 4px rgba(0, 0, 0, 0.1)'
                    }}
                />
            </div>
            <div className={`flex-grow w-[calc(100%-4.5rem)] md:max-w-3xl lg:max-w-4xl ${role === 'user'
                ? 'bg-blue-50/80 dark:bg-blue-900/20'
                : 'bg-white dark:bg-slate-800/60 border border-gray-100 dark:border-gray-700/50'
                } rounded-2xl p-6 shadow-sm`}>
                {role === 'assistant' && renderThinking()}
                <div className="prose prose-xl max-w-full overflow-hidden break-words">
                    {thinking ? (
                        <div className="whitespace-pre-wrap break-words">
                            <div
                                className="whitespace-pre-wrap break-words text-gray-800 dark:text-gray-200 text-xl"
                                style={{ fontSize: '1.5rem', lineHeight: '2rem' }}
                                dangerouslySetInnerHTML={{
                                    __html: role === 'user'
                                        ? highlightKeywords(message, highlightedKeywords, highlightedMentions)
                                        : formatContent(message)
                                            .replace(/\n• (.*?)(?=\n|$)/g, '<li>$1</li>')
                                            .replace(/(?:<li>.*?<\/li>)+/g, '<ul class="mt-2 mb-2 pl-5 list-disc">$&</ul>')
                                }}
                            />
                        </div>
                    ) : (
                        // For plain text content, use a simpler rendering approach to ensure line breaks
                        <div
                            className="whitespace-pre-wrap break-words text-gray-800 dark:text-gray-200 text-xl"
                            style={{ fontSize: '1.5rem', lineHeight: '2rem' }}
                            dangerouslySetInnerHTML={{
                                __html: role === 'user'
                                    ? highlightKeywords(message, highlightedKeywords, highlightedMentions)
                                    : formatContent(message)
                                        .replace(/\n• (.*?)(?=\n|$)/g, '<li>$1</li>')
                                        .replace(/(?:<li>.*?<\/li>)+/g, '<ul class="mt-2 mb-2 pl-5 list-disc">$&</ul>')
                            }}
                        />
                    )}
                </div>
            </div>
        </div>
    );
};

export default ChatMessage;
