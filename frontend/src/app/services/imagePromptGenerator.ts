import { generateText } from './gemini';

const IMAGE_PROMPT_SYSTEM = `You are an expert at creating detailed, descriptive image prompts for medical/health action guides.
Given a medical advice text, generate exactly 2 image prompts that visually demonstrate WHAT THE PATIENT SHOULD DO (actionable guidance).

Theme 1: A practical self-care action scene — show a person ACTIVELY DOING a recommended activity from the advice (e.g., performing a specific stretch/exercise, preparing a healthy meal with recommended ingredients, practicing breathing techniques, applying acupressure on the correct point). The scene should be specific to the advice content, not generic wellness imagery.
Theme 2: A step-by-step visual guide — show the recommended lifestyle habit or treatment practice in action (e.g., a person doing the correct sleeping posture, a visual of the recommended dietary pattern on a plate, a person performing tai chi or qigong movements, a warm compress being applied to the affected area). This should look like an instructional illustration.

Rules:
- Each prompt should be 2-3 sentences, vivid and descriptive
- The images MUST depict SPECIFIC ACTIONS from the advice, not abstract wellness concepts
- Show people actively doing something, not passively resting
- Use a warm, professional medical illustration style with clean composition
- Do NOT include any text/words/labels in the image description
- Make it culturally neutral and appropriate
- Focus on clear demonstration of the action, correct body posture/technique
- Output ONLY a JSON array of exactly 2 strings: ["prompt1", "prompt2"]
- No markdown, no explanation, just the JSON array`;

const DEFAULT_PROMPTS = [
  'A warm medical illustration showing a person actively performing gentle stretching exercises in a bright, comfortable home setting, demonstrating proper posture and form with soft natural lighting and a clean composition.',
  'An instructional medical illustration showing a well-organized plate of balanced, colorful healthy foods arranged in recommended dietary proportions, with a person preparing the meal in a clean, modern kitchen setting.'
];

export async function generateImagePrompts(adviceText: string): Promise<string[]> {
  const truncatedAdviceText = (adviceText || '').slice(0, 2000);

  try {
    const response = await generateText([
      { role: 'system', content: IMAGE_PROMPT_SYSTEM },
      { role: 'user', content: `Based on this medical advice, generate 2 image prompts:\n\n${truncatedAdviceText}` }
    ]);

    return parseImagePrompts(response);
  } catch (error) {
    console.error('Failed to generate image prompts:', error);
    return getDefaultPrompts(truncatedAdviceText);
  }
}

function parseImagePrompts(text: string): string[] {
  // Strategy 1: Try JSON.parse directly
  const directParsed = tryParsePromptArray(text);
  if (directParsed) {
    return ensureTwoPrompts(directParsed);
  }

  // Strategy 2: Extract JSON array with regex /\[[\s\S]*?\]/
  const jsonArrayMatch = text.match(/\[[\s\S]*?\]/);
  if (jsonArrayMatch) {
    const extractedParsed = tryParsePromptArray(jsonArrayMatch[0]);
    if (extractedParsed) {
      return ensureTwoPrompts(extractedParsed);
    }
  }

  // Strategy 3: Split by numbered lines (1. ... 2. ...)
  const numberedPrompts = extractNumberedPrompts(text);
  if (numberedPrompts.length > 0) {
    return ensureTwoPrompts(numberedPrompts);
  }

  // Strategy 4: Fall back to defaults
  return getDefaultPrompts(text);
}

function tryParsePromptArray(rawText: string): string[] | null {
  try {
    const parsed: unknown = JSON.parse(rawText);
    if (!Array.isArray(parsed)) {
      return null;
    }

    const prompts = parsed
      .filter((item): item is string => typeof item === 'string')
      .map(normalizePrompt)
      .filter(Boolean);

    return prompts.length > 0 ? prompts : null;
  } catch {
    return null;
  }
}

function extractNumberedPrompts(text: string): string[] {
  const normalizedText = text.replace(/\r\n/g, '\n').trim();
  if (!normalizedText) {
    return [];
  }

  const numberedBlocks = normalizedText.match(/(?:^|\n)\s*\d+[\).:-]?\s*[\s\S]*?(?=(?:\n\s*\d+[\).:-]?\s*)|$)/g);
  if (!numberedBlocks) {
    return [];
  }

  return numberedBlocks
    .map((block) => block.replace(/^\s*\d+[\).:-]?\s*/, ''))
    .map(normalizePrompt)
    .filter(Boolean);
}

function ensureTwoPrompts(prompts: string[]): string[] {
  const cleanedPrompts = Array.from(
    new Set(
      prompts
        .map(normalizePrompt)
        .filter(Boolean)
    )
  );

  if (cleanedPrompts.length >= 2) {
    return cleanedPrompts.slice(0, 2);
  }

  if (cleanedPrompts.length === 1) {
    return [cleanedPrompts[0], DEFAULT_PROMPTS[1]];
  }

  return getDefaultPrompts('');
}

function normalizePrompt(prompt: string): string {
  return prompt
    .replace(/^\s*[-*]\s*/, '')
    .replace(/^\s*\d+[\).:-]?\s*/, '')
    .replace(/^["'`]+|["'`]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function getDefaultPrompts(adviceText: string): string[] {
  void adviceText;
  return [...DEFAULT_PROMPTS];
}
