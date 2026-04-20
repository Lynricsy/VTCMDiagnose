'use client';
import { Button, Progress, Card, Typography, theme } from 'antd';
import AdvicePanel from './AdvicePanel';
import DiagnosisSkeleton from './DiagnosisSkeleton';

const { Title, Text } = Typography;

interface Disease {
    name: string;
    probability: number;
    description: string;
    treatments: string[];
}

interface DiagnosisResultProps {
    diseases: Disease[];
    onRestart: () => void;
    loading?: boolean;
    adviceHtml?: string;
    adviceSourcesHtml?: string;
    adviceImages?: Array<{ prompt: string; imageUrl?: string; localPath?: string }>;
    adviceLoading?: boolean;

    alwaysShowAdvicePlaceholder?: boolean;
}

const DiagnosisResult = ({ diseases, onRestart, loading = false, adviceHtml, adviceSourcesHtml, adviceImages, adviceLoading = false, alwaysShowAdvicePlaceholder = false }: DiagnosisResultProps) => {
    const { token } = theme.useToken();


    const handleDownloadReport = () => {

        const pdfUrl = 'https://vip.123pan.cn/1815590492/FileBed/Diagnosis%20Results.pdf';


        const link = document.createElement('a');
        link.href = pdfUrl;
        link.target = '_blank';
        link.download = 'DiagnoseResult.pdf';


        document.body.appendChild(link);
        link.click();


        setTimeout(() => {
            document.body.removeChild(link);
        }, 100);
    };


    if (loading) {
        return <DiagnosisSkeleton showAdvice={true} />;
    }


    const sortedDiseases = [...diseases].sort((a, b) => b.probability - a.probability);


    const maxCount = Math.max(...diseases.map(d => d.probability), 1);


    const getCountColor = (count: number) => {
        const ratio = count / maxCount;
        if (ratio >= 0.8) return '#ff4d4f';
        if (ratio >= 0.6) return '#faad14';
        if (ratio >= 0.4) return '#1677ff';
        return '#52c41a';
    };

    return (
        <div className="w-full h-full overflow-auto">
            <div className="flex flex-col gap-6">
                <Card
                    className="shadow-md rounded-xl hover:shadow-lg transition-all w-full"
                    style={{
                        background: 'rgba(255, 255, 255, 0.9)',
                        borderRadius: '16px',
                        backdropFilter: 'blur(8px)'
                    }}
                >
                    <Title level={3} style={{ textAlign: 'center', marginBottom: '24px', color: token.colorPrimary }}>
                        Diagnosis Results
                    </Title>

                    {sortedDiseases.length > 0 ? (
                        <div className="space-y-4">
                            {sortedDiseases.map((disease) => (
                                <div key={`${disease.name}-${Math.round(disease.probability)}`} className="mb-4">
                                    <div className="flex justify-between items-center mb-2">
                                        <Text strong style={{ fontSize: '16px' }}>{disease.name}</Text>
                                        <Text style={{
                                            color: getCountColor(disease.probability),
                                            fontWeight: 'bold'
                                        }}>
                                            Matched symptoms: {Math.round(disease.probability)}
                                        </Text>
                                    </div>
                                    <Progress
                                        percent={Math.round((disease.probability / maxCount) * 100)}
                                        showInfo={false}
                                        strokeColor={getCountColor(disease.probability)}
                                        trailColor="rgba(0,0,0,0.04)"
                                        size="small"
                                    />
                                </div>
                            ))}
                        </div>
                    ) : (
                        <div className="text-center py-4">
                            <Text type="secondary">No diagnosis data available</Text>
                        </div>
                    )}
                </Card>

                <div className="grid grid-cols-1 gap-6">
                    {(alwaysShowAdvicePlaceholder || adviceHtml || (adviceImages && adviceImages.length > 0) || adviceLoading) && (
                        <AdvicePanel
                            answerHtml={adviceHtml}
                            sourcesHtml={adviceSourcesHtml}
                            images={adviceImages}
                            loading={adviceLoading}
                        />
                    )}

                </div>

                <div className="flex flex-col gap-3 mt-4 mb-6">
                    <Button
                        type="primary"
                        size="large"
                        onClick={onRestart}
                        className="rounded-full px-8 shadow-md hover:shadow-lg transition-all w-full"
                        style={{ background: 'var(--primary)', borderColor: 'var(--primary)' }}
                    >
                        Restart Diagnosis
                    </Button>
                    <Button
                        size="large"
                        onClick={handleDownloadReport}
                        className="rounded-full px-8 shadow-md hover:shadow-lg transition-all glass dark:glass-dark bg-opacity-70 w-full"
                    >
                        Download Report
                    </Button>
                </div>
            </div>
        </div>
    );
};

export default DiagnosisResult;
