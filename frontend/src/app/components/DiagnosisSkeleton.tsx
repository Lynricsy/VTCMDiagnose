'use client';
import { Card, Skeleton } from 'antd';

interface DiagnosisSkeletonProps {
  showAdvice?: boolean;
}

const DiagnosisSkeleton = ({ showAdvice = false }: DiagnosisSkeletonProps) => {
  return (
    <div className="w-full h-full overflow-auto">
      <div className="flex flex-col gap-6">
        <Card
          className="shadow-md rounded-xl hover:shadow-lg transition-all w-full animate-pulse"
          style={{
            background: 'rgba(255, 255, 255, 0.9)',
            borderRadius: '16px',
            backdropFilter: 'blur(8px)'
          }}
        >
          <div className="text-center mb-6">
            <Skeleton.Input style={{ width: 120, height: 32 }} active />
          </div>

          <div className="space-y-4">
            {[1, 2, 3].map((index) => (
              <div key={index} className="mb-4">
                <div className="flex justify-between items-center mb-2">
                  <Skeleton.Input style={{ width: 150, height: 20 }} active />
                  <Skeleton.Input style={{ width: 60, height: 20 }} active />
                </div>
                <div className="w-full h-2 bg-gray-200 rounded-full overflow-hidden">
                  <div className="h-full bg-gradient-to-r from-blue-200 to-blue-300 animate-pulse"></div>
                </div>
              </div>
            ))}
          </div>
        </Card>

        {showAdvice && (
          <Card
            className="shadow-md rounded-xl hover:shadow-lg transition-all animate-pulse"
            style={{
              background: 'rgba(255, 255, 255, 0.9)',
              borderRadius: '16px',
              backdropFilter: 'blur(8px)'
            }}
          >
            <div className="mb-4">
              <Skeleton.Input style={{ width: 120, height: 24 }} active />
            </div>
            <div className="space-y-3">
              <Skeleton active paragraph={{ rows: 4 }} title={false} />
            </div>

            <div className="mt-4">
              <div className="mb-3">
                <Skeleton.Input style={{ width: 80, height: 20 }} active />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {[1, 2].map((index) => (
                  <div key={index} className="relative w-full h-48 rounded-lg overflow-hidden bg-gray-200 animate-pulse">
                    <div className="absolute inset-0 bg-gradient-to-r from-gray-200 via-gray-300 to-gray-200 animate-shimmer"></div>
                    <div className="absolute bottom-0 left-0 right-0 bg-gray-300/60 h-8"></div>
                  </div>
                ))}
              </div>
            </div>
          </Card>
        )}


        <div className="flex flex-col gap-3 mt-4 mb-6">
          <div className="w-full h-12 bg-gray-200 rounded-full animate-pulse"></div>
          <div className="w-full h-12 bg-gray-200 rounded-full animate-pulse"></div>
        </div>
      </div>
    </div>
  );
};

export default DiagnosisSkeleton;
