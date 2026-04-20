import axios from 'axios';
import { getApiConfig } from '@/config/api.config';
import { extractSymptomMentions } from './symptom-mentions';

// ────────────────────────────────────────────────────────────────────
// Backend is now English-native. All translation calls have been
// removed — the frontend sends English directly and renders English
// responses without any runtime translation layer.
// ────────────────────────────────────────────────────────────────────

const getApiBaseURL = (): string => {
    const baseURL = getApiConfig().baseURL;
    console.log('🔧 API Base URL:', baseURL);
    return baseURL;
};

const config = getApiConfig();
axios.defaults.withCredentials = config.withCredentials;
axios.defaults.headers.common['Content-Type'] = 'application/json';
axios.defaults.timeout = config.timeout;

const RETRY_CONFIG = { maxRetries: 3, retryDelay: 5000 };
const TASK_RETRY_CONFIG = { maxRetries: 2, retryDelay: 3000 };
const POLL_CONFIG = { maxAttempts: 120 };
const ADVICE_API_BASE = '/internal-api/advice';
const CJK_CHARACTER_PATTERN = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/;
const ENGLISH_ONLY_MODE_MESSAGE = 'English-only mode: Please describe your symptoms in English, for example "I have had a fever and fatigue for two days."';

const requestWithRetry = async <T>(requestFn: () => Promise<T>, retries = RETRY_CONFIG.maxRetries): Promise<T> => {
    const retryId = Math.random().toString(36).substr(2, 6);
    try {
        const startTime = Date.now();
        const result = await requestFn();
        console.log(`✅ [${retryId}] Request succeeded (${Date.now() - startTime}ms)`);
        return result;
    } catch (error: unknown) {
        const axiosError = error as { code?: string; message?: string; response?: { status?: number; data?: unknown } };
        console.log(`🔄 [${retryId}] Request failed, retries remaining: ${retries}`, {
            code: axiosError.code, message: axiosError.message, status: axiosError.response?.status,
            responseData: axiosError.response?.data ? JSON.stringify(axiosError.response.data).substring(0, 100) + '...' : undefined
        });
        const shouldRetry = retries > 0 && (
            axiosError.code === 'ECONNABORTED' ||
            axiosError.message?.includes('Network Error') ||
            axiosError.message?.includes('ERR_CONNECTION_CLOSED') ||
            axiosError.message?.includes('ERR_CONNECTION_REFUSED') ||
            (axiosError.response?.status && axiosError.response.status >= 500)
        );
        if (shouldRetry) {
            console.log(`⏰ [${retryId}] Retrying in ${RETRY_CONFIG.retryDelay / 1000}s...`);
            await new Promise(resolve => setTimeout(resolve, RETRY_CONFIG.retryDelay));
            return requestWithRetry(requestFn, retries - 1);
        }
        console.error(`❌ [${retryId}] Request ultimately failed:`, { code: axiosError.code, message: axiosError.message, status: axiosError.response?.status });
        throw error;
    }
};

// ── Type definitions ──────────────────────────────────────────────

export interface Symptom { id: string; name: string; }
export interface DiseaseScore { [diseaseName: string]: number; }

/** Symptom mention span — used for precision highlighting in user text. */
export interface SymptomMention {
    text: string; start: number; end: number;
    canonicalCn?: string; canonicalEn?: string; confidence?: number;
}

/** Result bundle from symptom extraction. Backend returns English symptoms directly. */
export interface ExtractSymptomsBundle {
    symptoms: string[];
    highlightKeywords: string[];
    highlightMentions: SymptomMention[];
}

export interface NextSymptomResponse {
    next_symptom?: string[];
    next_question?: string;
    current_symptoms?: string[];
    denied_symptoms?: string[];
    scores?: { [key: string]: number };
    blocked_by_language_gate?: boolean;
}

type AsyncTaskEnvelope = {
    task_id?: string;
    status?: 'queued' | 'processing' | 'done' | 'error';
    status_url?: string; location?: string;
    result?: { next_symptoms?: string[]; next_question?: string; current_symptoms?: string[]; denied_symptoms?: string[]; scores?: { [key: string]: number }; } | null;
    next_symptoms?: string[]; next_question?: string; current_symptoms?: string[]; denied_symptoms?: string[]; scores?: { [key: string]: number };
};

export interface AIResponse {
    message: { role: 'assistant'; content: string; thinking?: Array<{ title: string; content: string }>; };
    nextResponse: NextSymptomResponse;
    graphData: string | null;
}

export interface AdviceResult {
    answerText: string; html?: string; htmlPath?: string;
    sourcesHtml?: string;
    imageResults?: Array<{ prompt: string; imageUrl?: string; localPath?: string }>;
}
type RawImageResult = { prompt?: string; image_url?: string; url?: string; local_path?: string; imageUrl?: string; localPath?: string };

// ── ApiService ────────────────────────────────────────────────────

export class ApiService {
    private static uniqueNormalize(list?: string[]): string[] {
        if (!list || list.length === 0) return [];
        return Array.from(new Set(list.map((s) => (typeof s === 'string' ? s.trim() : '')).filter(Boolean)));
    }

    private static containsCjk(text: string): boolean {
        return CJK_CHARACTER_PATTERN.test(text);
    }

    static isEnglishInput(text: string): boolean {
        if (typeof text !== 'string') return false;
        const normalized = text.trim();
        if (!normalized) return false;
        return !this.containsCjk(normalized);
    }

    static getEnglishOnlyModeMessage(): string {
        return ENGLISH_ONLY_MODE_MESSAGE;
    }

    private static buildHighlightKeywords(symptoms: string[]): string[] {
        return this.uniqueNormalize(symptoms);
    }

    private static getAccumulatedDeniedSymptoms(sessionState?: { nextSymptomResponse?: NextSymptomResponse }): string[] {
        try {
            const fromSession = this.uniqueNormalize(sessionState?.nextSymptomResponse?.denied_symptoms || []);
            let fromAll: string[] = [];
            const allStr = typeof window !== 'undefined' ? localStorage.getItem('all_denied_symptoms') : null;
            if (allStr) { try { fromAll = this.uniqueNormalize(JSON.parse(allStr)); } catch { /* ignore */ } }
            let fromScores: string[] = [];
            const scoresStr = typeof window !== 'undefined' ? localStorage.getItem('diagnosis_scores') : null;
            if (scoresStr) { try { const parsed = JSON.parse(scoresStr); if (Array.isArray(parsed?.deniedSymptoms)) fromScores = this.uniqueNormalize(parsed.deniedSymptoms); } catch { /* ignore */ } }
            return this.uniqueNormalize([...(fromSession || []), ...fromAll, ...fromScores]);
        } catch { return []; }
    }

    static async testBackendAsync(): Promise<{ isAsync: boolean; responseTime: number; error?: string; details?: unknown }> {
        const testId = Math.random().toString(36).substr(2, 6);
        console.log(`🧪 [${testId}] Testing backend async support...`);
        try {
            const startTime = Date.now();
            const response = await axios.post(`${getApiBaseURL()}/next_symptoms`, {
                current_symptoms: ["test symptom"], user_input: "This is a test request to check async mode support",
                denied_symptoms: [], last_question: []
            }, { timeout: 10000, headers: { 'X-Test-Mode': 'async-detection' } });
            const responseTime = Date.now() - startTime;
            const statusCode = (response as { status?: number }).status;
            const data = response.data;
            const isAsync = statusCode === 202 || !!(data && ((data as AsyncTaskEnvelope).task_id || (data as AsyncTaskEnvelope).status_url || (data as AsyncTaskEnvelope).status === 'queued' || (data as AsyncTaskEnvelope).status === 'processing'));
            return { isAsync, responseTime, details: { statusCode, dataStructure: data ? Object.keys(data) : [], taskId: (data as AsyncTaskEnvelope)?.task_id, statusUrl: (data as AsyncTaskEnvelope)?.status_url, status: (data as AsyncTaskEnvelope)?.status } };
        } catch (error) {
            const axiosError = error as { code?: string; message?: string; response?: { status?: number } };
            return { isAsync: false, responseTime: -1, error: axiosError.message || 'Unknown error', details: { code: axiosError.code, status: axiosError.response?.status } };
        }
    }

    private static async pollGenericTask(taskId: string, options: { timeoutMs: number; intervalMs: number; maxAttempts?: number }, requestId?: string): Promise<Record<string, unknown>> {
        const { timeoutMs, intervalMs, maxAttempts = POLL_CONFIG.maxAttempts } = options;
        const start = Date.now();
        const rid = requestId || 'poll';
        let attemptCount = 0;

        while ((Date.now() - start) < timeoutMs && attemptCount < maxAttempts) {
            attemptCount++;
            try {
                const statusUrl = `${getApiBaseURL()}/task_status/${taskId}`;
                const statusRes = await requestWithRetry(() => axios.get(statusUrl));
                const statusData = statusRes.data;
                console.log(`📊 [${rid}] Extract poll ${attemptCount}: status=${statusData?.status}`);
                if (statusData?.status === 'error') { throw new Error('Task execution failed'); }
                if (statusData?.status === 'finished') {
                    const resultUrl = `${getApiBaseURL()}/task_result/${taskId}`;
                    const resultRes = await requestWithRetry(() => axios.get(resultUrl));
                    console.log(`✅ [${rid}] Extract task done (${attemptCount} polls, ${Date.now() - start}ms)`);
                    return resultRes.data as Record<string, unknown>;
                }
            } catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                if (msg.includes('Task execution failed')) throw e;
                console.warn(`⚠️ [${rid}] Extract poll ${attemptCount} error: ${msg}`);
            }
            await new Promise(r => setTimeout(r, intervalMs));
        }
        throw new Error(`Extract task poll timeout (${attemptCount} attempts, ${Date.now() - start}ms)`);
    }

    /** Extract symptoms. Uses async task mode to avoid gateway timeouts. */
    static async extractSymptomsBundle(patientDescription: string): Promise<ExtractSymptomsBundle> {
        const normalizedDescription = (patientDescription || '').trim();
        if (!normalizedDescription) return { symptoms: [], highlightKeywords: [], highlightMentions: [] };
        if (!this.isEnglishInput(normalizedDescription)) {
            console.warn('⛔ Skipping /extract request: non-English input detected in English-only mode');
            return { symptoms: [], highlightKeywords: [], highlightMentions: [] };
        }

        try {
            const fullURL = `${getApiBaseURL()}/extract`;
            const requestId = Math.random().toString(36).substr(2, 6);
            console.log(`🌐 [${requestId}] Submitting async extract to:`, fullURL);

            const submitResponse = await requestWithRetry(() =>
                axios.post(fullURL, { patient_description: normalizedDescription })
            );
            const taskId = submitResponse.data?.task_id;
            if (!taskId) {
                console.warn(`⚠️ [${requestId}] No task_id returned, falling back to sync response`);
                let symptoms: string[] = [];
                if (Array.isArray(submitResponse.data)) { symptoms = submitResponse.data; }
                else if (submitResponse.data?.symptom_list) { symptoms = submitResponse.data.symptom_list; }
                else { return { symptoms: [], highlightKeywords: [], highlightMentions: [] }; }
                symptoms = this.uniqueNormalize(symptoms);
                return { symptoms, highlightKeywords: this.buildHighlightKeywords(symptoms), highlightMentions: [] };
            }

            console.log(`🎯 [${requestId}] Extract task submitted: ${taskId}`);
            const resultData = await this.pollGenericTask(taskId, {
                timeoutMs: getApiConfig().timeout,
                intervalMs: 2000,
                maxAttempts: POLL_CONFIG.maxAttempts
            }, requestId);

            let symptoms: string[] = [];
            if (Array.isArray(resultData)) { symptoms = resultData as unknown as string[]; }
            else if (resultData?.symptom_list && Array.isArray(resultData.symptom_list)) { symptoms = resultData.symptom_list as string[]; }
            else { console.warn('Extract task returned unexpected format:', resultData); return { symptoms: [], highlightKeywords: [], highlightMentions: [] }; }

            symptoms = this.uniqueNormalize(symptoms);
            const highlightKeywords = this.buildHighlightKeywords(symptoms);
            console.log(`🌐 [${requestId}] Extracted symptoms:`, symptoms);

            let highlightMentions: SymptomMention[] = [];
            try {
                highlightMentions = await extractSymptomMentions(normalizedDescription, symptoms);
                console.log(`🌐 [${requestId}] Extracted mentions:`, highlightMentions);
            } catch (mentionError) {
                console.warn('⚠️ Mention extraction failed, falling back to keyword highlight:', mentionError);
            }

            return { symptoms, highlightKeywords, highlightMentions };
        } catch (error) {
            console.error('Symptom extraction failed:', error);
            return { symptoms: [], highlightKeywords: [], highlightMentions: [] };
        }
    }

    static async extractSymptoms(patientDescription: string): Promise<string[]> {
        const bundle = await this.extractSymptomsBundle(patientDescription);
        return bundle.symptoms;
    }

    static async getNextSymptom(currentSymptoms: string[], userInput: string, deniedSymptoms: string[] = [], lastQuestion: string[] = []): Promise<NextSymptomResponse> {
        return await ApiService.getNextSymptomWithRetry(currentSymptoms, userInput, deniedSymptoms, lastQuestion, TASK_RETRY_CONFIG.maxRetries);
    }

    /** Core getNextSymptom — backend is English-native, no translation needed. */
    private static async getNextSymptomWithRetry(currentSymptoms: string[], userInput: string, deniedSymptoms: string[] = [], lastQuestion: string[] = [], retries: number = TASK_RETRY_CONFIG.maxRetries): Promise<NextSymptomResponse> {
        const requestId = Math.random().toString(36).substr(2, 8);
        const attemptNumber = TASK_RETRY_CONFIG.maxRetries - retries + 1;
        console.log(`🔄 [${requestId}] getNextSymptom attempt ${attemptNumber}/${TASK_RETRY_CONFIG.maxRetries + 1}`, { currentSymptoms: currentSymptoms.length, userInput: userInput.substring(0, 50), deniedSymptoms: deniedSymptoms.length, lastQuestion: lastQuestion.length, remainingRetries: retries });

        const normalizedInput = (userInput || '').trim();
        if (!normalizedInput) {
            return {
                next_symptom: [],
                next_question: 'Please describe your symptoms in detail so we can continue.',
                current_symptoms: this.uniqueNormalize(currentSymptoms),
                denied_symptoms: this.uniqueNormalize(deniedSymptoms),
                scores: {}
            };
        }

        if (!this.isEnglishInput(normalizedInput)) {
            console.warn(`⛔ [${requestId}] Skipping /submit_symptoms request: non-English input detected in English-only mode`);
            return {
                next_symptom: [],
                next_question: this.getEnglishOnlyModeMessage(),
                current_symptoms: this.uniqueNormalize(currentSymptoms),
                denied_symptoms: this.uniqueNormalize(deniedSymptoms),
                scores: {},
                blocked_by_language_gate: true
            };
        }

        try {
            const submitURL = `${getApiBaseURL()}/submit_symptoms`;
            const payload = { current_symptoms: currentSymptoms, user_input: normalizedInput, denied_symptoms: deniedSymptoms, last_question: lastQuestion };
            console.log(`🌐 [${requestId}] Submitting async task to:`, submitURL);
            console.log(`📦 [${requestId}] Payload:`, JSON.stringify(payload, null, 2));

            const startTime = Date.now();
            const submitResponse = await requestWithRetry(() => axios.post(submitURL, payload));
            const submitTime = Date.now() - startTime;
            console.log(`✅ [${requestId}] Task submitted (${submitTime}ms)`, { status: (submitResponse as { status?: number }).status, hasData: !!submitResponse.data, dataKeys: submitResponse.data ? Object.keys(submitResponse.data) : [] });

            if (!submitResponse.data || !submitResponse.data.task_id) { throw new Error('Task submission failed: no task_id received'); }
            const taskId = submitResponse.data.task_id;
            console.log(`🎯 [${requestId}] Got task ID: ${taskId}, status: ${submitResponse.data.status}`);

            const pollStartTime = Date.now();
            const finalData = await ApiService.pollTaskUntilCompleteWithRetry(taskId, { timeoutMs: getApiConfig().timeout, intervalMs: 3000, maxAttempts: POLL_CONFIG.maxAttempts }, requestId, currentSymptoms, userInput, deniedSymptoms, lastQuestion, retries);
            const pollDuration = Date.now() - pollStartTime;

            const result: NextSymptomResponse = {
                next_symptom: this.uniqueNormalize(finalData.next_symptoms || []),
                next_question: finalData.next_question || 'Please continue describing your symptoms',
                current_symptoms: this.uniqueNormalize(finalData.current_symptoms || currentSymptoms),
                denied_symptoms: this.uniqueNormalize(finalData.denied_symptoms || deniedSymptoms),
                scores: finalData.scores || {}
            };
            console.log(`✅ [${requestId}] Async task completed (submit ${submitTime}ms + poll ${pollDuration}ms):`, { taskId, nextSymptomCount: result.next_symptom?.length, currentSymptomsCount: result.current_symptoms?.length, deniedSymptomsCount: result.denied_symptoms?.length, scoresCount: Object.keys(result.scores || {}).length, question: (result.next_question || '').substring(0, 50) + '...' });
            return result;
        } catch (error) {
            const axiosError = error as { code?: string; message?: string; response?: { status?: number; data?: unknown; headers?: Record<string, string> }; config?: { timeout?: number; url?: string }; };
            console.error(`❌ [${requestId}] getNextSymptom failed (attempt ${attemptNumber}/${TASK_RETRY_CONFIG.maxRetries + 1}):`, { error: axiosError.message, code: axiosError.code, responseStatus: axiosError.response?.status, remainingRetries: retries });

            const shouldRetry = retries > 0 && (axiosError.message?.includes('Task execution failed') || axiosError.message?.includes('Task submission failed') || axiosError.message?.includes('Task poll timeout') || axiosError.code === 'ERR_CONNECTION_CLOSED' || axiosError.message?.includes('Connection closed') || axiosError.message?.includes('Network Error') || (axiosError.response?.status && axiosError.response.status >= 500));
            if (shouldRetry) {
                console.log(`🔄 [${requestId}] Task failed, retrying in ${TASK_RETRY_CONFIG.retryDelay / 1000}s...`);
                await new Promise(resolve => setTimeout(resolve, TASK_RETRY_CONFIG.retryDelay));
                return await ApiService.getNextSymptomWithRetry(currentSymptoms, normalizedInput, deniedSymptoms, lastQuestion, retries - 1);
            }

            let errorMessage = 'Sorry, we could not process your request. Please re-describe your symptoms.';
            if (axiosError.code === 'ERR_CONNECTION_CLOSED' || axiosError.message?.includes('Connection closed')) { errorMessage = 'Server connection was interrupted after multiple retries. Please try again later or contact support.'; }
            else if (axiosError.message?.includes('Task poll timeout')) { errorMessage = 'Task processing timed out. Please try again later.'; }
            console.error(`❌ [${requestId}] Ultimately failed after ${TASK_RETRY_CONFIG.maxRetries + 1} attempts`);
            return { next_symptom: [], next_question: errorMessage, current_symptoms: currentSymptoms, denied_symptoms: deniedSymptoms, scores: {} };
        }
    }

    static async getAdvice(question: string): Promise<AdviceResult> {
        const requestId = `advice-${Date.now()}`;
        try {
            const submitResponse = await requestWithRetry(() => axios.post(ADVICE_API_BASE, { question }));
            const taskId = (submitResponse.data as Record<string, unknown>)?.task_id as string | undefined;
            if (!taskId) {
                return { answerText: '', imageResults: [] };
            }

            const data = await this.pollAdviceTask(taskId, {
                timeoutMs: 600_000,
                intervalMs: 2000,
                maxAttempts: POLL_CONFIG.maxAttempts,
            }, requestId);

            const rawList: unknown = data.image_results ?? data.images ?? data.imageResults ?? [];
            const toImageItem = (it: RawImageResult) => ({ prompt: it?.prompt || '', imageUrl: it?.image_url || it?.url || it?.imageUrl, localPath: it?.local_path || it?.localPath });
            const imageResults: Array<{ prompt: string; imageUrl?: string; localPath?: string }> = Array.isArray(rawList) ? (rawList as RawImageResult[]).map(toImageItem).filter(Boolean) : [];
            try { console.log('🖼️ Advice API image stats:', { rawType: Array.isArray(rawList) ? 'array' : typeof rawList, count: imageResults.length, sample: imageResults[0] }); } catch { /* ignore */ }
            const htmlContent: string | undefined = typeof data.html === 'string' ? (data.html as string) : typeof data.html_content === 'string' ? (data.html_content as string) : typeof data.answer_html === 'string' ? (data.answer_html as string) : undefined;
            const sourcesHtml: string | undefined = typeof data.sources_html === 'string' ? (data.sources_html as string) : typeof data.sourcesHtml === 'string' ? (data.sourcesHtml as string) : undefined;
            return {
                answerText: (data.answer_text as string) || (data.answerText as string) || '',
                html: htmlContent,
                htmlPath: (data.html_path as string) || (data.htmlPath as string),
                sourcesHtml,
                imageResults
            };
        } catch (error) { console.error(`❌ [${requestId}] Failed to get diagnosis advice:`, error); return { answerText: '', imageResults: [] }; }
    }

    private static async pollAdviceTask(
        taskId: string,
        options: { timeoutMs: number; intervalMs: number; maxAttempts: number },
        requestId: string,
    ): Promise<Record<string, unknown>> {
        const { timeoutMs, intervalMs, maxAttempts } = options;
        const start = Date.now();
        let attemptCount = 0;

        while (attemptCount < maxAttempts) {
            if (Date.now() - start > timeoutMs) {
                throw new Error(`[${requestId}] Advice task poll timeout after ${timeoutMs}ms`);
            }
            attemptCount++;

            try {
                const statusResp = await requestWithRetry(
                    () => axios.get(`${ADVICE_API_BASE}/status/${encodeURIComponent(taskId)}`),
                    TASK_RETRY_CONFIG.maxRetries,
                );
                const statusData = statusResp.data as Record<string, unknown>;
                const status = statusData.status as string;

                if (status === 'error') {
                    throw new Error(`Advice task failed: ${statusData.error || 'Unknown error'}`);
                }

                if (status === 'finished') {
                    const resultResp = await requestWithRetry(
                        () => axios.get(`${ADVICE_API_BASE}/result/${encodeURIComponent(taskId)}`),
                        TASK_RETRY_CONFIG.maxRetries,
                    );
                    return (resultResp.data || {}) as Record<string, unknown>;
                }

                if (attemptCount % 10 === 0) {
                }
            } catch (error) {
                if (error instanceof Error && (error.message.includes('task failed') || error.message.includes('poll timeout'))) {
                    throw error;
                }
            }

            await new Promise(resolve => setTimeout(resolve, intervalMs));
        }

        throw new Error(`[${requestId}] Advice task poll exhausted after ${maxAttempts} attempts`);
    }

    /** Get knowledge graph data. Backend returns English HTML directly. */
    static async getGraphData(symptoms: string[]): Promise<string> {
        const normalizedSymptoms = this.uniqueNormalize(symptoms);
        const englishSymptoms = normalizedSymptoms.filter(symptom => !this.containsCjk(symptom));
        if (englishSymptoms.length === 0) {
            console.log('ℹ️ Skipping /graph request: no valid English symptoms, using fallback graph');
            return this.generateFallbackHtml(normalizedSymptoms);
        }

        try {
            const fullURL = `${getApiBaseURL()}/graph`;
            console.log('🌐 Sending POST request to:', fullURL);
            const response = await requestWithRetry(() => axios.post(fullURL, { current_symptoms: englishSymptoms }, { headers: { 'Content-Type': 'application/json', 'Accept': 'text/html' } }));
            if (response.data) {
                if (typeof response.data.html === 'string') return response.data.html;
                if (typeof response.data === 'string') return response.data;
                console.warn('Graph API returned unexpected data format, using fallback');
                return this.generateFallbackHtml(englishSymptoms);
            }
            console.warn('Graph API returned invalid data:', response.data);
            return this.generateFallbackHtml(englishSymptoms);
        } catch (error) { console.error('Failed to get graph data:', error); return this.generateFallbackHtml(englishSymptoms); }
    }

    private static generateFallbackHtml(symptoms: string[]): string {
        return `<!DOCTYPE html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Knowledge Graph</title><style>body{font-family:sans-serif;margin:0;padding:20px;display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100vh;background-color:#f9f9f9}h2{color:#4caf50;margin-bottom:20px}.symptom-container{display:flex;flex-direction:column;align-items:center;margin-top:20px}.symptom-list{display:flex;flex-wrap:wrap;justify-content:center;gap:10px;margin-top:10px}.symptom-item{background-color:#e8f5e9;border:1px solid #4caf50;padding:8px 16px;border-radius:20px;color:#2e7d32}.empty-message{color:#757575;text-align:center;margin-top:40px}</style></head><body>${symptoms && symptoms.length > 0 ? `<h2>Symptom Knowledge Graph</h2><div class="symptom-container"><div class="symptom-list">${symptoms.map(s => `<div class="symptom-item">${s}</div>`).join('')}</div></div>` : `<div class="empty-message"><h3>No symptom data yet</h3><p>As the consultation continues, the knowledge graph will appear here.</p></div>`}</body></html>`;
    }

    private static buildPollUrl(statusUrl?: string, taskId?: string): string {
        if (statusUrl) { if (statusUrl.startsWith('http://') || statusUrl.startsWith('https://')) return statusUrl; const base = getApiBaseURL().replace(/\/$/, ''); return `${base}${statusUrl.startsWith('/') ? statusUrl : '/' + statusUrl}`; }
        if (taskId) { return `${getApiBaseURL().replace(/\/$/, '')}/next_symptoms/${encodeURIComponent(taskId)}`; }
        throw new Error('Cannot build poll URL: missing status_url or task_id');
    }

    private static async pollTaskUntilCompleteWithRetry(taskId: string, options: { timeoutMs: number; intervalMs: number; maxAttempts?: number }, requestId?: string, currentSymptoms?: string[], userInput?: string, deniedSymptoms?: string[], lastQuestion?: string[], parentRetries?: number): Promise<{ next_symptoms?: string[]; next_question?: string; current_symptoms?: string[]; denied_symptoms?: string[]; scores?: { [key: string]: number }; }> {
        try { return await ApiService.pollTaskUntilComplete(taskId, options, requestId); }
        catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            if (errorMessage.includes('Task execution failed') && parentRetries && parentRetries > 0) { console.warn(`🔄 [${requestId}] Poll detected task failure, will trigger re-submission...`); throw new Error('Task execution failed'); }
            throw error;
        }
    }

    private static async pollTaskUntilComplete(taskId: string, options: { timeoutMs: number; intervalMs: number; maxAttempts?: number }, requestId?: string): Promise<{ next_symptoms?: string[]; next_question?: string; current_symptoms?: string[]; denied_symptoms?: string[]; scores?: { [key: string]: number }; }> {
        const { timeoutMs, intervalMs, maxAttempts = POLL_CONFIG.maxAttempts } = options;
        const start = Date.now(); const rid = requestId || 'poll'; let attemptCount = 0;
        console.log(`🔄 [${rid}] Starting task poll ${taskId}:`, { timeoutMs, intervalMs, expectedMaxAttempts: Math.min(Math.floor(timeoutMs / intervalMs), maxAttempts) });

        while ((Date.now() - start) < timeoutMs && attemptCount < maxAttempts) {
            attemptCount++; const elapsed = Date.now() - start;
            console.log(`🔄 [${rid}] Poll attempt ${attemptCount} (elapsed ${elapsed}ms)`);
            try {
                const statusUrl = `${getApiBaseURL()}/task_status/${taskId}`;
                const statusRes = await requestWithRetry(() => axios.get(statusUrl));
                const statusData = statusRes.data;
                console.log(`📊 [${rid}] Status check ${attemptCount}:`, { taskId: statusData?.task_id, status: statusData?.status });
                if (statusData?.status === 'error') { console.error(`❌ [${rid}] Task execution failed:`, statusData); throw new Error('Task execution failed'); }
                if (statusData?.status === 'finished') {
                    console.log(`🎯 [${rid}] Task completed, fetching result...`);
                    const resultUrl = `${getApiBaseURL()}/task_result/${taskId}`;
                    const resultRes = await requestWithRetry(() => axios.get(resultUrl));
                    const resultData = resultRes.data;
                    if (resultData && (resultData.next_symptoms || resultData.next_question)) {
                        console.log(`✅ [${rid}] Task result obtained, ${attemptCount} attempts, ${Date.now() - start}ms`);
                        return resultData;
                    }
                    console.warn(`⚠️ [${rid}] Task completed but result format unexpected:`, resultData);
                    throw new Error('Task completed but result format unexpected');
                }
                console.log(`⏳ [${rid}] Task status: ${statusData?.status || 'unknown'}, retrying in ${intervalMs}ms...`);
                await new Promise(r => setTimeout(r, intervalMs));
            } catch (e) {
                const errorMessage = e instanceof Error ? e.message : String(e);
                if (errorMessage.includes('Task execution failed')) throw e;
                console.warn(`⚠️ [${rid}] Poll attempt ${attemptCount} error, retrying in ${intervalMs}ms:`, { error: errorMessage });
                await new Promise(r => setTimeout(r, intervalMs));
            }
        }
        const totalElapsed = Date.now() - start;
        if (attemptCount >= maxAttempts && (Date.now() - start) < timeoutMs) { throw new Error(`Task poll timeout, reached max attempts (${maxAttempts})`); }
        throw new Error(`Task poll timeout, could not get final result (${attemptCount} attempts, ${totalElapsed}ms)`);
    }

    private static filterDeniedSymptoms(deniedSymptoms: string[] | undefined, currentSymptoms: string[] | undefined): string[] {
        if (!deniedSymptoms || deniedSymptoms.length === 0) return [];
        if (!currentSymptoms || currentSymptoms.length === 0) return deniedSymptoms;
        return deniedSymptoms.filter(ds => !currentSymptoms.some(cs => ds.includes(cs) || cs.includes(ds)));
    }

    static async pollForFinalDiagnosis(sessionId: string, userMessage: string, sessionState: { nextSymptomResponse?: NextSymptomResponse; extractedSymptoms?: string[] }, onComplete: (finalResponse: AIResponse) => void): Promise<void> {
        try {
            console.log('🎯 Starting final diagnosis step, no graph data...');
            const normalizedUserMessage = (userMessage || '').trim();
            if (!this.isEnglishInput(normalizedUserMessage)) {
                const preservedSymptoms = this.uniqueNormalize(sessionState?.nextSymptomResponse?.current_symptoms || []);
                const preservedDenied = this.getAccumulatedDeniedSymptoms(sessionState);
                onComplete({
                    message: {
                        role: 'assistant',
                        content: this.getEnglishOnlyModeMessage(),
                        thinking: [{ title: 'Input language check', content: 'Detected non-English text. Please continue in English mode.' }]
                    },
                    nextResponse: {
                        next_symptom: [],
                        next_question: this.getEnglishOnlyModeMessage(),
                        current_symptoms: preservedSymptoms,
                        denied_symptoms: preservedDenied,
                        scores: {},
                        blocked_by_language_gate: true
                    },
                    graphData: null
                });
                return;
            }

            const extractedSymptoms = await this.extractSymptoms(normalizedUserMessage);
            let currentSymptoms: string[] = [...(extractedSymptoms || [])];
            let deniedSymptoms: string[] = ApiService.getAccumulatedDeniedSymptoms(sessionState);
            let lastQuestion: string[] = [];
            const savedNextSymptom = localStorage.getItem('last_next_symptom');
            if (savedNextSymptom) { try { lastQuestion = JSON.parse(savedNextSymptom); } catch (error) { console.error('Failed to parse last symptom question:', error); } }
            if (sessionState?.nextSymptomResponse) {
                currentSymptoms = [...(sessionState.nextSymptomResponse.current_symptoms || []), ...(extractedSymptoms || [])];
                deniedSymptoms = ApiService.uniqueNormalize([...deniedSymptoms, ...(sessionState.nextSymptomResponse.denied_symptoms || [])]);
            }
            const nextResponse = await this.getNextSymptom(currentSymptoms, normalizedUserMessage, deniedSymptoms, lastQuestion);
            const finalResponse: AIResponse = { message: { role: 'assistant', content: 'Thank you for providing detailed information. Generating diagnosis results...', thinking: [{ title: 'Symptoms extracted from patient description', content: extractedSymptoms && extractedSymptoms.length > 0 ? extractedSymptoms.join(', ') : 'No clear symptoms' }, { title: 'Final symptom summary', content: nextResponse.current_symptoms && nextResponse.current_symptoms.length > 0 ? nextResponse.current_symptoms.join(', ') : 'Unknown' }, { title: 'Diagnosis complete', content: 'All symptom analysis completed, generating final diagnosis results' }] }, nextResponse, graphData: null };
            console.log('✅ Final diagnosis step completed'); onComplete(finalResponse);
        } catch (error) {
            console.error('❌ Final diagnosis step failed:', error);
            onComplete({ message: { role: 'assistant', content: 'An error occurred during processing. Will generate diagnosis results using existing information.', thinking: [{ title: 'Error information', content: error instanceof Error ? error.message : 'Unknown error' }] }, nextResponse: { next_symptom: [], next_question: 'Diagnosis completed', current_symptoms: [], denied_symptoms: [], scores: {} }, graphData: null });
        }
    }

    static async pollForAIResponse(sessionId: string, userMessage: string, sessionState: { nextSymptomResponse?: NextSymptomResponse; extractedSymptoms?: string[] }, onProgress: (partialResponse: Partial<AIResponse>) => void, onComplete: (finalResponse: AIResponse) => void, onGraphComplete?: (graphData: string) => void): Promise<void> {
        try {
            onProgress({ message: { role: 'assistant', content: '' } });
            const normalizedUserMessage = (userMessage || '').trim();
            if (!this.isEnglishInput(normalizedUserMessage)) {
                const preservedSymptoms = this.uniqueNormalize(sessionState?.nextSymptomResponse?.current_symptoms || []);
                const preservedDenied = this.getAccumulatedDeniedSymptoms(sessionState);
                const blockedResponse: NextSymptomResponse = {
                    next_symptom: [],
                    next_question: this.getEnglishOnlyModeMessage(),
                    current_symptoms: preservedSymptoms,
                    denied_symptoms: preservedDenied,
                    scores: {},
                    blocked_by_language_gate: true
                };
                const blockedThinking = [{ title: 'Input language check', content: 'Detected non-English text. Please continue in English mode.' }];
                onProgress({ message: { role: 'assistant', content: this.getEnglishOnlyModeMessage(), thinking: blockedThinking } });
                onComplete({ message: { role: 'assistant', content: this.getEnglishOnlyModeMessage(), thinking: blockedThinking }, nextResponse: blockedResponse, graphData: null });
                if (onGraphComplete) onGraphComplete(this.generateFallbackHtml(preservedSymptoms));
                return;
            }

            const extractedSymptoms = await this.extractSymptoms(normalizedUserMessage);
            onProgress({ message: { role: 'assistant', content: 'Analyzing your symptoms...', thinking: [{ title: 'Symptoms extracted from patient description', content: extractedSymptoms && extractedSymptoms.length > 0 ? extractedSymptoms.join(', ') : 'No clear symptoms' }] } });

            let currentSymptoms: string[] = [...(extractedSymptoms || [])];
            let deniedSymptoms: string[] = ApiService.getAccumulatedDeniedSymptoms(sessionState);
            let lastQuestion: string[] = [];
            const savedNextSymptom = localStorage.getItem('last_next_symptom');
            if (savedNextSymptom) { try { lastQuestion = JSON.parse(savedNextSymptom); } catch (error) { console.error('Failed to parse last symptom question:', error); } }
            if (sessionState?.nextSymptomResponse) {
                currentSymptoms = [...(sessionState.nextSymptomResponse.current_symptoms || []), ...(extractedSymptoms || [])];
                deniedSymptoms = ApiService.uniqueNormalize([...deniedSymptoms, ...(sessionState.nextSymptomResponse.denied_symptoms || [])]);
            }
            const nextResponse = await this.getNextSymptom(currentSymptoms, normalizedUserMessage, deniedSymptoms, lastQuestion);

            // Save next_symptom for next round — English directly
            if (nextResponse && nextResponse.next_symptom) { localStorage.setItem('last_next_symptom', JSON.stringify(nextResponse.next_symptom)); }

            const buildThinkingSteps = (includeScores = false) => {
                const steps = [
                    { title: 'Symptoms extracted from patient description', content: extractedSymptoms && extractedSymptoms.length > 0 ? extractedSymptoms.join(', ') : 'No clear symptoms' },
                    { title: 'Symptoms denied by patient', content: (() => { const d = this.uniqueNormalize([...(nextResponse.denied_symptoms || []), ...(deniedSymptoms || [])]); const f = this.filterDeniedSymptoms(d, nextResponse.current_symptoms); return f.length > 0 ? f.join(', ') : 'None'; })() },
                    { title: 'Symptoms in current consultation', content: nextResponse.next_symptom && nextResponse.next_symptom.length > 0 ? nextResponse.next_symptom.join(', ') : 'None' }
                ];
                if (includeScores) { steps.push({ title: 'Potential diseases', content: nextResponse.scores && Object.keys(nextResponse.scores).length > 0 ? Object.keys(nextResponse.scores).join(', ') : 'Unknown' }); }
                return steps;
            };
            onProgress({ message: { role: 'assistant', content: 'Analyzing your symptoms and forming diagnosis...', thinking: buildThinkingSteps(false) } });

            const finalResponse: AIResponse = { message: { role: 'assistant', content: nextResponse.next_question || 'Please continue describing your symptoms', thinking: buildThinkingSteps(true) }, nextResponse, graphData: null };
            console.log('✅ [ts:', Date.now(), '] Left content loaded, calling onComplete');
            onComplete(finalResponse);

            // Async graph loading — English symptoms go directly
            setTimeout(async () => {
                const graphSymptoms = nextResponse.current_symptoms || [];
                if (nextResponse.blocked_by_language_gate) {
                    if (onGraphComplete) onGraphComplete(this.generateFallbackHtml(graphSymptoms));
                    return;
                }
                this.getGraphData(graphSymptoms)
                    .then(graphData => { console.log('✅ Graph loaded'); if (onGraphComplete) onGraphComplete(graphData); })
                    .catch(error => { console.error('❌ Graph load failed:', error); if (onGraphComplete) onGraphComplete(this.generateFallbackHtml(nextResponse.current_symptoms || [])); });
            }, 0);
        } catch (error) {
            console.error('Failed to get AI response:', error);
            onComplete({ message: { role: 'assistant', content: 'Sorry, an error occurred while processing your request. Please try again later.', thinking: [{ title: 'Error information', content: error instanceof Error ? error.message : 'Unknown error' }] }, nextResponse: { next_symptom: [], next_question: 'Please re-describe your symptoms', current_symptoms: [], denied_symptoms: [], scores: {} }, graphData: null });
        }
    }
}

export default ApiService;
