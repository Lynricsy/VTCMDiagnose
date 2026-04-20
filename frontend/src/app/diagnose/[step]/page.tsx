'use client';
import { useEffect, useState, useCallback, useLayoutEffect, useRef } from 'react';
import { useParams, useRouter } from 'next/navigation';
import ProgressBar from '@/app/components/ProgressBar';
import ChatMessage from '@/app/components/ChatMessage';
import UserInput from '@/app/components/UserInput';
import MindMap from '@/app/components/MindMap';
import DiagnosisResult from '@/app/components/DiagnosisResult';
import ApiService, { NextSymptomResponse, AIResponse } from '@/app/services/api';
import Image from 'next/image';
import SkeletonMessage from '@/app/components/SkeletonMessage';
import type { SymptomMention } from '@/app/services/api';

interface Message {
    role: 'user' | 'assistant';
    content: string;
    thinking?: Array<{ title: string; content: string }>;
    extractedKeywords?: string[];
    extractedMentions?: SymptomMention[];
}

interface Disease {
    name: string;
    probability: number;
    description: string;
    treatments: string[];
}

// Save last API response data
interface SessionState {
    nextSymptomResponse?: NextSymptomResponse;
    extractedSymptoms?: string[];
}

// The function to convert knowledge graph data to HTML is no longer needed because the backend directly returns HTML

const fetchDiagnosisResult = async (minTimestampISO?: string): Promise<Disease[]> => {
    try {


        const saved = typeof window !== 'undefined' ? localStorage.getItem('sessionState') : null;
        let scores: Record<string, number> | undefined;
        const requireFresh = !!minTimestampISO;
        const minTs = minTimestampISO ? new Date(minTimestampISO).getTime() : 0;

        if (saved && !requireFresh) {
            try {
                const parsed = JSON.parse(saved) as { nextSymptomResponse?: { scores?: Record<string, number> } };
                scores = parsed?.nextSymptomResponse?.scores;
            } catch (e) {
            }
        }


        if (!scores || Object.keys(scores).length === 0) {


            const possibleSources = [
                'last_next_symptom_response',
                'current_symptom_response',
                'diagnosis_scores',
                'final_scores'
            ];

            for (const source of possibleSources) {
                const data = localStorage.getItem(source);
                if (data) {
                    try {
                        const parsed = JSON.parse(data);
                        const hasScores = parsed.scores && Object.keys(parsed.scores).length > 0;
                        if (!hasScores) continue;

                        if (requireFresh) {
                            const ts = parsed.timestamp ? new Date(parsed.timestamp).getTime() : 0;
                            if (!ts || ts < minTs) {
                                continue;
                            }
                        }

                        scores = parsed.scores;
                        break;
                    } catch (e) {
                    }
                }
            }


            if (!scores || Object.keys(scores).length === 0) {
                return [];
            }
        }


        if ((!scores || Object.keys(scores).length === 0) && requireFresh) {
            return [];
        }


        const diseases = Object.entries(scores).map(([name, count]) => {
            const matchCount = typeof count === 'number' ? count : Number(count);


            const getDiseaseTreatments = (diseaseName: string): string[] => {

                const commonTreatments = [
                    'Please seek medical attention promptly and follow doctor\'s guidance',
                    'Take medications as prescribed by your doctor',
                    'Get adequate rest and sleep',
                    'Pay attention to diet, avoid spicy and irritating foods',
                    'Engage in moderate exercise to strengthen your constitution'
                ];


                if (diseaseName.toLowerCase().includes('cold') || diseaseName.toLowerCase().includes('wind-cold')) {
                    return [
                        'Drink warm water and stay warm',
                        'Take cold medicine to relieve symptoms',
                        'Rest well and avoid overexertion',
                        'Eat light, easily digestible foods'
                    ];
                } else if (diseaseName.toLowerCase().includes('stomach') || diseaseName.toLowerCase().includes('digest')) {
                    return [
                        'Eat regularly, small portions frequently',
                        'Avoid spicy and greasy foods',
                        'Take stomach medicine as needed for relief',
                        'Keep a positive mood and reduce stress'
                    ];
                }

                return commonTreatments;
            };

            return {
                name,
                probability: Math.max(0, matchCount),
                description: `Based on your symptom analysis, ${name} matched ${matchCount} symptoms. Higher match count indicates higher possibility. Please consult a professional doctor for accurate diagnosis.`,
                treatments: getDiseaseTreatments(name)
            };
        }).sort((a, b) => b.probability - a.probability);

        return diseases;

    } catch (error) {
        return [];
    }
};

const MAX_STEPS = 5; // Maximum possible steps, step 5 is the confirmation step

export default function DiagnosePage() {
    const router = useRouter();
    const params = useParams();
    const step = parseInt(params.step as string, 10) || 1;

    const [messages, setMessages] = useState<Message[]>([]);
    const [loading, setLoading] = useState(false);
    const [mindMapHtml, setMindMapHtml] = useState('');
    const [totalSteps, setTotalSteps] = useState(2);
    const [diagnosisResults, setDiagnosisResults] = useState<Disease[]>([]);
    const [diagnosisLoading, setDiagnosisLoading] = useState(false);
    const [sessionState, setSessionState] = useState<SessionState>({});

    const [adviceHtml, setAdviceHtml] = useState<string>('');

    const [adviceSourcesHtml, setAdviceSourcesHtml] = useState<string>('');
    const [adviceImages, setAdviceImages] = useState<Array<{ prompt: string; imageUrl?: string; localPath?: string }>>([]);
    const [adviceLoading, setAdviceLoading] = useState<boolean>(false);
    const [adviceFetchedFor, setAdviceFetchedFor] = useState<string | null>(null);
    const [aiResponseLoading, setAiResponseLoading] = useState(false);
    const [partialAIResponse, setPartialAIResponse] = useState<Partial<AIResponse> | null>(null);
    const [sessionId, setSessionId] = useState<string>('');
    const adviceInProgressRef = useRef(false);

    const [graphLoading, setGraphLoading] = useState(false);


    useEffect(() => {

        if (typeof window === 'undefined') return;


        const storedSessionId = localStorage.getItem('sessionId') || `session-${Date.now()}`;
        setSessionId(storedSessionId);
        if (!localStorage.getItem('sessionId')) {
            localStorage.setItem('sessionId', storedSessionId);
        }


        const storedSessionState = localStorage.getItem('sessionState');
        if (storedSessionState) {
            try {
                setSessionState(JSON.parse(storedSessionState));
            } catch (error) {
                setSessionState({});
            }
        }


        const stepKey = `messages_step_${step}`;
        const storedMessages = localStorage.getItem(stepKey);
        if (storedMessages) {
            try {
                const parsedMessages = JSON.parse(storedMessages) as Message[];


                let userMsg: Message | null = null;
                let aiMsg: Message | null = null;


                for (let i = parsedMessages.length - 1; i >= 0; i--) {
                    if (parsedMessages[i].role === 'user' && !userMsg) {
                        userMsg = parsedMessages[i];
                    }
                    if (parsedMessages[i].role === 'assistant' && !aiMsg) {
                        aiMsg = parsedMessages[i];
                    }
                    if (userMsg && aiMsg) break;
                }


                const cleanedMessages: Message[] = [];
                if (userMsg) cleanedMessages.push(userMsg);
                if (aiMsg) cleanedMessages.push(aiMsg);


                localStorage.setItem(stepKey, JSON.stringify(cleanedMessages));


                const updatedMessages = cleanedMessages.map(msg => {
                    if (msg.role === 'user' && (!msg.extractedKeywords || !msg.extractedMentions)) {

                        const extractedHighlightStr = localStorage.getItem('extracted_symptoms_highlight')
                            || localStorage.getItem('extracted_symptoms');
                        const extractedMentionsStr = localStorage.getItem('extracted_symptom_mentions');
                        let extractedKeywords = msg.extractedKeywords;
                        let extractedMentions = msg.extractedMentions;

                        if (extractedHighlightStr) {
                            try {
                                const parsedKeywords = JSON.parse(extractedHighlightStr);
                                if (Array.isArray(parsedKeywords)) {
                                    extractedKeywords = parsedKeywords;
                                }
                            } catch (e) {
                            }
                        }

                        if (extractedMentionsStr) {
                            try {
                                const parsedMentions = JSON.parse(extractedMentionsStr);
                                if (Array.isArray(parsedMentions)) {
                                    extractedMentions = parsedMentions as SymptomMention[];
                                }
                            } catch (e) {
                            }
                        }

                        return { ...msg, extractedKeywords, extractedMentions };
                    }
                    return msg;
                });

                setMessages(updatedMessages);
            } catch (error) {
                setMessages([]);
            }
        } else {
            setMessages([]);
        }
    }, [step]);


    useEffect(() => {

        const savedSessionId = localStorage.getItem('sessionId');
        if (savedSessionId) {
            setSessionId(savedSessionId);
        } else {

            const newSessionId = `session_${Date.now()}`;
            setSessionId(newSessionId);
            localStorage.setItem('sessionId', newSessionId);
        }
    }, []);


    useEffect(() => {

        const savedTotalSteps = localStorage.getItem('totalSteps');
        const hasInteracted = localStorage.getItem('hasInteracted') === 'true';


        if (step === 1 && !hasInteracted) {
            setTotalSteps(2);
            localStorage.setItem('totalSteps', JSON.stringify(2));

            localStorage.setItem('completedSteps', JSON.stringify(1));
            return;
        }


        const completedStepsStr = localStorage.getItem('completedSteps');
        if (!completedStepsStr) {
            localStorage.setItem('completedSteps', JSON.stringify(1));
        } else {

            const completedSteps = Math.max(JSON.parse(completedStepsStr), step - 1);
            localStorage.setItem('completedSteps', JSON.stringify(completedSteps));
        }


        const minTotalSteps = Math.max(step + 1, 3);

        if (savedTotalSteps) {
            try {
                const parsedTotalSteps = JSON.parse(savedTotalSteps);

                if (parsedTotalSteps < minTotalSteps) {
                    setTotalSteps(minTotalSteps);
                    localStorage.setItem('totalSteps', JSON.stringify(minTotalSteps));
                } else {
                    setTotalSteps(parsedTotalSteps);
                }
            } catch (e) {
                setTotalSteps(minTotalSteps);
                localStorage.setItem('totalSteps', JSON.stringify(minTotalSteps));
            }
        } else {

            setTotalSteps(minTotalSteps);
            localStorage.setItem('totalSteps', JSON.stringify(minTotalSteps));
        }
    }, [step]);


    useLayoutEffect(() => {
        try {
            if (step === MAX_STEPS) {
                const shouldShowDiagnosis = typeof window !== 'undefined' && localStorage.getItem('show_diagnosis') === 'true';
                const isAIProcessing = typeof window !== 'undefined' && localStorage.getItem('ai_thinking') === 'true';
                if (shouldShowDiagnosis || isAIProcessing) {

                    setDiagnosisResults([]);
                    setDiagnosisLoading(true);
                }
            }
        } catch {}
    }, [step]);


    useEffect(() => {

        setMindMapHtml('');


        const historyKey = `messages_step_${step}`;
        const historyMessages = localStorage.getItem(historyKey);


        const currentMessages = localStorage.getItem('current_messages');


        const currentStepGraphKey = `graph_step_${step}`;
        const currentStepGraph = localStorage.getItem(currentStepGraphKey);


        const isAIThinking = localStorage.getItem('ai_thinking');


        if (currentMessages) {
            try {
                const parsedMessages = JSON.parse(currentMessages) as Message[];
                setMessages(parsedMessages);

                localStorage.removeItem('current_messages');
            } catch (e) {
            }
        } else if (historyMessages) {

            try {
                const parsedMessages = JSON.parse(historyMessages) as Message[];


                if (parsedMessages.length >= 2) {

                    let userMsg = null;
                    let aiMsg = null;


                    for (let i = parsedMessages.length - 1; i >= 0; i--) {
                        if (parsedMessages[i].role === 'assistant' && !aiMsg) {
                            aiMsg = parsedMessages[i];
                        }
                        if (parsedMessages[i].role === 'user' && !userMsg) {
                            userMsg = parsedMessages[i];
                        }

                        if (userMsg && aiMsg) break;
                    }


                    const finalMessages = [];
                    if (userMsg) finalMessages.push(userMsg);
                    if (aiMsg) finalMessages.push(aiMsg);

                    setMessages(finalMessages);
                } else {

                    setMessages(parsedMessages);
                }
            } catch (e) {
            }
        }



        if (isAIThinking === 'true' || (!historyMessages && step > 1)) {
            setLoading(true);
            setAiResponseLoading(true);


            const userMsg = localStorage.getItem('user_message');
            if (userMsg && messages.length === 0) {
                const userMessage: Message = {
                    role: 'user',
                    content: userMsg
                };
                setMessages([userMessage]);
            }


            const checkForNewData = () => {
                const latestMessages = localStorage.getItem(historyKey);
                const latestGraph = localStorage.getItem(currentStepGraphKey);


                if (latestMessages && latestGraph) {
                    try {
                        const parsedMessages = JSON.parse(latestMessages) as Message[];
                        setMessages(parsedMessages);
                        setMindMapHtml(latestGraph);
                        setLoading(false);
                        setAiResponseLoading(false);


                        localStorage.removeItem('ai_thinking');
                        return;
                    } catch (e) {
                    }
                }


                if (latestMessages && !latestGraph) {
                    try {
                        const parsedMessages = JSON.parse(latestMessages) as Message[];
                        setMessages(parsedMessages);


                        setTimeout(checkForNewData, 5000);
                    } catch (e) {
                        setTimeout(checkForNewData, 5000);
                    }
                }

                else if (!latestMessages && latestGraph) {
                    setMindMapHtml(latestGraph);


                    setTimeout(checkForNewData, 5000);
                }

                else {

                    setTimeout(checkForNewData, 5000);
                }
            };


            checkForNewData();
        } else {



            if (currentStepGraph) {

                setMindMapHtml(currentStepGraph);
            } else {

                const savedGraphData = localStorage.getItem('graphData');
                if (savedGraphData) {
                    try {

                        if (savedGraphData.startsWith('<!DOCTYPE html>') ||
                            savedGraphData.startsWith('<html>')) {
                            setMindMapHtml(savedGraphData);

                            localStorage.setItem(currentStepGraphKey, savedGraphData);
                        } else {

                            const parsedData = JSON.parse(savedGraphData);
                            if (typeof parsedData === 'string') {

                                setMindMapHtml(parsedData);

                                localStorage.setItem(currentStepGraphKey, parsedData);
                            }

                        }

                        localStorage.removeItem('graphData');
                    } catch (e) {

                    }
                } else {

                    if (step > 1) {
                        const prevStepGraphKey = `graph_step_${step - 1}`;
                        const prevStepGraph = localStorage.getItem(prevStepGraphKey);

                        if (prevStepGraph) {

                            setMindMapHtml(prevStepGraph);

                            localStorage.setItem(currentStepGraphKey, prevStepGraph);
                        }

                    }

                }
            }


            const savedMessages = localStorage.getItem('nextStepMessages');
            const savedSessionState = localStorage.getItem('sessionState');



            if (savedMessages && !currentMessages) {
                try {
                    const parsedMessages = JSON.parse(savedMessages) as Message[];



                    setMessages(parsedMessages);


                    localStorage.setItem(historyKey, savedMessages);

                    localStorage.removeItem('nextStepMessages');
                } catch (e) {
                }
            }

            if (savedSessionState) {
                try {
                    const parsedSessionState = JSON.parse(savedSessionState) as SessionState;
                    setSessionState(parsedSessionState);

                    localStorage.removeItem('sessionState');
                } catch (e) {
                }
            }
        }


        if (step === MAX_STEPS) {
            const shouldShowDiagnosis = localStorage.getItem('show_diagnosis') === 'true';
            const isAIProcessing = localStorage.getItem('ai_thinking') === 'true';

            if (shouldShowDiagnosis) {


                if (isAIProcessing) {

                    setDiagnosisLoading(true);
                    setDiagnosisResults([]);


                    const checkAIProcessing = () => {
                        const stillProcessing = localStorage.getItem('ai_thinking') === 'true';

                        if (!stillProcessing) {


                            const startedAt = localStorage.getItem('final_request_started_at') || undefined;
                            fetchDiagnosisResult(startedAt)
                                .then(results => {
                                    setDiagnosisResults(results);

                                    localStorage.removeItem('show_diagnosis');
                                })
                                .catch(error => {
                                })
                                .finally(() => {
                                    setDiagnosisLoading(false);
                                });
                        } else {

                            setTimeout(checkAIProcessing, 1000);
                        }
                    };


                    setTimeout(checkAIProcessing, 500);
                } else {

                    setDiagnosisLoading(true);
                    const startedAt = localStorage.getItem('final_request_started_at') || undefined;
                    fetchDiagnosisResult(startedAt)
                        .then(results => {
                            setDiagnosisResults(results);

                            localStorage.removeItem('show_diagnosis');
                        })
                        .catch(error => {
                        })
                        .finally(() => {
                            setDiagnosisLoading(false);
                        });
                }
            } else if (diagnosisResults.length === 0) {


                const startedAt = localStorage.getItem('final_request_started_at');
                const hasFreshScores = () => {
                    try {
                        const s = localStorage.getItem('diagnosis_scores');
                        if (!s) return false;
                        const parsed = JSON.parse(s);
                        const ts = parsed?.timestamp ? new Date(parsed.timestamp).getTime() : 0;
                        return startedAt ? ts >= new Date(startedAt).getTime() : ts > 0;
                    } catch { return false; }
                };
                if (startedAt && !hasFreshScores()) {
                    setDiagnosisLoading(true);
                    const wait = () => {
                        if (hasFreshScores()) {
                            const sa = localStorage.getItem('final_request_started_at') || undefined;
                            fetchDiagnosisResult(sa)
                                .then(r => setDiagnosisResults(r))
                                .finally(() => setDiagnosisLoading(false));
                        } else {
                            setTimeout(wait, 800);
                        }
                    };
                    wait();
                } else {
                    setDiagnosisLoading(true);
                    fetchDiagnosisResult()
                        .then(results => {
                            setDiagnosisResults(results);
                        })
                        .catch(error => {
                        })
                        .finally(() => {
                            setDiagnosisLoading(false);
                        });
                }
            } else {
            }
        }


        return () => {

            localStorage.removeItem('polling_start_time');
        };
    }, [step, messages.length, diagnosisResults.length]);


    const buildAdviceQuestion = useCallback((lastUserMsg: string) => {

        let currentSymptoms = sessionState?.nextSymptomResponse?.current_symptoms || [];
        let deniedSymptoms = sessionState?.nextSymptomResponse?.denied_symptoms || [];

        try {
            const savedSession = localStorage.getItem('sessionState');
            if (savedSession) {
                const parsed = JSON.parse(savedSession) as { nextSymptomResponse?: { current_symptoms?: string[]; denied_symptoms?: string[]; scores?: Record<string, number> } };
                if ((parsed.nextSymptomResponse?.current_symptoms || []).length > 0) {
                    currentSymptoms = parsed.nextSymptomResponse!.current_symptoms!;
                }
                if ((parsed.nextSymptomResponse?.denied_symptoms || []).length > 0) {
                    deniedSymptoms = parsed.nextSymptomResponse!.denied_symptoms!;
                }
            }

            const allDenied = localStorage.getItem('all_denied_symptoms');
            if (allDenied) {
                try {
                    const parsedAll: string[] = JSON.parse(allDenied);
                    if (Array.isArray(parsedAll) && parsedAll.length > 0) {
                        const merged = Array.from(new Set([...(deniedSymptoms || []), ...parsedAll].map(s => (s || '').toString().trim()).filter(Boolean)));
                        deniedSymptoms = merged;
                    }
                } catch {}
            }
        } catch {}
        const scoresFromSession = sessionState?.nextSymptomResponse?.scores || {};

        let extractedSymptoms: string[] = [];
        try {
            const extracted = localStorage.getItem('extracted_symptoms');
            if (extracted) extractedSymptoms = JSON.parse(extracted);
        } catch {}


        let diseaseScores: Record<string, number> = { ...scoresFromSession };
        try {
            if (Object.keys(diseaseScores).length === 0) {
                const diagStr = localStorage.getItem('diagnosis_scores') || localStorage.getItem('final_scores') || localStorage.getItem('last_next_symptom_response');
                if (diagStr) {
                    const parsed = JSON.parse(diagStr) as { scores?: Record<string, number> };
                    if (parsed?.scores) diseaseScores = parsed.scores;
                }
            }
        } catch {}

        const topEntries = Object.entries(diseaseScores)
            .sort((a, b) => (b[1] || 0) - (a[1] || 0))
            .slice(0, 8);
        const topDiseasesText = topEntries.length > 0
            ? topEntries.map(([name, count]) => `${name} (matched symptoms: ${count})`).join(', ')
            : '';

        const parts: string[] = [];
        parts.push('Based on the following patient consultation information, please provide structured, comprehensive, and specific personalized recommendations:');
        parts.push(`I. Chief Complaint: ${lastUserMsg}`);
        if (extractedSymptoms.length > 0) {
            parts.push(`II. Symptoms extracted from chief complaint: ${extractedSymptoms.join(', ')}`);
        }
        if (currentSymptoms.length > 0 || deniedSymptoms.length > 0) {
            if (currentSymptoms.length > 0) parts.push(`III. Confirmed symptoms: ${currentSymptoms.join(', ')}`);
            if (deniedSymptoms.length > 0) parts.push(`IV. Denied symptoms: ${deniedSymptoms.join(', ')}`);
        }
        if (topDiseasesText) {
            parts.push(`V. Model-predicted possible conditions and match scores (for reference): ${topDiseasesText}`);
        }

        try {
            const context = {
                main_complaint: lastUserMsg,
                extracted_symptoms: extractedSymptoms,
                current_symptoms: currentSymptoms,
                denied_symptoms: deniedSymptoms,
                disease_scores: diseaseScores
            };
            parts.push('Appendix: Context (JSON, for reference, use as needed):');
            parts.push(JSON.stringify(context));
        } catch {}

        parts.push('Please output in the following structure:');
        parts.push('1) Preliminary analysis and possible diagnosis (explain reasoning, cite symptom evidence);');
        parts.push('2) Warning signs to watch for (when to seek immediate medical attention);');
        parts.push('3) Home care recommendations (key points for diet, rest, monitoring, with actionable checklist);');
        parts.push('4) Recommended examinations/tests (necessity and purpose, priority suggestions);');
        parts.push('5) Medical consultation advice (recommended department, whether specialist referral is needed);');
        parts.push('6) Precautions and follow-up recommendations (including medication notes and contraindications, avoid diagnostic bias).');

        return parts.join('\n');
    }, [sessionState?.nextSymptomResponse]);


    useEffect(() => {
        if (step !== MAX_STEPS) return;

        const lastUser = localStorage.getItem('user_message') || '';
        if (!lastUser) {
            setAdviceLoading(false);
            return;
        }

        // already fetched for this user
        if (adviceFetchedFor === lastUser) {
            setAdviceLoading(false);
            return;
        }
        if (adviceInProgressRef.current) return;

        adviceInProgressRef.current = true;
        setAdviceLoading(true);

        const fallbackAdviceText = `### Personalized Recommendations\n\nSorry, personalized recommendations are temporarily unavailable. Please note the following general advice:\n\n- **Maintain good daily routines** - Regular sleep, adequate rest\n- **Exercise appropriately to strengthen constitution** - Choose suitable exercise methods\n- **Balanced diet, adequate nutrition** - Diverse foods, reasonable combinations\n- **If symptoms persist or worsen, seek medical attention promptly** - Seek professional medical help in time\n\n> 💡 **Reminder**: The above are general recommendations. Please consult a professional doctor for specific treatment plans.`;

        const startedAt = localStorage.getItem('final_request_started_at');
        const scoreWaitStartAt = Date.now();
        const MAX_SCORE_WAIT_MS = 12000;
        const isFreshScoresReady = () => {
            try {
                const s = localStorage.getItem('diagnosis_scores') || localStorage.getItem('final_scores');
                if (!s) return false;
                const parsed = JSON.parse(s);
                const hasScores = parsed && parsed.scores && Object.keys(parsed.scores).length > 0;
                if (!hasScores) return false;
                if (!startedAt) return true; // no freshness requirement
                const ts = parsed.timestamp ? new Date(parsed.timestamp).getTime() : 0;
                return ts >= new Date(startedAt).getTime();
            } catch { return false; }
        };

        let pollTimer: ReturnType<typeof setTimeout> | null = null;
        let waitingForScores = false;
        const maybeFetch = async () => {
            pollTimer = null;

            const freshScoresReady = isFreshScoresReady();
            const waitTimedOut = Date.now() - scoreWaitStartAt >= MAX_SCORE_WAIT_MS;
            if (!freshScoresReady && !waitTimedOut) {
                waitingForScores = true;
                // Poll until fresh scores present
                pollTimer = setTimeout(maybeFetch, 500);
                return;
            }

            waitingForScores = false;
            try {
                if (!freshScoresReady && waitTimedOut) {
                }
                const question = buildAdviceQuestion(lastUser);
                const advice = await ApiService.getAdvice(question);
                const renderedAdvice = (advice.html && advice.html.trim())
                    ? advice.html
                    : advice.answerText;
                if (renderedAdvice && renderedAdvice.trim()) setAdviceHtml(renderedAdvice);
                else setAdviceHtml(fallbackAdviceText);
                if (advice.sourcesHtml) setAdviceSourcesHtml(advice.sourcesHtml); else setAdviceSourcesHtml('');
                setAdviceImages(advice.imageResults && advice.imageResults.length > 0 ? advice.imageResults : []);
                setAdviceFetchedFor(lastUser);
            } catch (error) {
                setAdviceHtml(fallbackAdviceText);
                setAdviceImages([]);
            } finally {
                setAdviceLoading(false);
                adviceInProgressRef.current = false;
            }
        };

        // Start polling and fetch when ready
        maybeFetch();

        return () => {
            if (pollTimer) clearTimeout(pollTimer);
            if (waitingForScores) {
                adviceInProgressRef.current = false;
                setAdviceLoading(false);
            }
        };
    }, [step, adviceFetchedFor, buildAdviceQuestion]);


    const handleUserMessage = async (message: string) => {

        if (loading) return;


        const userMessage: Message = {
            role: 'user',
            content: message
        };


        setMessages([...messages, userMessage]);


        localStorage.setItem('hasInteracted', 'true');


        const nextStep = step < totalSteps ? step + 1 : step;


        const currentSessionId = sessionId || 'default-session';


        if (step >= MAX_STEPS) return;


        const hasInteracted = localStorage.getItem('hasInteracted') === 'true';


        if (hasInteracted && step < totalSteps) {

            localStorage.setItem('ai_thinking', 'true');


            const currentStepKey = `messages_step_${step}`;
            localStorage.setItem(currentStepKey, JSON.stringify([...messages, userMessage]));


            const completedStepsStr = localStorage.getItem('completedSteps');
            const currentCompletedSteps = completedStepsStr ? JSON.parse(completedStepsStr) : 1;


            if (step > currentCompletedSteps) {
                localStorage.setItem('completedSteps', JSON.stringify(step));
            }


            if (totalSteps <= nextStep) {
                const newTotalSteps = nextStep + 1;
                setTotalSteps(newTotalSteps);
                localStorage.setItem('totalSteps', JSON.stringify(newTotalSteps));
            }


            if (step === MAX_STEPS - 1) {


                localStorage.setItem('user_message', message);
                localStorage.setItem('current_step', step.toString());
                localStorage.setItem('current_messages', JSON.stringify([...messages, userMessage]));


                localStorage.setItem('show_diagnosis', 'true');
                localStorage.setItem('ai_thinking', 'true');
                localStorage.setItem('final_request_started_at', new Date().toISOString());
                localStorage.setItem('final_update_done', 'false');


                setDiagnosisResults([]);
                setDiagnosisLoading(true);


                router.push(`/diagnose/${MAX_STEPS}`);


                setTimeout(async () => {
                    try {


                        const { symptoms, highlightKeywords, highlightMentions } = await ApiService.extractSymptomsBundle(message);

                        // Save extracted English symptoms for advice generation and highlighting
                        localStorage.setItem('extracted_symptoms', JSON.stringify(symptoms));
                        localStorage.setItem('extracted_symptoms_highlight', JSON.stringify(highlightKeywords));
                        localStorage.setItem('extracted_symptom_mentions', JSON.stringify(highlightMentions));


                        await new Promise<void>((resolve, reject) => {

                            ApiService.pollForFinalDiagnosis(
                                currentSessionId,
                                message,
                                sessionState,
                                (finalResponse) => {
                                    try {

                                        const aiResponse: Message = {
                                            role: 'assistant',
                                            content: finalResponse.message.content,
                                            thinking: finalResponse.message.thinking
                                        };

                                          const latestUserMessage: Message = {
                                              role: 'user',
                                              content: message,
                                              extractedKeywords: highlightKeywords,
                                              extractedMentions: highlightMentions
                                          };


                                        const currentStepKey = `messages_step_${step}`;
                                        localStorage.setItem(currentStepKey, JSON.stringify([latestUserMessage, aiResponse]));

                                        const nextStepKey = `messages_step_${MAX_STEPS}`;
                                        localStorage.setItem(nextStepKey, JSON.stringify([latestUserMessage, aiResponse]));

                                         const newSessionState: SessionState = {
                                             nextSymptomResponse: finalResponse.nextResponse,
                                             extractedSymptoms: symptoms
                                         };
                                         localStorage.setItem('sessionState', JSON.stringify(newSessionState));

                                        // Save final diagnosis scores
                                        if (finalResponse.nextResponse.scores) {
                                            const finalPayload = {
                                                scores: finalResponse.nextResponse.scores,
                                                timestamp: new Date().toISOString(),
                                                currentSymptoms: finalResponse.nextResponse.current_symptoms,
                                                deniedSymptoms: finalResponse.nextResponse.denied_symptoms
                                            };
                                            localStorage.setItem('diagnosis_scores', JSON.stringify(finalPayload));
                                            localStorage.setItem('final_scores', JSON.stringify(finalPayload));
                                        }


                                        try {
                                            const prev = localStorage.getItem('all_denied_symptoms');
                                            const prevList: string[] = prev ? JSON.parse(prev) : [];
                                            const curList: string[] = finalResponse.nextResponse.denied_symptoms || [];
                                            const merged = Array.from(new Set([...(prevList || []), ...(curList || [])].map(s => (s || '').toString().trim()).filter(Boolean)));
                                            localStorage.setItem('all_denied_symptoms', JSON.stringify(merged));
                                        } catch {}


                                        localStorage.removeItem('ai_thinking');
                                        localStorage.setItem('final_update_done', 'true');

                                        resolve();
                                    } catch (error) {
                                        reject(error);
                                    }
                                }
                            );
                        });


                    } catch (error) {
                        localStorage.removeItem('ai_thinking');
                    }
                }, 100);

                return;
            } else {


                localStorage.setItem('user_message', message);
                localStorage.setItem('current_step', step.toString());

                localStorage.setItem('current_messages', JSON.stringify([...messages, userMessage]));


                router.push(`/diagnose/${nextStep}`);


                setTimeout(async () => {
                    try {

                        const { symptoms, highlightKeywords, highlightMentions } = await ApiService.extractSymptomsBundle(message);

                        localStorage.setItem('extracted_symptoms', JSON.stringify(symptoms));
                        localStorage.setItem('extracted_symptoms_highlight', JSON.stringify(highlightKeywords));
                        localStorage.setItem('extracted_symptom_mentions', JSON.stringify(highlightMentions));


                        await ApiService.pollForAIResponse(
                            currentSessionId,
                            message,
                            sessionState,

                            () => { },

                            (finalResponse) => {
                                const aiResponse: Message = {
                                    role: 'assistant',
                                    content: finalResponse.message.content,
                                    thinking: finalResponse.message.thinking
                                };


                                  const latestUserMessage: Message = {
                                      role: 'user',
                                      content: message,
                                      extractedKeywords: highlightKeywords,
                                      extractedMentions: highlightMentions
                                  };


                                const currentStepKey = `messages_step_${step}`;
                                localStorage.setItem(currentStepKey, JSON.stringify([latestUserMessage, aiResponse]));

                                const nextStepKey = `messages_step_${nextStep}`;
                                localStorage.setItem(nextStepKey, JSON.stringify([latestUserMessage, aiResponse]));

                                 const newSessionState: SessionState = {
                                     nextSymptomResponse: finalResponse.nextResponse,
                                     extractedSymptoms: symptoms
                                 };
                                 localStorage.setItem('sessionState', JSON.stringify(newSessionState));


                                if (finalResponse.nextResponse.scores) {
                                    localStorage.setItem('diagnosis_scores', JSON.stringify({
                                        scores: finalResponse.nextResponse.scores,
                                        timestamp: new Date().toISOString(),
                                        currentSymptoms: finalResponse.nextResponse.current_symptoms,
                                        deniedSymptoms: finalResponse.nextResponse.denied_symptoms
                                    }));
                                }


                                try {
                                    const prev = localStorage.getItem('all_denied_symptoms');
                                    const prevList: string[] = prev ? JSON.parse(prev) : [];
                                    const curList: string[] = finalResponse.nextResponse.denied_symptoms || [];
                                    const merged = Array.from(new Set([...(prevList || []), ...(curList || [])].map(s => (s || '').toString().trim()).filter(Boolean)));
                                    localStorage.setItem('all_denied_symptoms', JSON.stringify(merged));
                                } catch {}


                                localStorage.removeItem('ai_thinking');
                            },

                            (graphData) => {
                                const currentGraphKey = `graph_step_${step}`;
                                localStorage.setItem(currentGraphKey, graphData);

                                const nextGraphKey = `graph_step_${nextStep}`;
                                localStorage.setItem(nextGraphKey, graphData);

                                localStorage.setItem('graphData', graphData);
                            }
                        );
                    } catch (error) {
                        localStorage.removeItem('ai_thinking');
                    }
                }, 100);

                return;
            }
        }



        setLoading(true);
        setAiResponseLoading(true);
        setPartialAIResponse(null);

        try {

            const { symptoms, highlightKeywords, highlightMentions } = await ApiService.extractSymptomsBundle(message);

            const updatedUserMessage: Message = {
                ...userMessage,
                extractedKeywords: highlightKeywords,
                extractedMentions: highlightMentions
            };

            const updatedMessages = [...messages.slice(0, -1), updatedUserMessage];
            setMessages(updatedMessages);

            localStorage.setItem('extracted_symptoms', JSON.stringify(symptoms));
            localStorage.setItem('extracted_symptoms_highlight', JSON.stringify(highlightKeywords));
            localStorage.setItem('extracted_symptom_mentions', JSON.stringify(highlightMentions));



            setGraphLoading(true);

            await ApiService.pollForAIResponse(
                currentSessionId,
                message,
                sessionState,

                (partialResponse) => {
                    setPartialAIResponse(partialResponse);


                },

                (finalResponse) => {
                    console.log('📊 finalResponse.graphData:', finalResponse.graphData);


                    const aiResponse: Message = {
                        role: 'assistant',
                        content: finalResponse.message.content,
                        thinking: finalResponse.message.thinking
                    };


                    const newSessionState: SessionState = {
                        nextSymptomResponse: finalResponse.nextResponse,
                        extractedSymptoms: symptoms
                    };


                    setMessages([updatedUserMessage, aiResponse]);
                    setSessionState(newSessionState);


                    setAiResponseLoading(false);
                    setPartialAIResponse(null);
                    setLoading(false);


                    setTimeout(() => {


                        if (finalResponse.nextResponse.scores) {
                            localStorage.setItem('diagnosis_scores', JSON.stringify({
                                scores: finalResponse.nextResponse.scores,
                                timestamp: new Date().toISOString(),
                                currentSymptoms: finalResponse.nextResponse.current_symptoms,
                                deniedSymptoms: finalResponse.nextResponse.denied_symptoms
                            }));
                        }


                        try {
                            const prev = localStorage.getItem('all_denied_symptoms');
                            const prevList: string[] = prev ? JSON.parse(prev) : [];
                            const curList: string[] = finalResponse.nextResponse.denied_symptoms || [];
                            const merged = Array.from(new Set([...(prevList || []), ...(curList || [])].map(s => (s || '').toString().trim()).filter(Boolean)));
                            localStorage.setItem('all_denied_symptoms', JSON.stringify(merged));
                        } catch {}


                        const historyKey = `messages_step_${step}`;
                        localStorage.setItem(historyKey, JSON.stringify([updatedUserMessage, aiResponse]));

                    }, 0);
                },

                (graphData) => {


                    setMindMapHtml(graphData);
                    setGraphLoading(false);


                    setTimeout(() => {
                        const graphKey = `graph_step_${step}`;
                        localStorage.setItem(graphKey, graphData);
                    }, 0);
                }
            );
        } catch (error) {
            setAiResponseLoading(false);
            setLoading(false);
            setGraphLoading(false);
        }
    };


    const handleRestart = () => {

        for (let i = 1; i <= MAX_STEPS; i++) {
            localStorage.removeItem(`graph_step_${i}`);
        }
        localStorage.removeItem('graphData');


        localStorage.clear();


        setTotalSteps(2);
        setMessages([]);
        setSessionState({});
        router.push('/diagnose/1');
    };


    const isFinalStep = step === MAX_STEPS;


    const displayMessages = useCallback(() => {

        if (!aiResponseLoading || !partialAIResponse?.message) {
            return messages;
        }


        const result = [...messages];


        result.push({
            role: 'assistant',
            content: partialAIResponse.message.content || '...',
            thinking: partialAIResponse.message.thinking
        });

        return result;
    }, [messages, aiResponseLoading, partialAIResponse]);


    const renderMessages = () => {
        const messageKeyCounts = new Map<string, number>();

        return (
            <div className="space-y-6 mb-6">
                {displayMessages().map((msg) => {
                    const thinkingKey = msg.thinking?.map(item => `${item.title}:${item.content}`).join('|') || '';
                    const keywordKey = msg.extractedKeywords?.join('|') || '';
                    const mentionKey = msg.extractedMentions?.map(item => `${item.text}-${item.start}-${item.end}`).join('|') || '';
                    const baseMessageKey = `${msg.role}-${msg.content}-${thinkingKey}-${keywordKey}-${mentionKey}`;
                    const occurrence = messageKeyCounts.get(baseMessageKey) || 0;
                    messageKeyCounts.set(baseMessageKey, occurrence + 1);
                    const messageKey = `${baseMessageKey}-${occurrence}`;

                    return (
                        <ChatMessage
                            key={messageKey}
                            role={msg.role}
                            message={msg.content}
                            thinking={msg.thinking}
                            highlightedKeywords={msg.role === 'user' ? msg.extractedKeywords : undefined}
                            highlightedMentions={msg.role === 'user' ? msg.extractedMentions : undefined}
                        />
                    );
                })}
                {loading && !partialAIResponse && (
                    <SkeletonMessage thinking={true} partial={false} />
                )}
                {aiResponseLoading && partialAIResponse?.message && (
                    <>
                        <SkeletonMessage thinking={partialAIResponse.message.thinking ? false : true} partial={true} />
                        <div className="flex items-center justify-center p-2 text-indigo-600 dark:text-indigo-400 text-sm animate-pulse">
                            <span className="mr-2">AI is thinking</span>
                            <span className="flex space-x-1">
                                <span className="w-1.5 h-1.5 rounded-full bg-indigo-600 dark:bg-indigo-400 animate-bounce" style={{ animationDelay: '0ms' }}></span>
                                <span className="w-1.5 h-1.5 rounded-full bg-indigo-600 dark:bg-indigo-400 animate-bounce" style={{ animationDelay: '300ms' }}></span>
                                <span className="w-1.5 h-1.5 rounded-full bg-indigo-600 dark:bg-indigo-400 animate-bounce" style={{ animationDelay: '600ms' }}></span>
                            </span>
                        </div>
                    </>
                )}
            </div>
        );
    };


    const finalLoading = (() => {
        if (!isFinalStep || typeof window === 'undefined') return false;
        const ai = localStorage.getItem('ai_thinking') === 'true';
        const show = localStorage.getItem('show_diagnosis') === 'true';
        if (ai || show) return true;
        const finalDone = localStorage.getItem('final_update_done') === 'true';
        if (finalDone) return false;
        const startedAt = localStorage.getItem('final_request_started_at');
        if (!startedAt) return false;
        try {
            const s = localStorage.getItem('diagnosis_scores');
            if (!s) return true;
            const parsed = JSON.parse(s);
            const ts = parsed?.timestamp ? new Date(parsed.timestamp).getTime() : 0;
            return ts < new Date(startedAt).getTime();
        } catch { return true; }
    })();

    return (
        <div className="min-h-screen flex items-center justify-center py-10 bg-gradient-to-br from-blue-50 to-purple-50 dark:from-slate-900 dark:to-indigo-950">
            <div className="absolute top-0 left-0 w-full h-96 bg-gradient-to-r from-blue-400/10 to-purple-500/10 -z-10"></div>
            <div className="absolute bottom-0 right-0 w-96 h-96 rounded-full bg-gradient-to-r from-pink-400/10 to-orange-300/10 blur-3xl -z-10"></div>

            <div className="w-full max-w-[1200px] h-[90vh] flex flex-col bg-white/80 dark:bg-slate-900/80 backdrop-blur-xl rounded-3xl shadow-2xl border border-white/20 dark:border-slate-700/30 overflow-hidden animate-fade-in">
                <div className="flex items-center justify-between p-6 border-b border-gray-200 dark:border-gray-800 glass dark:glass-dark">
                    <div className="flex items-center gap-3">
                        <div className="w-12 h-12 md:w-16 md:h-16 rounded-full flex items-center justify-center overflow-hidden">
                            <Image src="/ai-avatar.jpg" width={64} height={64} alt="AI Avatar" />
                        </div>

                        <div>
                            <h1 className="text-2xl md:text-3xl font-bold">Visual TCM Diagnosis System</h1>
                            <p className="text-base md:text-lg text-gray-500 dark:text-gray-400">Diagnosing for you 😊🛠️</p>
                        </div>
                    </div>
                </div>

                <div className="px-8 py-6 border-b border-gray-200 dark:border-gray-800">
                    <ProgressBar currentStep={step} totalSteps={totalSteps} />
                </div>

                <div className="flex-grow grid grid-cols-1 md:grid-cols-2 gap-4 md:gap-6 p-4 md:p-6 overflow-hidden">
                    <div className="flex flex-col h-full overflow-hidden bg-gray-50/50 dark:bg-slate-950/30 rounded-xl p-4 md:p-5 shadow-inner">
                        {isFinalStep ? (
                            <div className="flex-grow overflow-auto">
                                <DiagnosisResult
                                    diseases={diagnosisResults}
                                    onRestart={handleRestart}
                                    loading={finalLoading || diagnosisLoading}
                                    adviceHtml={adviceHtml}
                                    adviceSourcesHtml={adviceSourcesHtml}
                                    adviceImages={adviceImages}
                                    adviceLoading={adviceLoading}
                                    alwaysShowAdvicePlaceholder={true}
                                />
                            </div>
                        ) : (
                            <>
                                <div className="flex-grow overflow-auto space-y-4 md:space-y-5 mb-4 p-2">
                                    {renderMessages()}
                                </div>

                                <div className="mt-auto">
                                    <UserInput onSubmit={handleUserMessage} isLoading={aiResponseLoading} />
                                </div>
                            </>
                        )}
                    </div>

                    <div className="h-full bg-white dark:bg-slate-900 rounded-xl shadow-md overflow-auto p-3 md:p-4">
                        {isFinalStep ? (
                            <iframe
                                src="/acupoint-viewer/index.html"
                                title="Acupoint Viewer"
                                className="w-full h-full border-0 rounded-lg overflow-hidden"
                                sandbox="allow-scripts allow-same-origin allow-modals"
                            />
                        ) : (
                            <MindMap
                                htmlContent={partialAIResponse?.graphData || mindMapHtml}
                                loading={graphLoading}
                            />
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
