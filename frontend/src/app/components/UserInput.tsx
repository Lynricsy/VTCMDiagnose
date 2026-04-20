'use client';
import { useState, useRef } from 'react';
import { Button } from 'antd';
import { SendOutlined } from '@ant-design/icons';

interface UserInputProps {
    onSubmit: (text: string) => void;
    isLoading?: boolean;
}

const UserInput = ({ onSubmit, isLoading = false }: UserInputProps) => {
    const [inputValue, setInputValue] = useState('');
    const textareaRef = useRef<HTMLTextAreaElement>(null);

    const handleSubmit = () => {
        if (inputValue.trim() && !isLoading) {
            onSubmit(inputValue.trim());
            setInputValue('');

            // Reset the height of the text area
            if (textareaRef.current) {
                textareaRef.current.style.height = 'auto';
            }
        }
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            handleSubmit();
        }
    };

    // Automatically adjust the height of the text area
    const handleTextareaChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
        const textarea = e.target;
        setInputValue(textarea.value);

        // Automatically adjust the height
        textarea.style.height = 'auto';
        textarea.style.height = `${Math.min(textarea.scrollHeight, 200)}px`; // Maximum height of 200px
    };

    return (
        <div className="w-full mx-auto relative">
            <div className="bg-white/90 dark:bg-slate-800/90 rounded-xl border border-gray-200 dark:border-gray-700 shadow-md relative">
                <textarea
                    ref={textareaRef}
                    className="w-full bg-transparent outline-none resize-none py-5 px-6 pr-16 text-gray-800 dark:text-gray-200 text-xl"
                    placeholder="Please describe your symptoms..."
                    rows={1}
                    value={inputValue}
                    onChange={handleTextareaChange}
                    onKeyDown={handleKeyDown}
                    disabled={isLoading}
                    style={{
                        minHeight: '72px',
                        maxHeight: '300px',
                        fontSize: '1.5rem',
                        lineHeight: '2rem'
                    }}
                />

                <div className="absolute bottom-4 right-4">
                    <Button
                        className="flex-shrink-0 rounded-full w-14 h-14 flex items-center justify-center shadow-sm hover:shadow-md transition-all"
                        type="primary"
                        icon={<SendOutlined style={{ fontSize: '22px' }} />}
                        onClick={handleSubmit}
                        size="large"
                        disabled={!inputValue.trim() || isLoading}
                        loading={isLoading}
                        style={{
                            background: 'var(--primary)',
                            borderColor: 'var(--primary)'
                        }}
                    />
                </div>
            </div>
            <div className="text-base text-gray-500 text-center mt-3">
                Press Enter to send / Shift + Enter for new line
            </div>
        </div>
    );
};

export default UserInput; 