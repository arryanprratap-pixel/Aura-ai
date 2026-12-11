import Anthropic from '@anthropic-ai/sdk';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import type { AIModelTier, AIProviderId } from '../../../../src/types/game.ts';

export interface LLMGenerationOptions {
  systemInstruction: string;
  prompt: string;
  responseSchema?: unknown;
  jsonMode?: boolean;
  thinkingLevel?: 'low' | 'medium' | 'high';
  modelTier?: AIModelTier;
}

export interface LLMProvider {
  readonly name: AIProviderId;
  isConfigured(): boolean;
  getModelId(modelTier?: AIModelTier): string;
  generateText(options: LLMGenerationOptions): Promise<string>;
}

export interface AIProviderStatus {
  id: AIProviderId;
  label: string;
  role: string;
  configured: boolean;
  modelId: string;
}

/**
 * Strips markdown code fences / prose preamble and extracts the outermost JSON object.
 */
export function extractJsonObject(rawText: string): string {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;

  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return candidate.slice(firstBrace, lastBrace + 1);
  }
  return candidate;
}

/**
 * Converts a @google/genai Type schema object into a readable JSON contract for Claude/OpenAI/Kimi.
 */
function describeSchemaNode(node: unknown, depth = 0): unknown {
  if (!node || typeof node !== 'object' || depth > 5) return 'any';
  const obj = node as Record<string, unknown>;
  const typeVal = String(obj.type || '').toUpperCase();

  if (Array.isArray(obj.enum) && obj.enum.length > 0) {
    return obj.enum.join(' | ');
  }
  if (typeVal === 'STRING') return 'string';
  if (typeVal === 'NUMBER' || typeVal === 'INTEGER') return 'number';
  if (typeVal === 'BOOLEAN') return 'boolean';
  if (typeVal === 'ARRAY') {
    return [describeSchemaNode(obj.items, depth + 1)];
  }
  if (typeVal === 'OBJECT' && obj.properties && typeof obj.properties === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj.properties as Record<string, unknown>)) {
      out[k] = describeSchemaNode(v, depth + 1);
    }
    return out;
  }
  return 'any';
}

function buildJsonInstructionSuffix(options: LLMGenerationOptions): string {
  if (!options.jsonMode) return '';
  const contract = options.responseSchema
    ? `\n\nREQUIRED JSON SHAPE (return ONLY valid JSON matching these exact keys and types, no markdown fences or commentary):\n${JSON.stringify(
        describeSchemaNode(options.responseSchema),
        null,
        2
      )}`
    : '\n\nReturn ONLY valid JSON with no markdown fences or extra commentary.';
  return contract;
}

class GeminiProvider implements LLMProvider {
  readonly name: AIProviderId = 'gemini';
  private readonly primaryModel = 'gemini-3.5-flash-lite';
  private readonly fallbackModel = 'gemini-3.5-flash';
  private readonly tertiaryModel = 'gemini-3.1-flash-lite';
  private readonly reasoningModel = 'gemini-4-hydrogen';
  private reasoningCooldownUntil = 0;

  private resolveApiKey(): string | undefined {
    const candidates = [
      process.env.GEMINI_API_KEY,
      process.env.GOOGLE_GENERATIVE_AI_API_KEY,
      process.env.GOOGLE_API_KEY,
    ];
    for (const raw of candidates) {
      const trimmed = raw?.trim();
      if (trimmed && trimmed !== 'MY_GEMINI_API_KEY' && !trimmed.startsWith('MY_')) {
        return trimmed;
      }
    }
    return undefined;
  }

  isConfigured(): boolean {
    return Boolean(this.resolveApiKey());
  }

  getModelId(modelTier?: AIModelTier): string {
    if (modelTier === 'reasoning' && Date.now() >= this.reasoningCooldownUntil) {
      return `${this.reasoningModel} (auto-fallback: ${this.primaryModel})`;
    }
    return this.primaryModel;
  }

  private getClient(): GoogleGenAI {
    const apiKey = this.resolveApiKey();
    if (!apiKey) {
      throw new Error(
        'GEMINI_API_KEY is missing or unconfigured. Please set GEMINI_API_KEY in Settings > Secrets on the server.'
      );
    }
    return new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }

  private resolveThinkingLevel(options: LLMGenerationOptions): ThinkingLevel {
    if (options.thinkingLevel === 'high') return ThinkingLevel.HIGH;
    if (options.thinkingLevel === 'medium') return ThinkingLevel.MEDIUM;
    if (options.thinkingLevel === 'low') return ThinkingLevel.LOW;
    if (options.modelTier === 'reasoning') return ThinkingLevel.HIGH;
    if (options.modelTier === 'coding') return ThinkingLevel.MEDIUM;
    return ThinkingLevel.LOW;
  }

  private supportsThinkingLevel(modelName: string): boolean {
    return !/gemini-2\./i.test(modelName);
  }

  private async callModel(
    ai: GoogleGenAI,
    modelName: string,
    options: LLMGenerationOptions,
    disableThinking = false,
    disableSchema = false
  ): Promise<string> {
    const useThinkingLevel = !disableThinking && this.supportsThinkingLevel(modelName);
    const controller = new AbortController();
    const timeoutMs = modelName === this.reasoningModel ? 16_000 : 22_000;
    const timer = setTimeout(() => controller.abort(new Error(`${modelName} timed out after ${timeoutMs}ms`)), timeoutMs);

    try {
      const promptContents =
        disableSchema && options.jsonMode
          ? `${options.prompt}${buildJsonInstructionSuffix(options)}`
          : options.prompt;

      const response = await ai.models.generateContent({
        model: modelName,
        contents: promptContents,
        config: {
          abortSignal: controller.signal,
          systemInstruction: options.systemInstruction,
          ...(options.jsonMode ? { responseMimeType: 'application/json' } : {}),
          ...(!disableSchema && options.responseSchema
            ? { responseSchema: options.responseSchema as Record<string, unknown> }
            : {}),
          ...(useThinkingLevel
            ? {
                thinkingConfig: {
                  thinkingLevel: this.resolveThinkingLevel(options),
                },
              }
            : {}),
        },
      });
      const text = response.text?.trim();
      if (!text) {
        throw new Error(`${modelName} returned an empty response.`);
      }
      if (options.jsonMode) {
        const extracted = extractJsonObject(text);
        JSON.parse(extracted);
        return extracted;
      }
      return text;
    } finally {
      clearTimeout(timer);
    }
  }

  async generateText(options: LLMGenerationOptions): Promise<string> {
    const ai = this.getClient();
    const useReasoningFirst =
      options.modelTier === 'reasoning' && Date.now() >= this.reasoningCooldownUntil;
    const modelsToTry = useReasoningFirst
      ? [this.reasoningModel, this.primaryModel, this.fallbackModel, this.tertiaryModel]
      : [this.primaryModel, this.fallbackModel, this.tertiaryModel, this.reasoningModel];

    let lastError: Error | null = null;

    for (let idx = 0; idx < modelsToTry.length; idx++) {
      const modelName = modelsToTry[idx];
      if (modelName === this.reasoningModel && Date.now() < this.reasoningCooldownUntil && idx > 0) {
        continue;
      }
      const hasNextModel = idx < modelsToTry.length - 1;
      const maxAttempts = 2;
      let disableThinking = false;
      let disableSchema = false;

      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        try {
          return await this.callModel(ai, modelName, options, disableThinking, disableSchema);
        } catch (err) {
          lastError = err as Error;
          const msg = lastError.message || '';
          const isAuthFailure = /\b(401|403|API_KEY_INVALID|PERMISSION_DENIED)\b/i.test(msg);
          if (isAuthFailure) {
            throw lastError;
          }

          const isBadRequestOrParse =
            /\b(400|INVALID_ARGUMENT)\b/i.test(msg) ||
            lastError instanceof SyntaxError ||
            /JSON|empty response/i.test(msg);
          if (isBadRequestOrParse) {
            if (!disableThinking || !disableSchema) {
              disableThinking = true;
              disableSchema = true;
              continue;
            }
            if (hasNextModel) {
              break;
            }
          }

          const isOverloaded = /\b(429|503|RESOURCE_EXHAUSTED|UNAVAILABLE|high demand)\b/i.test(msg);
          if (isOverloaded) {
            if (modelName === this.reasoningModel) {
              this.reasoningCooldownUntil = Date.now() + 10 * 60_000;
            }
            if (hasNextModel) {
              break;
            }
          }

          const isModelNotFound = /\b(404|NOT_FOUND)\b/i.test(msg);
          if (isModelNotFound && hasNextModel) {
            break;
          }

          const isTimeout = /timed out|abort/i.test(msg);
          if (isTimeout && hasNextModel) {
            if (modelName === this.reasoningModel) {
              this.reasoningCooldownUntil = Date.now() + 10 * 60_000;
            }
            break;
          }

          if (attempt >= maxAttempts - 1) {
            break;
          }
          const delayMs = 450 * Math.pow(2, attempt);
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
      }
    }

    throw lastError || new Error('Gemini generation failed.');
  }
}

class OpenAICompatibleProvider implements LLMProvider {
  readonly name: AIProviderId;
  private readonly envKeys: string[];
  private readonly defaultBaseUrl: string;
  private readonly baseUrlEnv: string;
  private readonly defaultModel: string;
  private readonly modelEnv: string;

  constructor(cfg: {
    name: AIProviderId;
    envKey: string;
    fallbackEnvKeys?: string[];
    defaultBaseUrl: string;
    baseUrlEnv: string;
    defaultModel: string;
    modelEnv: string;
  }) {
    this.name = cfg.name;
    this.envKeys = [cfg.envKey, ...(cfg.fallbackEnvKeys || [])];
    this.defaultBaseUrl = cfg.defaultBaseUrl;
    this.baseUrlEnv = cfg.baseUrlEnv;
    this.defaultModel = cfg.defaultModel;
    this.modelEnv = cfg.modelEnv;
  }

  protected resolveKey(): string | undefined {
    for (const envName of this.envKeys) {
      const key = process.env[envName]?.trim();
      if (key && key.length > 0 && !key.startsWith('MY_')) {
        return key;
      }
    }
    return undefined;
  }

  isConfigured(): boolean {
    return Boolean(this.resolveKey());
  }

  getModelId(): string {
    return process.env[this.modelEnv]?.trim() || this.defaultModel;
  }

  protected resolveBaseUrl(): string {
    return (process.env[this.baseUrlEnv]?.trim() || this.defaultBaseUrl).replace(/\/$/, '');
  }

  async generateText(options: LLMGenerationOptions): Promise<string> {
    const key = this.resolveKey();
    if (!key) {
      throw new Error(`${this.envKeys[0]} is not configured on the server.`);
    }
    const baseUrl = this.resolveBaseUrl();
    const systemPrompt = `${options.systemInstruction}${buildJsonInstructionSuffix(options)}`;
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: this.getModelId(),
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: options.prompt },
        ],
        ...(options.jsonMode ? { response_format: { type: 'json_object' } } : {}),
      }),
    });
    if (!res.ok) {
      throw new Error(`${this.name} HTTP ${res.status}: ${await res.text()}`);
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = data.choices?.[0]?.message?.content?.trim();
    if (!text) throw new Error(`${this.name} returned an empty response.`);
    return options.jsonMode ? extractJsonObject(text) : text;
  }
}

class AnthropicProvider implements LLMProvider {
  readonly name: AIProviderId = 'anthropic';

  isConfigured(): boolean {
    const key = process.env.ANTHROPIC_API_KEY;
    return Boolean(key && key.trim().length > 0 && !key.startsWith('MY_'));
  }

  getModelId(modelTier?: AIModelTier): string {
    if (modelTier === 'fast') {
      return process.env.ANTHROPIC_FAST_MODEL?.trim() || 'claude-3-5-haiku-latest';
    }
    return process.env.ANTHROPIC_MODEL?.trim() || 'claude-sonnet-4-20250514';
  }

  private getClient(): Anthropic {
    const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
    if (!apiKey || apiKey.startsWith('MY_')) {
      throw new Error(
        'ANTHROPIC_API_KEY is not configured on the server. Add ANTHROPIC_API_KEY in AI Studio Secrets or .env.'
      );
    }
    return new Anthropic({ apiKey });
  }

  async generateText(options: LLMGenerationOptions): Promise<string> {
    const client = this.getClient();
    const model = this.getModelId(options.modelTier);
    const maxTokens = options.modelTier === 'reasoning' || options.thinkingLevel === 'high' ? 8192 : 4096;
    const systemPrompt = `${options.systemInstruction}${buildJsonInstructionSuffix(options)}`;

    const messages: Anthropic.MessageParam[] = options.jsonMode
      ? [
          { role: 'user', content: options.prompt },
          { role: 'assistant', content: '{' },
        ]
      : [{ role: 'user', content: options.prompt }];

    const msg = await client.messages.create({
      model,
      max_tokens: maxTokens,
      system: systemPrompt,
      messages,
    });

    const textBlock = msg.content.find((c): c is Anthropic.TextBlock => c.type === 'text');
    const raw = textBlock?.text?.trim() || '';
    if (!raw) {
      throw new Error('Claude (Anthropic) returned an empty response.');
    }

    if (options.jsonMode) {
      const combined = raw.startsWith('{') ? raw : `{${raw}`;
      return extractJsonObject(combined);
    }
    return raw;
  }
}

class LlamaLabsProvider extends OpenAICompatibleProvider {
  constructor() {
    super({
      name: 'llama',
      envKey: 'LLAMA_API_KEY',
      fallbackEnvKeys: ['LLAMA_LABS_API_KEY', 'GROQ_API_KEY', 'TOGETHER_API_KEY'],
      defaultBaseUrl: 'https://api.llama.com/compat/v1',
      baseUrlEnv: 'LLAMA_BASE_URL',
      defaultModel: 'Llama-4-Maverick-17B-128E-Instruct-FP8',
      modelEnv: 'LLAMA_MODEL',
    });
  }

  protected override resolveBaseUrl(): string {
    const explicit = process.env.LLAMA_BASE_URL?.trim();
    if (explicit) return explicit.replace(/\/$/, '');
    if (process.env.LLAMA_API_KEY?.trim() || process.env.LLAMA_LABS_API_KEY?.trim()) {
      return 'https://api.llama.com/compat/v1';
    }
    if (process.env.GROQ_API_KEY?.trim()) {
      return 'https://api.groq.com/openai/v1';
    }
    if (process.env.TOGETHER_API_KEY?.trim()) {
      return 'https://api.together.xyz/v1';
    }
    return 'https://api.llama.com/compat/v1';
  }

  override getModelId(): string {
    const explicit = process.env.LLAMA_MODEL?.trim();
    if (explicit) return explicit;
    if (process.env.LLAMA_API_KEY?.trim() || process.env.LLAMA_LABS_API_KEY?.trim()) {
      return 'Llama-4-Maverick-17B-128E-Instruct-FP8';
    }
    if (process.env.GROQ_API_KEY?.trim()) {
      return 'llama-3.3-70b-versatile';
    }
    if (process.env.TOGETHER_API_KEY?.trim()) {
      return 'meta-llama/Llama-3.3-70B-Instruct-Turbo';
    }
    return 'Llama-4-Maverick-17B-128E-Instruct-FP8';
  }
}

export const geminiProvider: LLMProvider = new GeminiProvider();
const llamaProvider = new LlamaLabsProvider();
const openaiProvider = new OpenAICompatibleProvider({
  name: 'openai',
  envKey: 'OPENAI_API_KEY',
  defaultBaseUrl: 'https://api.openai.com/v1',
  baseUrlEnv: 'OPENAI_BASE_URL',
  defaultModel: 'gpt-4.1',
  modelEnv: 'OPENAI_MODEL',
});
const kimiProvider = new OpenAICompatibleProvider({
  name: 'kimi',
  envKey: 'MOONSHOT_API_KEY',
  fallbackEnvKeys: ['KIMI_API_KEY'],
  defaultBaseUrl: 'https://api.moonshot.cn/v1',
  baseUrlEnv: 'MOONSHOT_BASE_URL',
  defaultModel: 'moonshot-v1-32k',
  modelEnv: 'MOONSHOT_MODEL',
});
const anthropicProvider = new AnthropicProvider();

export function getAIProvidersSummary(): AIProviderStatus[] {
  return [
    {
      id: 'gemini',
      label: 'Gemini Engine (Primary)',
      role: 'Reasoning, Balanced Generation, Fast Edits & Code Repair',
      configured: geminiProvider.isConfigured(),
      modelId: geminiProvider.getModelId(),
    },
    {
      id: 'llama',
      label: 'Llama Labs (Collab Engine)',
      role: 'Aura × Llama Labs — Ultra-fast Llama 4 / 3.3 3D & 2D world synthesis (LLAMA_API_KEY / GROQ_API_KEY)',
      configured: llamaProvider.isConfigured(),
      modelId: llamaProvider.getModelId(),
    },
    {
      id: 'anthropic',
      label: 'Anthropic (Claude)',
      role: 'Claude Sonnet 4 / Haiku — TypeScript coding, planning & repair (ANTHROPIC_API_KEY)',
      configured: anthropicProvider.isConfigured(),
      modelId: anthropicProvider.getModelId(),
    },
    {
      id: 'openai',
      label: 'OpenAI / Compatible (GPT)',
      role: 'Optional language & code generation provider (OPENAI_API_KEY)',
      configured: openaiProvider.isConfigured(),
      modelId: openaiProvider.getModelId(),
    },
    {
      id: 'kimi',
      label: 'Moonshot (Kimi)',
      role: 'Optional long-context reasoning provider (MOONSHOT_API_KEY)',
      configured: kimiProvider.isConfigured(),
      modelId: kimiProvider.getModelId(),
    },
  ];
}

export function getActiveLLMProvider(providerName: AIProviderId | string = 'gemini'): LLMProvider {
  if (providerName === 'gemini') return geminiProvider;
  if (providerName === 'llama') {
    if (!llamaProvider.isConfigured()) {
      throw new Error('LLAMA_API_KEY (or GROQ_API_KEY / TOGETHER_API_KEY) is not configured on the server.');
    }
    return llamaProvider;
  }
  if (providerName === 'openai') {
    if (!openaiProvider.isConfigured()) throw new Error('OPENAI_API_KEY is not configured on the server.');
    return openaiProvider;
  }
  if (providerName === 'anthropic') {
    if (!anthropicProvider.isConfigured()) {
      throw new Error('ANTHROPIC_API_KEY is not configured on the server.');
    }
    return anthropicProvider;
  }
  if (providerName === 'kimi') {
    if (!kimiProvider.isConfigured()) throw new Error('MOONSHOT_API_KEY is not configured on the server.');
    return kimiProvider;
  }
  throw new Error(`LLM provider "${providerName}" is not configured.`);
}

export async function testLLMProviderConnection(providerName: AIProviderId): Promise<{
  ok: boolean;
  provider: AIProviderId;
  modelId: string;
  latencyMs: number;
  message: string;
}> {
  const start = Date.now();
  const provider = getActiveLLMProvider(providerName);
  const raw = await provider.generateText({
    systemInstruction: 'Respond with valid JSON containing {"status":"ok"}.',
    prompt: 'Ping health check. Return {"status":"ok"}.',
    jsonMode: true,
    modelTier: 'fast',
  });
  const parsed = JSON.parse(extractJsonObject(raw)) as { status?: string };
  return {
    ok: Boolean(parsed),
    provider: provider.name,
    modelId: provider.getModelId('fast'),
    latencyMs: Date.now() - start,
    message: `${provider.name} (${provider.getModelId()}) responded cleanly in ${Date.now() - start}ms.`,
  };
}
