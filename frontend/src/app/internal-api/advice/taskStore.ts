/**
 * Process-level in-memory task store for the asynchronous Advice API polling flow.
 *
 * Different App Router handlers may be instantiated as separate modules.
 * To keep /api/advice, /api/advice/status, and /api/advice/result in sync,
 * the shared Map is attached to globalThis so it remains visible within the
 * same Node.js process. Expired entries are purged on task creation.
 */

export type AdviceTaskResult = {
    answer_text: string;
    html: string;
    sources_html: string;
    image_results: Array<{
        prompt: string;
        image_url: string | null;
    }>;
};

export type AdviceTaskStatus = 'processing' | 'finished' | 'error';

export type AdviceTask = {
    status: AdviceTaskStatus;
    result: AdviceTaskResult | null;
    error: string | null;
    createdAt: number;
};

type AdviceTaskStoreGlobal = typeof globalThis & {
    __ADVICE_TASK_STORE__?: Map<string, AdviceTask>;
};

function getAdviceTaskStore(): Map<string, AdviceTask> {
    const globalScope = globalThis as AdviceTaskStoreGlobal;
    if (!globalScope.__ADVICE_TASK_STORE__) {
        globalScope.__ADVICE_TASK_STORE__ = new Map<string, AdviceTask>();
    }
    return globalScope.__ADVICE_TASK_STORE__;
}

const tasks = getAdviceTaskStore();

const TASK_TTL_MS = 30 * 60 * 1000;

function purgeExpiredTasks(): void {
    const now = Date.now();
    for (const [id, task] of tasks) {
        if (now - task.createdAt > TASK_TTL_MS) {
            tasks.delete(id);
        }
    }
}

export function createTask(taskId: string): void {
    purgeExpiredTasks();
    tasks.set(taskId, {
        status: 'processing',
        result: null,
        error: null,
        createdAt: Date.now(),
    });
}

export function completeTask(taskId: string, result: AdviceTaskResult): void {
    const task = tasks.get(taskId);
    if (!task) return;
    task.status = 'finished';
    task.result = result;
}

export function failTask(taskId: string, error: string): void {
    const task = tasks.get(taskId);
    if (!task) return;
    task.status = 'error';
    task.error = error;
}

export function getTask(taskId: string): AdviceTask | undefined {
    return tasks.get(taskId);
}
