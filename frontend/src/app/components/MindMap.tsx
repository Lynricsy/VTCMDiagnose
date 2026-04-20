'use client';
import React, { useEffect, useRef } from 'react';

interface MindMapProps {
    htmlContent: string;
    loading?: boolean;
}

const MindMap: React.FC<MindMapProps> = ({ htmlContent, loading = false }) => {
    const iframeRef = useRef<HTMLIFrameElement>(null);

    useEffect(() => {
        if (iframeRef.current && htmlContent) {
            const iframe = iframeRef.current;


            const customCSS = `
                <style>
                    .echarts-tooltip,
                    .echarts-tooltip * {
                        white-space: normal !important;
                        word-break: break-word;
                        line-height: 1.45;
                    }

                    .echarts-tooltip {
                        max-width: 360px !important;
                        font-size: 13px !important;
                    }
                </style>
            `;


            const enhancedContent = htmlContent.includes('</head>')
                ? htmlContent.replace('</head>', `${customCSS}</head>`)
                : `<html><head>${customCSS}</head><body>${htmlContent}</body></html>`;

            iframe.srcdoc = enhancedContent;
        }
    }, [htmlContent]);

    // Skeleton screen component
    const SkeletonGraph = () => (
        <div className="w-full h-full flex flex-col items-center justify-center space-y-6 animate-pulse">
            {/* Center node */}
            <div className="relative">
                <div className="w-24 h-24 rounded-full bg-indigo-100 dark:bg-indigo-900/30 flex items-center justify-center">
                    <div className="absolute inset-0 rounded-full bg-indigo-500/20 animate-ping opacity-75"></div>
                    <div className="h-4 w-16 bg-indigo-300 dark:bg-indigo-700 rounded"></div>
                </div>
            </div>

            {/* Connection lines and nodes */}
            <div className="w-full flex items-center justify-center relative">
                {/* Four nodes in four directions */}
                <div className="absolute top-0 left-1/4 transform -translate-x-1/2 -translate-y-20">
                    <div className="w-16 h-16 rounded-full bg-blue-100 dark:bg-blue-900/30 flex items-center justify-center">
                        <div className="h-3 w-10 bg-blue-300 dark:bg-blue-700 rounded"></div>
                    </div>
                </div>
                <div className="absolute top-0 right-1/4 transform translate-x-1/2 -translate-y-20">
                    <div className="w-16 h-16 rounded-full bg-green-100 dark:bg-green-900/30 flex items-center justify-center">
                        <div className="h-3 w-10 bg-green-300 dark:bg-green-700 rounded"></div>
                    </div>
                </div>
                <div className="absolute bottom-0 left-1/4 transform -translate-x-1/2 translate-y-20">
                    <div className="w-16 h-16 rounded-full bg-purple-100 dark:bg-purple-900/30 flex items-center justify-center">
                        <div className="h-3 w-10 bg-purple-300 dark:bg-purple-700 rounded"></div>
                    </div>
                </div>
                <div className="absolute bottom-0 right-1/4 transform translate-x-1/2 translate-y-20">
                    <div className="w-16 h-16 rounded-full bg-orange-100 dark:bg-orange-900/30 flex items-center justify-center">
                        <div className="h-3 w-10 bg-orange-300 dark:bg-orange-700 rounded"></div>
                    </div>
                </div>

                {/* Center node */}
                <div className="w-20 h-20 rounded-full bg-indigo-100 dark:bg-indigo-900/30 z-10 flex items-center justify-center">
                    <div className="h-4 w-12 bg-indigo-300 dark:bg-indigo-700 rounded"></div>
                </div>
            </div>

            {/* Legend and description below */}
            <div className="w-3/4 space-y-2 mt-4">
                <div className="h-3 w-full bg-gray-200 dark:bg-gray-700 rounded"></div>
                <div className="h-3 w-5/6 bg-gray-200 dark:bg-gray-700 rounded"></div>
                <div className="h-3 w-2/3 bg-gray-200 dark:bg-gray-700 rounded"></div>
            </div>
        </div>
    );

    return (
        <div className="relative h-full w-full">
            {/* Loading state gradient effect */}
            {loading && (
                <div className="absolute inset-0 z-10 flex items-center justify-center bg-white/50 dark:bg-slate-900/50 backdrop-blur-sm">
                    <div className="flex flex-col items-center">
                        <div className="w-20 h-20 relative">
                            <div className="absolute inset-0 rounded-full bg-gradient-to-r from-indigo-500 to-purple-500 animate-ping opacity-75"></div>
                            <div className="absolute inset-2 rounded-full bg-gradient-to-r from-indigo-400 to-purple-400 animate-pulse"></div>
                            <div className="absolute inset-4 rounded-full bg-gradient-to-r from-indigo-300 to-purple-300 animate-bounce"></div>
                            <div className="absolute inset-6 rounded-full bg-white dark:bg-slate-800"></div>
                        </div>
                        <p className="mt-4 text-indigo-600 dark:text-indigo-400 font-medium text-2xl">Loading knowledge graph...</p>
                    </div>
                </div>
            )}

            {/* Use gradient loading effect - only show iframe when there is content */}
            {htmlContent ? (
                <div className="h-full transition-opacity duration-500 opacity-100">
                    <iframe
                        ref={iframeRef}
                        title="Knowledge Map"
                        sandbox="allow-scripts allow-same-origin"
                        className="w-full h-full border-0 rounded-lg overflow-hidden bg-transparent"
                    />
                </div>
            ) : (
                // Show skeleton screen when there is no content
                <SkeletonGraph />
            )}
        </div>
    );
};

export default MindMap; 
