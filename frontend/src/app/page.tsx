'use client';
import { useRouter } from 'next/navigation';
import { ThemeProvider } from '@lobehub/ui';
import { BulbOutlined, DashboardOutlined, MedicineBoxOutlined } from '@ant-design/icons';
import MaterialCard from './components/MaterialCard';
import Image from 'next/image';
import { useState, useRef } from 'react';

export default function Home() {
  const router = useRouter();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [mousePosition, setMousePosition] = useState({ x: 0, y: 0 });
  const [isHovering, setIsHovering] = useState(false);

  // Handle mouse movement, calculate the position relative to the button
  const handleMouseMove = (e: React.MouseEvent) => {
    if (!buttonRef.current) return;

    const rect = buttonRef.current.getBoundingClientRect();
    setMousePosition({
      x: e.clientX - rect.left,
      y: e.clientY - rect.top
    });
  };

  const handleStartDiagnosis = () => {
    // Clear all localStorage data to ensure starting a new consultation session
    localStorage.clear();

    // Initialize basic settings
    localStorage.setItem('totalSteps', JSON.stringify(2)); // Initially only two steps
    localStorage.setItem('completedSteps', JSON.stringify(1)); // Initially only completed first step

    // Navigate to the first step of consultation
    router.push('/diagnose/1');
  };

  return (
    <ThemeProvider>
      <div className="min-h-screen flex flex-col bg-gradient-to-br from-blue-50 to-purple-50 dark:from-slate-900 dark:to-indigo-950">
        {/* Gradient background decoration */}
        <div className="absolute top-0 left-0 w-full h-96 bg-gradient-to-r from-blue-400/20 to-purple-500/20 -z-10"></div>
        <div className="absolute bottom-0 right-0 w-96 h-96 rounded-full bg-gradient-to-r from-pink-400/20 to-orange-300/20 blur-3xl -z-10"></div>

        {/* Header area */}
        <header className="sticky top-0 z-20 glass dark:glass-dark border-b border-white/20">
          <div className="max-w-screen-xl w-full flex items-center justify-between mx-auto p-4">
            <div className="flex items-center gap-2">
              <div className="w-10 h-10 rounded-full flex items-center justify-center bg-[var(--primary)] overflow-hidden">
                <Image src="/ai-avatar.jpg" width={40} height={40} alt="AI Avatar" />
              </div>
              <span className="text-xl font-bold">Visual TCM Diagnosis System</span>
            </div>
          </div>
        </header>

        <main className="flex-grow flex flex-col items-center justify-center p-6">
          <div className="text-center max-w-3xl mb-10">
            <h1 className="text-4xl font-bold mb-4 bg-gradient-to-r from-[var(--primary)] to-[var(--accent)] bg-clip-text text-transparent">
              Visual TCM Diagnosis System
            </h1>
            <p className="text-lg mb-6 text-gray-600 dark:text-gray-300">
              Powered by AI technology, we provide intelligent consultation services to help you understand potential conditions and receive preliminary treatment recommendations.
            </p>

            <button
              ref={buttonRef}
              onClick={handleStartDiagnosis}
              onMouseMove={handleMouseMove}
              onMouseEnter={() => setIsHovering(true)}
              onMouseLeave={() => setIsHovering(false)}
              className="group relative overflow-hidden rounded-full bg-gradient-to-r from-blue-500 to-indigo-600 px-8 py-4 text-white font-medium text-lg shadow-lg hover:shadow-xl transition-all duration-300 transform hover:scale-105 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500 active:scale-95"
            >
              {isHovering && (
                <span
                  className="absolute -z-0 w-40 h-40 bg-white/20 rounded-full blur-md transform -translate-x-1/2 -translate-y-1/2 pointer-events-none transition-opacity duration-300"
                  style={{
                    left: mousePosition.x,
                    top: mousePosition.y,
                    opacity: isHovering ? 0.8 : 0
                  }}
                />
              )}

              <span className="absolute inset-0 w-full h-full bg-gradient-to-r from-white/0 via-white/30 to-white/0 -translate-x-full group-hover:animate-shimmer"></span>

              <span className="flex items-center justify-center gap-2 relative z-10">
                <MedicineBoxOutlined style={{ fontSize: '20px' }} />
                Start Consultation
              </span>

              <span className="absolute top-0 left-0 w-full h-full bg-white/10 opacity-0 group-hover:opacity-100 transition-opacity duration-300"></span>

              <span className="absolute -bottom-2 left-0 right-0 h-2 bg-black/20 blur-md transform translate-y-0 opacity-70 transition-all duration-300 group-hover:translate-y-1"></span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-8 max-w-screen-xl w-full mt-12 px-6">
            <MaterialCard
              icon={<BulbOutlined style={{ fontSize: '24px', color: 'var(--primary)' }} />}
              title="Smart Dialogue"
              iconColor="var(--primary)"
              iconBgColor="rgba(80, 97, 255, 0.1)"
            >
              Through natural language interaction, the system guides you to describe symptoms and asks key questions, just like talking to a real doctor.
            </MaterialCard>

            <MaterialCard
              icon={<DashboardOutlined style={{ fontSize: '24px', color: 'var(--secondary)' }} />}
              title="Visual Diagnosis"
              iconColor="var(--secondary)"
              iconBgColor="rgba(102, 187, 106, 0.1)"
            >
              The system generates real-time diagnostic mind maps to help you understand the diagnostic thinking process and disease correlations.
            </MaterialCard>

            <MaterialCard
              icon={<MedicineBoxOutlined style={{ fontSize: '24px', color: 'var(--accent)' }} />}
              title="AI Diagnosis"
              iconColor="var(--accent)"
              iconBgColor="rgba(255, 64, 129, 0.1)"
            >
              The system analyzes potential conditions based on your symptoms and provides treatment recommendations and preventive measures.
            </MaterialCard>
          </div>
        </main>

        <footer className="glass dark:glass-dark border-t border-white/20 p-6 text-center text-sm text-gray-500">
          © {new Date().getFullYear()} Visual TCM Diagnosis System - For reference only, not a substitute for professional medical diagnosis
        </footer>
      </div>
    </ThemeProvider>
  );
}

