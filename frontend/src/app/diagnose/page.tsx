'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Spin } from 'antd';

export default function DiagnoseIndexPage() {
    const router = useRouter();

    useEffect(() => {

        router.push('/diagnose/1');
    }, [router]);

    return (
        <div className="min-h-screen flex items-center justify-center">
            <div className="flex flex-col items-center">
                <Spin size="large" />
                <div className="mt-4 text-gray-600">Preparing the consultation...</div>
            </div>
        </div>
    );
}
