'use client';
import { ReactNode } from 'react';

interface MaterialCardProps {
    icon: ReactNode;
    title: string;
    iconColor: string;
    iconBgColor: string;
    children: ReactNode;
}

const MaterialCard = ({ icon, title, iconColor, iconBgColor, children }: MaterialCardProps) => {
    return (
        <div className="glass dark:glass-dark p-6 rounded-xl shadow-lg h-full transition-transform hover:scale-105">
            <div
                className="w-14 h-14 rounded-full flex items-center justify-center mb-4"
                style={{ backgroundColor: iconBgColor }}
            >
                {icon}
            </div>
            <h3 className="text-xl font-semibold mb-3" style={{ color: iconColor }}>
                {title}
            </h3>
            <div className="text-gray-600 dark:text-gray-300">
                {children}
            </div>
        </div>
    );
};

export default MaterialCard; 