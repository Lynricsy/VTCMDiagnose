/**
 * symptom-mentions.ts
 *
 * Uses an LLM to extract precise symptom spans, including character offsets,
 * from the original user description for frontend highlighting.
 * This file keeps only mention extraction for the English-native flow.
 */

import axios from 'axios';
import type { SymptomMention } from './api';
import { getLlmConfig } from '@/config/llm.config';

// ── Constants ──────────────────────────────────────────────────────

const REQUEST_MAX_CONCURRENCY = 4;
const REQUEST_MAX_RETRIES = 2;
const RETRY_BASE_DELAY_MS = 400;
const RETRY_MAX_DELAY_MS = 4_000;

const SYMPTOM_MENTION_SYSTEM_PROMPT =
    'You are a medical information extraction assistant. ' +
    'Extract symptom mentions from source text and return strict JSON only. ' +
    'Each mention must include the exact source span with start/end character offsets ' +
    '(start inclusive, end exclusive). ' +
    'If no symptom is mentioned, return {"mentions":[]}. ' +
    'Do not include markdown code fences or extra explanation.';

// ── Concurrency limiter ────────────────────────────────────────────

let requestsInFlight = 0;
const requestWaitQueue: Array<() => void> = [];

function acquireRequestSlot(): Promise<void> {
    if (requestsInFlight < REQUEST_MAX_CONCURRENCY) {
        requestsInFlight++;
        return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
        requestWaitQueue.push(() => {
            requestsInFlight++;
            resolve();
        });
    });
}

function releaseRequestSlot(): void {
    requestsInFlight--;
    const next = requestWaitQueue.shift();
    if (next) next();
}

async function runWithRequestSlot<T>(fn: () => Promise<T>): Promise<T> {
    await acquireRequestSlot();
    try {
        return await fn();
    } finally {
        releaseRequestSlot();
    }
}

// ── Retry helpers ──────────────────────────────────────────────────

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function getRetryDelayMs(retryIndex: number): number {
    const base = RETRY_BASE_DELAY_MS * Math.pow(2, retryIndex);
    const jitter = Math.random() * base * 0.3;
    return Math.min(base + jitter, RETRY_MAX_DELAY_MS);
}

interface AxiosLikeError {
    response?: { status?: number; data?: unknown };
    code?: string;
    message?: string;
}

function isModelNotFoundError(data: unknown): boolean {
    if (!data || typeof data !== 'object') return false;
    const d = data as { error?: { code?: string; message?: string } };
    if (d.error?.code === 'model_not_found') return true;
    if (typeof d.error?.message === 'string' && d.error.message.toLowerCase().includes('model_not_found'))
        return true;
    return false;
}

function isRetryableError(error: AxiosLikeError): boolean {
    if (!error.response) return true; // network error
    const status = error.response.status ?? 0;
    if ([408, 409, 425, 429].includes(status)) return true;
    if (status >= 500 && status < 600) return true;
    if (status === 404 && !isModelNotFoundError(error.response.data)) return true;
    return false;
}

// ── JSON / Mention parsing helpers ─────────────────────────────────

function cleanJsonContent(raw: string): string {
    let s = raw.trim();
    // strip markdown code fences (including multiline)
    s = s.replace(/```(?:json)?\s*/gi, '').replace(/\s*```/gi, '');
    // extract first {...last } slice
    const firstBrace = s.indexOf('{');
    const lastBrace = s.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
        s = s.slice(firstBrace, lastBrace + 1);
    }
    // normalize smart/curly quotes → standard ASCII quotes
    s = s.replace(/[\u201C\u201D\u201E\u201F\u2033\u2036]/g, '"');
    s = s.replace(/[\u2018\u2019\u201A\u201B\u2032\u2035]/g, "'");
    // remove trailing commas before ] or } (common LLM mistake)
    s = s.replace(/,\s*([}\]])/g, '$1');
    return s.trim();
}

interface SymptomMentionRaw {
    text?: unknown;
    start?: unknown;
    end?: unknown;
    canonical_cn?: unknown;
    canonical_en?: unknown;
    confidence?: unknown;
}

function parseMentionRawList(rawContent: string): SymptomMentionRaw[] {
    const cleaned = cleanJsonContent(rawContent);
    if (!cleaned) return [];

    const parsed = tryJsonParse(cleaned);
    if (parsed !== null) return extractMentionsArray(parsed);

    // fallback: attempt to close truncated JSON (LLM max_tokens cutoff)
    const recovered = tryRecoverTruncatedJson(cleaned);
    if (recovered !== null) return extractMentionsArray(recovered);

    console.warn('[symptom-mentions] Failed to parse mention JSON:', rawContent.slice(0, 200));
    return [];
}

function tryJsonParse(s: string): unknown | null {
    try { return JSON.parse(s); }
    catch { return null; }
}

function tryRecoverTruncatedJson(s: string): unknown | null {
    let attempt = s;
    const openBrackets: string[] = [];
    let inString = false;
    let isEsc = false;
    for (const ch of attempt) {
        if (isEsc) { isEsc = false; continue; }
        if (ch === '\\') { isEsc = true; continue; }
        if (ch === '"') { inString = !inString; continue; }
        if (inString) continue;
        if (ch === '{' || ch === '[') openBrackets.push(ch === '{' ? '}' : ']');
        if (ch === '}' || ch === ']') openBrackets.pop();
    }
    if (openBrackets.length > 0) {
        const closers = openBrackets.reverse().join('');
        attempt = attempt.replace(/,\s*$/, '') + closers;
        return tryJsonParse(attempt);
    }
    return null;
}

function extractMentionsArray(parsed: unknown): SymptomMentionRaw[] {
    if (Array.isArray(parsed)) return parsed as SymptomMentionRaw[];
    if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { mentions?: unknown[] }).mentions)) {
        return (parsed as { mentions: SymptomMentionRaw[] }).mentions;
    }
    return [];
}

function normalizeForCompare(input: string): string {
    return input.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}

function resolveMentionRange(
    sourceText: string,
    mentionText: string
): { start: number; end: number } | null {
    // exact match
    const idx = sourceText.indexOf(mentionText);
    if (idx >= 0) return { start: idx, end: idx + mentionText.length };
    // case-insensitive match
    const lower = sourceText.toLowerCase();
    const mentionLower = mentionText.toLowerCase();
    const idxLower = lower.indexOf(mentionLower);
    if (idxLower >= 0) return { start: idxLower, end: idxLower + mentionText.length };
    return null;
}

// ── sanitizeMentions ───────────────────────────────────────────────

function sanitizeMentions(
    sourceText: string,
    rawMentions: SymptomMentionRaw[]
): SymptomMention[] {
    const results: SymptomMention[] = [];
    const len = sourceText.length;

    for (const raw of rawMentions) {
        const mentionText = typeof raw.text === 'string' ? raw.text.trim() : '';
        if (!mentionText) continue;

        let start = typeof raw.start === 'number' && Number.isFinite(raw.start) ? raw.start : -1;
        let end = typeof raw.end === 'number' && Number.isFinite(raw.end) ? raw.end : -1;

        // validate range
        const rangeValid = start >= 0 && end > start && end <= len;
        if (rangeValid) {
            const span = sourceText.slice(start, end);
            // if span text doesn't match mention text → fallback
            if (normalizeForCompare(span) !== normalizeForCompare(mentionText)) {
                const resolved = resolveMentionRange(sourceText, mentionText);
                if (resolved) {
                    start = resolved.start;
                    end = resolved.end;
                } else {
                    continue; // can't resolve
                }
            }
        } else {
            // invalid range → fallback to text search
            const resolved = resolveMentionRange(sourceText, mentionText);
            if (resolved) {
                start = resolved.start;
                end = resolved.end;
            } else {
                continue;
            }
        }

        const finalText = sourceText.slice(start, end);
        const mention: SymptomMention = { text: finalText, start, end };

        // optional fields
        if (typeof raw.canonical_cn === 'string' && raw.canonical_cn.trim()) {
            mention.canonicalCn = raw.canonical_cn.trim();
        }
        if (typeof raw.canonical_en === 'string' && raw.canonical_en.trim()) {
            mention.canonicalEn = raw.canonical_en.trim();
        }
        if (typeof raw.confidence === 'number' && Number.isFinite(raw.confidence)) {
            mention.confidence = Math.max(0, Math.min(1, raw.confidence));
        }

        results.push(mention);
    }

    // sort by start asc, longer spans first for same start
    results.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));

    // remove overlaps (keep longer / higher confidence span)
    const deduped: SymptomMention[] = [];
    const seen = new Set<string>();
    for (const m of results) {
        const key = `${m.start}-${m.end}-${m.text}`;
        if (seen.has(key)) continue;
        seen.add(key);

        const overlapsExisting = deduped.some(
            (existing) => m.start < existing.end && m.end > existing.start
        );
        if (!overlapsExisting) deduped.push(m);
    }

    return deduped;
}

// ── Build chat completions URL ─────────────────────────────────────

function buildChatCompletionsURL(baseURL: string): string {
    let url = baseURL.replace(/\/+$/, '');
    if (!url.endsWith('/chat/completions')) {
        url += '/chat/completions';
    }
    return url;
}

// ── extractSymptomMentions ─────────────────────────────────────────

/**
 * Call the LLM to extract symptom mentions and exact character offsets.
 *
 * @param sourceText Original user input text.
 * @param symptomsEn Candidate English symptoms returned by the backend.
 * @returns A sorted, deduplicated list of symptom mentions.
 */
export async function extractSymptomMentions(
    sourceText: string,
    symptomsEn: string[] = []
): Promise<SymptomMention[]> {
    if (!sourceText || !sourceText.trim()) return [];

    const config = getLlmConfig();
    if (!config.apiKey || config.apiKey === 'your_api_key_here') {
        console.warn('[symptom-mentions] LLM API key not configured, skipping mention extraction');
        return [];
    }

    const candidateBlock = symptomsEn.length > 0
        ? `\nCanonical symptom candidates (English): ${JSON.stringify(symptomsEn)}`
        : '';

    const extractionPrompt =
        `Source text:\n"${sourceText}"\n` +
        candidateBlock +
        `\n\nExtract every symptom mention from the source text above. ` +
        `For each mention, provide the exact substring as it appears in the source, ` +
        `plus character offsets (start inclusive, end exclusive). ` +
        `If a canonical English symptom from the candidate list matches, include it as "canonical_en".\n\n` +
        `Return JSON in this exact format:\n` +
        `{"mentions":[{"text":"exact substring","start":0,"end":5,"canonical_en":"matched symptom","confidence":0.95}]}\n\n` +
        `Rules:\n` +
        `- "text" must be the EXACT substring from the source, preserving original casing and spacing\n` +
        `- Offsets are 0-based, "start" inclusive, "end" exclusive\n` +
        `- "confidence" is 0.0-1.0\n` +
        `- Extract ALL symptom mentions, including adjectives/modifiers (e.g. "persistent fever" not just "fever")\n` +
        `- Return {"mentions":[]} if no symptoms found`;

    const url = buildChatCompletionsURL(config.baseURL);

    for (let attempt = 0; attempt <= REQUEST_MAX_RETRIES; attempt++) {
        try {
            const response = await runWithRequestSlot(() =>
                axios.post(
                    url,
                    {
                        model: config.modelId,
                        messages: [
                            { role: 'system', content: SYMPTOM_MENTION_SYSTEM_PROMPT },
                            { role: 'user', content: extractionPrompt },
                        ],
                        temperature: 0.1,
                        max_tokens: 40000,
                    },
                    {
                        headers: {
                            'Content-Type': 'application/json',
                            Authorization: `Bearer ${config.apiKey}`,
                        },
                        timeout: config.timeout,
                    }
                )
            );

            const rawContent: string =
                response.data?.choices?.[0]?.message?.content ?? '';
            if (!rawContent.trim()) {
                console.warn('[symptom-mentions] LLM returned empty content');
                return [];
            }

            const rawMentions = parseMentionRawList(rawContent);
            return sanitizeMentions(sourceText, rawMentions);
        } catch (error: unknown) {
            const axErr = error as AxiosLikeError;
            console.warn(
                `[symptom-mentions] Attempt ${attempt + 1}/${REQUEST_MAX_RETRIES + 1} failed:`,
                axErr.message ?? axErr.code ?? 'unknown error'
            );

            if (attempt < REQUEST_MAX_RETRIES && isRetryableError(axErr)) {
                await sleep(getRetryDelayMs(attempt));
                continue;
            }

            console.error('[symptom-mentions] All attempts exhausted, returning empty mentions');
            return [];
        }
    }

    return [];
}
