'use client';
import { useRouter } from 'next/navigation';

interface ProgressBarProps {
    currentStep: number;
    totalSteps: number;
}

const ProgressBar = ({ currentStep, totalSteps }: ProgressBarProps) => {
    const router = useRouter();


    const handleStepClick = (step: number) => {

        if (step < currentStep + 1) {

            if (typeof window !== 'undefined') {
                const targetHistoryKey = `messages_step_${step + 1}`;
                const targetMessages = localStorage.getItem(targetHistoryKey);

                if (targetMessages) {
                    try {

                        JSON.parse(targetMessages);


                        localStorage.setItem('nextStepMessages', targetMessages);
                    } catch (e) {
                    }
                }
            }

            router.push(`/diagnose/${step + 1}`);
        }
    };


    const generateSteps = () => {
        const activeSteps = [];


        const completedStepsStr = typeof window !== 'undefined' ? localStorage.getItem('completedSteps') : null;
        const completedSteps = completedStepsStr ? parseInt(JSON.parse(completedStepsStr)) : 1;


        activeSteps.push({
            title: 'Step 1',
            description: '',
            completed: completedSteps >= 1,
            active: currentStep === 1,
            index: 0,
        });



        const maxStepsToShow = Math.max(completedSteps, currentStep - 1);


        for (let i = 1; i < totalSteps - 1; i++) {


            if (i <= maxStepsToShow && i < 4) {
                activeSteps.push({
                    title: `Step ${i + 1}`,
                    description: '',
                    completed: i <= completedSteps - 1,
                    active: i === currentStep - 1,
                    index: i,
                });
            }
        }



        activeSteps.push({
            title: 'Diagnosis',
            description: '',
            completed: currentStep === totalSteps,
            active: currentStep === totalSteps || currentStep === 5,
            index: totalSteps - 1,
        });

        return activeSteps;
    };

    const steps = generateSteps();
    const visibleStepsCount = steps.length;


    const completedStepsStr = typeof window !== 'undefined' ? localStorage.getItem('completedSteps') : null;
    const completedSteps = completedStepsStr ? parseInt(JSON.parse(completedStepsStr)) : 1;


    let progressWidth = '0%';


    if (currentStep === totalSteps) {
        progressWidth = '100%';
    }

    else if (visibleStepsCount > 1) {

        const stepPercentage = 100 / (visibleStepsCount - 1);
        progressWidth = `${Math.min(completedSteps * stepPercentage, 100)}%`;
    }

    return (
        <div className="w-full max-w-3xl px-2">
            <div className="relative flex items-center justify-between">
                <div className="absolute h-2 bg-gray-200 dark:bg-gray-700 top-[25px] left-0 right-0 z-0" />

                <div
                    className="absolute h-2 bg-gradient-to-r from-blue-500 to-indigo-600 top-[25px] left-0 z-0 transition-all duration-500 ease-in-out overflow-hidden"
                    style={{
                        width: progressWidth,
                        maxWidth: '100%'
                    }}
                />

                <div className="w-full flex items-center justify-between relative z-10">
                    {steps.map((step, index) => (
                        <div
                            key={index}
                            className="z-10 flex flex-col items-center group"
                            onClick={() => handleStepClick(step.index)}
                        >
                            <div
                                className={`
                                    w-14 h-14 rounded-full flex items-center justify-center transition-all duration-300
                                    ${step.completed
                                        ? 'bg-gradient-to-r from-blue-500 to-indigo-600 shadow-md shadow-blue-200 dark:shadow-blue-900/20'
                                        : step.active
                                            ? 'bg-gradient-to-r from-blue-500 to-indigo-600 ring-4 ring-blue-100 dark:ring-blue-900/30 shadow-md'
                                            : 'bg-white dark:bg-gray-800 border-2 border-gray-200 dark:border-gray-700'
                                    }
                                    ${index <= currentStep ? 'cursor-pointer hover:scale-110' : 'cursor-default'}
                                `}
                            >
                                {step.completed ? (
                                    <svg className="w-7 h-7 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
                                    </svg>
                                ) : (
                                    <span className={`text-xl font-bold ${step.active ? 'text-white' : 'text-gray-500 dark:text-gray-400'}`}>
                                        {index === steps.length - 1 ? '⭐' : step.index + 1}
                                    </span>
                                )}
                            </div>

                            <span
                                className={`mt-3 text-base font-medium transition-all duration-300
                                    ${step.active
                                        ? 'text-blue-600 dark:text-blue-400 font-bold'
                                        : step.completed
                                            ? 'text-gray-700 dark:text-gray-300'
                                            : 'text-gray-400 dark:text-gray-500'
                                    }
                                    ${index <= currentStep ? 'group-hover:scale-105' : ''}
                                `}
                            >
                                {index === steps.length - 1 ? 'Diagnosis' : `Step ${step.index + 1}`}
                            </span>
                        </div>
                    ))}
                </div>
            </div>
        </div>
    );
};

export default ProgressBar; 
