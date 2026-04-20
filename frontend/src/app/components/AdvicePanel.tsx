'use client';
import { Card, Typography, Divider, Spin, Skeleton, Image } from 'antd';
import { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeRaw from 'rehype-raw';

const { Title } = Typography;

export interface AdvicePanelProps {
  answerHtml?: string;
  answerText?: string;
  sourcesHtml?: string;
  images?: Array<{ prompt: string; imageUrl?: string; localPath?: string }>;
  loading?: boolean;
}

export default function AdvicePanel({ answerHtml, answerText, sourcesHtml, images, loading = false }: AdvicePanelProps) {
  const [imageErrors, setImageErrors] = useState<Set<number>>(new Set());
  const hasImages = images && images.length > 0;


  const getContentType = (): 'html' | 'markdown' | 'text' => {
    if (answerHtml) {
      if (answerHtml.includes('<html>') || answerHtml.includes('<!DOCTYPE')) {
        return 'html';
      }

      if (answerHtml.includes('<') && answerHtml.includes('>')) {
        return 'html';
      }
    }

    const content = answerHtml || answerText || '';

    const markdownPatterns = [
      /^#{1,6}\s+/m,
      /\*\*.*?\*\*/,
      /\*.*?\*/,
      /^[\s]*[-*+]\s+/m,
      /^[\s]*\d+\.\s+/m,
      /\[.*?\]\(.*?\)/,
      /`.*?`/,
      /^```/m,
      /^>/m,
      /\|.*?\|/,
    ];

    if (markdownPatterns.some(pattern => pattern.test(content))) {
      return 'markdown';
    }

    return 'text';
  };

  const contentType = getContentType();
  const content = answerHtml || answerText || '';

  const handleImageError = (index: number) => {
    setImageErrors(prev => new Set(prev).add(index));
  };

  const getImageSrc = (img: { imageUrl?: string; localPath?: string }): string => {

    if (img.imageUrl && img.imageUrl.startsWith('data:')) {
      return img.imageUrl;
    }

    if (img.imageUrl && img.imageUrl.startsWith('http')) {
      return img.imageUrl;
    }
    if (img.localPath) {
      const path = img.localPath.startsWith('/') ? img.localPath : `/${img.localPath}`;
      return path;
    }
    return img.imageUrl || '/placeholder-image.jpg';
  };


  type SourceItem = { href: string; text: string; meta?: string };
  const parseSources = (html?: string): SourceItem[] => {
    if (!html) return [];
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(html, 'text/html');
      const container = doc.querySelector('.llm-sources');
      if (!container) return [];
      const items: SourceItem[] = [];
      container.querySelectorAll('li').forEach((li) => {
        const a = li.querySelector('a');
        if (!a) return;
        const href = (a.getAttribute('href') || '').trim();
        const text = (a.textContent || '').trim();
        const meta = (li.querySelector('.meta')?.textContent || '').trim();
        if (href && text) items.push({ href, text, meta });
      });
      return items;
    } catch (e) {
      return [];
    }
  };

  const sources = parseSources(sourcesHtml);

  return (
    <Card
      className="shadow-md rounded-xl hover:shadow-lg transition-all h-full"
      style={{
        background: 'rgba(255, 255, 255, 0.9)',
        borderRadius: '16px',
        backdropFilter: 'blur(8px)',

        minHeight: loading ? 240 : undefined
      }}
    >
      <Title level={4} style={{ marginBottom: 8 }}>Personalized Recommendations</Title>

      {loading ? (
        <div>
          <div className="flex items-center justify-center py-6">
            <Spin size="large" />
            <div className="ml-3 text-gray-600">Loading personalized recommendations...</div>
          </div>
          <div className="space-y-3 px-1">
            <Skeleton active title={false} paragraph={{ rows: 3 }} />
          </div>
        </div>
      ) : (
        <>
          {content ? (
            <div className="prose prose-lg max-w-none text-[15px] leading-7 prose-headings:font-semibold prose-p:text-gray-700 prose-a:text-indigo-600 prose-a:no-underline hover:prose-a:underline prose-strong:text-indigo-900">
              {contentType === 'html' && (content.includes('<html>') || content.includes('<!DOCTYPE')) ? (
                <iframe
                  srcDoc={content}
                  className="w-full min-h-[300px] border-0 rounded-lg"
                  sandbox="allow-same-origin"
                  title="Personalized Recommendations"
                />
              ) : contentType === 'markdown' || contentType === 'html' ? (
                <div className="markdown-content">
                  <ReactMarkdown
                    remarkPlugins={[remarkGfm]}
                    rehypePlugins={[rehypeRaw]}
                    components={{
                      h1: ({ children }) => (
                        <h1 className="text-2xl font-bold mt-6 mb-4 pb-3 border-b-2 border-indigo-200 text-indigo-900 flex items-center gap-2.5">
                          <span className="inline-block w-1.5 h-7 bg-gradient-to-b from-indigo-500 to-indigo-400 rounded-full" />
                          {children}
                        </h1>
                      ),
                      h2: ({ children }) => (
                        <h2 className="text-xl font-bold mt-8 mb-4 pb-2 border-b border-indigo-100 text-indigo-900 flex items-center gap-2.5">
                          <span className="inline-block w-1 h-6 bg-gradient-to-b from-indigo-500 to-indigo-300 rounded-full" />
                          {children}
                        </h2>
                      ),
                      h3: ({ children }) => (
                        <h3 className="text-lg font-semibold mt-6 mb-3 text-indigo-800 flex items-center gap-2">
                          <span className="inline-block w-1.5 h-1.5 bg-indigo-400 rounded-full" />
                          {children}
                        </h3>
                      ),
                      h4: ({ children }) => (
                        <h4 className="text-base font-semibold mt-5 mb-2 text-indigo-700">{children}</h4>
                      ),
                      p: ({ children }) => (
                        <p className="mb-3.5 text-gray-700 leading-[1.8] tracking-wide">{children}</p>
                      ),
                      ul: ({ children }) => (
                        <ul className="mb-5 space-y-2 pl-1">{children}</ul>
                      ),
                      ol: ({ children }) => (
                        <ol className="mb-5 space-y-2 pl-1 list-decimal list-inside">{children}</ol>
                      ),
                      li: ({ children }) => (
                        <li className="text-gray-700 leading-relaxed pl-2 border-l-2 border-indigo-100 ml-2 py-0.5">{children}</li>
                      ),
                      strong: ({ children }) => (
                        <strong className="font-bold text-indigo-900">{children}</strong>
                      ),
                      em: ({ children }) => (
                        <em className="italic text-gray-600 not-italic font-medium text-indigo-700/80">{children}</em>
                      ),
                      code: ({ children }) => (
                        <code className="bg-indigo-50 text-indigo-700 px-1.5 py-0.5 rounded text-sm font-mono border border-indigo-100">{children}</code>
                      ),
                      pre: ({ children }) => (
                        <pre className="bg-gradient-to-br from-gray-50 to-indigo-50/50 p-4 rounded-xl overflow-x-auto mb-5 border border-indigo-100/60 shadow-sm">{children}</pre>
                      ),
                      blockquote: ({ children }) => (
                        <blockquote className="relative border-l-4 border-indigo-400 bg-gradient-to-r from-indigo-50 to-transparent pl-5 pr-4 py-3 my-5 rounded-r-lg">
                          <span className="absolute top-2 left-2 text-indigo-300 text-lg leading-none select-none">💡</span>
                          <div className="pl-5 text-indigo-800/90 leading-relaxed [&>p]:mb-1 [&>p:last-child]:mb-0">{children}</div>
                        </blockquote>
                      ),
                      a: ({ href, children }) => (
                        <a
                          href={href}
                          className="text-indigo-600 hover:text-indigo-800 underline decoration-indigo-300 underline-offset-2 hover:decoration-indigo-500 transition-colors duration-200"
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {children}
                        </a>
                      ),
                      hr: () => (
                        <hr className="my-8 border-0 h-px bg-gradient-to-r from-transparent via-indigo-200 to-transparent" />
                      ),
                      table: ({ children }) => (
                        <div className="overflow-x-auto mb-5 rounded-xl border border-indigo-100 shadow-sm">
                          <table className="w-full border-collapse text-sm">{children}</table>
                        </div>
                      ),
                      thead: ({ children }) => (
                        <thead className="bg-gradient-to-r from-indigo-50 to-indigo-100/80">{children}</thead>
                      ),
                      th: ({ children }) => (
                        <th className="px-4 py-3 text-left text-indigo-800 font-semibold border-b border-indigo-200 text-sm tracking-wide">{children}</th>
                      ),
                      td: ({ children }) => (
                        <td className="px-4 py-3 text-gray-700 border-b border-indigo-50">{children}</td>
                      ),
                    }}
                  >
                    {content}
                  </ReactMarkdown>
                </div>
              ) : (
                <div className="whitespace-pre-wrap text-gray-700 leading-relaxed">{content}</div>
              )}
            </div>
          ) : (
            <div className="space-y-4 px-1">
              <Skeleton active title={{ width: '40%' }} paragraph={{ rows: 4, width: ['100%', '90%', '80%', '60%'] }} />
              <Skeleton active title={{ width: '30%' }} paragraph={{ rows: 3, width: ['95%', '85%', '70%'] }} />
            </div>
          )}

          {sources && sources.length > 0 && (
            <div className="mt-6 p-4 rounded-lg bg-gradient-to-br from-indigo-50 to-purple-50 dark:from-indigo-900/20 dark:to-purple-900/10 border border-indigo-100 dark:border-indigo-800/40">
              <div className="flex items-center mb-2">
                <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-indigo-600 text-white text-xs mr-2">i</span>
                <span className="text-sm font-semibold text-indigo-700 dark:text-indigo-200">References</span>
              </div>
              <ol className="list-decimal list-inside space-y-2 text-sm">
                {sources.map((s) => (
                  <li key={`${s.href}-${s.text}`} className="text-gray-700 dark:text-gray-200">
                    <a
                      href={s.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-indigo-600 dark:text-indigo-300 hover:underline"
                    >
                      {s.text}
                    </a>
                    {s.meta && <span className="ml-2 text-gray-500 dark:text-gray-400">{s.meta}</span>}
                  </li>
                ))}
              </ol>
            </div>
          )}

          {hasImages && (
            <>
              <Divider style={{ margin: '20px 0 16px' }} />
              <div className="flex items-center gap-2.5 mb-4">
                <span className="flex items-center justify-center w-7 h-7 rounded-lg bg-gradient-to-br from-indigo-500 to-indigo-600 text-white text-sm shadow-sm">🎯</span>
                <span className="font-semibold text-gray-800 text-base tracking-wide">Recommended Actions</span>
                <span className="flex-1 h-px bg-gradient-to-r from-indigo-100 to-transparent" />
              </div>
              <Image.PreviewGroup>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {images!.map((img, idx) => {
                    const hasError = imageErrors.has(idx);
                    const imageSrc = getImageSrc(img);

                    return (
                      <div key={`${imageSrc}-${img.prompt || 'recommendation-image'}`} className="group relative w-full h-48 rounded-xl overflow-hidden border border-indigo-100/60 shadow-sm hover:shadow-md hover:border-indigo-200 transition-all duration-300">
                        {hasError ? (
                          <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-gray-50 to-indigo-50/30">
                            <div className="text-center text-gray-400">
                              <div className="text-2xl mb-2">🖼️</div>
                              <div className="text-sm">Image failed to load</div>
                            </div>
                          </div>
                        ) : (
                          <Image
                            src={imageSrc}
                            alt={img.prompt || 'Recommendation image'}
                            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                            onError={() => handleImageError(idx)}

                            preview={{
                              mask: (
                                <div className="text-sm text-white font-medium">Click to enlarge</div>
                              ),
                            }}
                            placeholder={
                              <div className="w-full h-full bg-gradient-to-br from-gray-100 to-indigo-50 animate-pulse" />
                            }
                            fallback="/placeholder-image.jpg"
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              </Image.PreviewGroup>
            </>
          )}
        </>
      )}
    </Card>
  );
}
