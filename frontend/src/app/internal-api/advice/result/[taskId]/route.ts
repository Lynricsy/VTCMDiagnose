import { NextResponse } from 'next/server';

import { getTask } from '../../taskStore';

export const dynamic = 'force-dynamic';

type RouteParams = { params: Promise<{ taskId: string }> };

export async function GET(
    _request: Request,
    { params }: RouteParams,
): Promise<NextResponse> {
    const { taskId } = await params;

    const task = getTask(taskId);
    if (!task) {
        return NextResponse.json({ error: 'Task not found.' }, { status: 404 });
    }

    if (task.status !== 'finished' || !task.result) {
        return NextResponse.json({ status: task.status }, { status: 202 });
    }

    return NextResponse.json(task.result);
}
