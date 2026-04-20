'use client';
import { Avatar } from 'antd';
import React from 'react';

interface SkeletonMessageProps {
    thinking?: boolean; // Whether to show the thinking state
    partial?: boolean; // Whether to show the partial loading state
}

const SkeletonMessage: React.FC<SkeletonMessageProps> = ({ thinking = true, partial = false }) => {
    return (
        <div className={`flex items-start w-full ${partial ? '' : 'animate-pulse'}`}>
            <div className="flex-shrink-0 mt-1 mr-5">
                <Avatar
                    size={64}
                    src="/ai-avatar.jpg"
                    style={{
                        boxShadow: '0 2px 4px rgba(0, 0, 0, 0.1)'
                    }}
                />
            </div>
            <div className="flex-grow w-[calc(100%-4.5rem)] md:max-w-3xl lg:max-w-4xl bg-white dark:bg-slate-800/60 rounded-2xl p-6 shadow-sm border border-gray-100 dark:border-gray-700/50">
                {thinking && (
                    <div className="mb-5 bg-gradient-to-r from-indigo-50 to-purple-50 dark:from-indigo-900/30 dark:to-purple-900/20 rounded-xl overflow-hidden border border-indigo-100 dark:border-indigo-800/50 shadow-md">
                        <div className="flex items-center justify-between p-5 bg-indigo-100/50 dark:bg-indigo-800/30 border-b border-indigo-100 dark:border-indigo-800/50">
                            <div className="font-medium text-indigo-700 dark:text-indigo-300 text-2xl">AI Reasoning Process</div>
                            <div className="h-6 w-16 bg-white dark:bg-indigo-700 rounded-md"></div>
                        </div>
                        <div className="space-y-5 p-5">
                            {[1, 2, 3].map((_, index) => (
                                <div key={index} className={`bg-white dark:bg-slate-800/70 p-5 rounded-lg shadow-sm ${partial ? '' : 'animate-pulse'}`}>
                                    <div className="h-6 w-40 bg-indigo-200 dark:bg-indigo-700 rounded mb-3"></div>
                                    <div className="h-4 w-full bg-gray-200 dark:bg-gray-700 rounded mb-2"></div>
                                    <div className="h-4 w-5/6 bg-gray-200 dark:bg-gray-700 rounded mb-2"></div>
                                    <div className="h-4 w-3/4 bg-gray-200 dark:bg-gray-700 rounded"></div>
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                <div className="prose prose-xl max-w-full overflow-hidden break-words">
                    <div className="space-y-3">
                        <div className={`h-6 bg-gray-200 dark:bg-gray-700 rounded w-3/4 ${partial ? 'animate-pulse' : ''}`} style={{ height: '2rem' }}></div>
                        <div className={`h-6 bg-gray-200 dark:bg-gray-700 rounded ${partial ? 'animate-pulse' : ''}`} style={{ height: '2rem' }}></div>
                        <div className={`h-6 bg-gray-200 dark:bg-gray-700 rounded w-5/6 ${partial ? 'animate-pulse' : ''}`} style={{ height: '2rem' }}></div>
                        <div className={`h-6 bg-gray-200 dark:bg-gray-700 rounded w-1/2 ${partial ? 'animate-pulse' : ''}`} style={{ height: '2rem' }}></div>
                    </div>

                    {/* Add "thinking" animation points */}
                    <div className="flex mt-4 space-x-1">
                        <div className="w-2 h-2 rounded-full bg-indigo-500 opacity-75 animate-bounce" style={{ animationDelay: '0ms' }}></div>
                        <div className="w-2 h-2 rounded-full bg-indigo-500 opacity-75 animate-bounce" style={{ animationDelay: '300ms' }}></div>
                        <div className="w-2 h-2 rounded-full bg-indigo-500 opacity-75 animate-bounce" style={{ animationDelay: '600ms' }}></div>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default SkeletonMessage; 
