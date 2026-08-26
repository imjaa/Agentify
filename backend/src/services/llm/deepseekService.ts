/**
 * DeepSeek LLM Service
 * Foundation – LLM integration for text-to-workflow parsing.

 * Every call emits a BarrierX Analytics `llm` event (fire-and-forget)
 * with token counts, duration, cost_usd, success/failure, and tenant/user context.
 */

import { createDeepSeek } from '@ai-sdk/deepseek';
import { generateText, generateObject } from 'ai';
import { config } from '../../config/env';
import { trackEvent } from '../analytics/barrierxAnalyticsClient';
import { z } from 'zod';

// ============================================
// DEEPSEEK CLIENT CONFIGURATION
// ============================================

const deepseekProvider = createDeepSeek({
  apiKey: config.deepseek.apiKey,
});

export const getDeepSeekModel = (modelType: 'chat' | 'reasoner' = 'chat') => {
  const modelName = modelType === 'reasoner' ? 'deepseek-reasoner' : 'deepseek-chat';
  return deepseekProvider(modelName);
};

// ANALYTICS CONTEXT (passed through from callers)

export interface AnalyticsContext {
  tenantId?: string;
  userId?: string;
  taskName?: string;
  runId?: string;
}

interface ModelPricing {
  inputPer1M: number;
  outputPer1M: number;
}

const MODEL_PRICING: Record<string, ModelPricing> = {
  'deepseek-chat':    { inputPer1M: 0.14,  outputPer1M: 0.28  },
  'deepseek-reasoner': { inputPer1M: 0.55,  outputPer1M: 2.19 },
};

function estimateCost(modelName: string, inputTokens: number, outputTokens: number): number | undefined {
  const pricing = MODEL_PRICING[modelName];
  if (!pricing) return undefined;
  return (inputTokens * pricing.inputPer1M + outputTokens * pricing.outputPer1M) / 1_000_000;
}

// ============================================
// SHARED LLM EVENT EMITTER
// ============================================

type LlmEventBase = {
  type: 'llm';
  timestamp: string;
  integration_name: string;
  model: string;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  success: boolean;
  source: string;
  runtime: string;
  cost_usd?: number;
  duration_ms: number;
  tenant_id?: string;
  user_id?: string;
  task_name?: string;
  run_id?: string;
  [key: string]: unknown;
};

function emitLlmEvent(event: LlmEventBase): void {
  trackEvent(event);
}

function buildLlmEvent(args: {
  modelName: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  durationMs: number;
  success: boolean;
  error?: { name: string; message: string };
  ctx?: AnalyticsContext;
}): LlmEventBase {
  const costUsd = estimateCost(args.modelName, args.inputTokens, args.outputTokens);

  return {
    type: 'llm',
    timestamp: new Date().toISOString(),
    integration_name: 'deepseek',
    model: args.modelName,
    prompt_tokens: args.inputTokens,
    completion_tokens: args.outputTokens,
    total_tokens: args.totalTokens,
    success: args.success,
    source: 'agentx',
    runtime: 'agentx',
    ...(costUsd !== undefined ? { cost_usd: costUsd } : {}),
    duration_ms: args.durationMs,
    tenant_id: args.ctx?.tenantId,
    user_id: args.ctx?.userId,
    task_name: args.ctx?.taskName,
    run_id: args.ctx?.runId,
    ...(args.error ? { error: args.error } : {}),
  };
}

// TEXT GENERATION

export const generateCompletion = async (params: {
  prompt: string;
  systemPrompt?: string;
  temperature?: number;
  maxTokens?: number;
  modelType?: 'chat' | 'reasoner';
  ctx?: AnalyticsContext;
}): Promise<string> => {
  const {
    prompt,
    systemPrompt = 'You are a helpful AI assistant for AgentX, a RevOps automation platform.',
    temperature = 0.7,
    maxTokens = 2000,
    modelType = 'chat',
    ctx,
  } = params;

  const modelName = modelType === 'reasoner' ? 'deepseek-reasoner' : 'deepseek-chat';

  try {
    console.log('🤖 DeepSeek: Generating completion...');
    console.log(`   Model: ${modelName}`);
    console.log(`   Prompt length: ${prompt.length} chars`);

    const startTime = Date.now();

    const { text, usage } = await generateText({
      model: getDeepSeekModel(modelType),
      prompt,
      system: systemPrompt,
      temperature,
      // maxTokens, // DeepSeek SDK doesn't support maxTokens directly in generateText yet
    });

    const durationMs = Date.now() - startTime;
    console.log(`✅ DeepSeek: Completion generated in ${durationMs}ms`);
    console.log(`   Output length: ${text.length} chars`);

    // Emit analytics event (fire-and-forget)
    const inputTokens  = usage?.inputTokens  ?? 0;
    const outputTokens = usage?.outputTokens ?? 0;
    const totalTokens  = usage?.totalTokens  ?? inputTokens + outputTokens;

    emitLlmEvent(buildLlmEvent({
      modelName,
      inputTokens,
      outputTokens,
      totalTokens,
      durationMs,
      success: true,
      ctx,
    }));

    return text;
  } catch (error: any) {
    console.error('❌ DeepSeek completion error:', error.message);

    emitLlmEvent(buildLlmEvent({
      modelName,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      durationMs: 0,
      success: false,
      error: { name: 'DeepSeekCompletionError', message: String(error?.message || error) },
      ctx,
    }));

    throw new Error(`DeepSeek completion failed: ${error.message}`);
  }
};

// ============================================
// STRUCTURED OUTPUT GENERATION
// ============================================

/**
 * Generate structured object with DeepSeek using zod schema.
 * This is the core function for parsing NL prompts → workflow JSON.
 * Emits a BarrierX Analytics `llm` event on every call.
 */
export const generateStructuredOutput = async <T>(params: {
  prompt: string;
  systemPrompt?: string;
  schema: z.ZodSchema<T>;
  temperature?: number;
  modelType?: 'chat' | 'reasoner';
  ctx?: AnalyticsContext;
}): Promise<T> => {
  const {
    prompt,
    systemPrompt = 'You are a helpful AI assistant.',
    schema,
    temperature = 0.3,
    modelType = 'chat',
    ctx,
  } = params;

  const modelName = modelType === 'reasoner' ? 'deepseek-reasoner' : 'deepseek-chat';

  try {
    console.log('🤖 DeepSeek: Generating structured output...');
    console.log(`   Model: ${modelName}`);
    console.log(`   Prompt length: ${prompt.length} chars`);

    const startTime = Date.now();

    const { object, usage } = await generateObject({
      model: getDeepSeekModel(modelType),
      prompt,
      system: systemPrompt,
      schema,
      temperature,
      mode: 'json',
    });

    const durationMs = Date.now() - startTime;
    console.log(`✅ DeepSeek: Structured output generated in ${durationMs}ms`);

    // Emit analytics event (fire-and-forget)
    const inputTokens  = usage?.inputTokens  ?? 0;
    const outputTokens = usage?.outputTokens ?? 0;
    const totalTokens  = usage?.totalTokens  ?? inputTokens + outputTokens;

    emitLlmEvent(buildLlmEvent({
      modelName,
      inputTokens,
      outputTokens,
      totalTokens,
      durationMs,
      success: true,
      ctx,
    }));

    return object as T;
  } catch (error: any) {
    console.error('❌ DeepSeek structured output error:', error.message);

    emitLlmEvent(buildLlmEvent({
      modelName,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      durationMs: 0,
      success: false,
      error: { name: 'DeepSeekStructuredOutputError', message: String(error?.message || error) },
      ctx,
    }));

    throw new Error(`DeepSeek structured output failed: ${error.message}`);
  }
};

// BATCH PROCESSING

/**
 * Process multiple prompts in parallel (with rate limiting).
 * Analytics context is forwarded to each individual call.
 */
export const generateBatch = async (params: {
  prompts: string[];
  systemPrompt?: string;
  temperature?: number;
  maxTokens?: number;
  maxConcurrent?: number;
  ctx?: AnalyticsContext;
}): Promise<string[]> => {
  const { prompts, maxConcurrent = 5, ctx, ...otherParams } = params;

  console.log(`🤖 DeepSeek: Batch processing ${prompts.length} prompts (max ${maxConcurrent} concurrent)`);

  const results: string[] = [];

  // Process in chunks to avoid rate limits
  for (let i = 0; i < prompts.length; i += maxConcurrent) {
    const chunk = prompts.slice(i, i + maxConcurrent);
    console.log(`   Processing chunk ${Math.floor(i / maxConcurrent) + 1}/${Math.ceil(prompts.length / maxConcurrent)}`);

    const chunkResults = await Promise.all(
      chunk.map(prompt =>
        generateCompletion({ ...otherParams, prompt, ctx }),
      ),
    );

    results.push(...chunkResults);
  }

  console.log(`✅ DeepSeek: Batch complete (${results.length} results)`);
  return results;
};

// ============================================
// STREAMING (Future Enhancement)
// ============================================

/**
 * Stream text generation (for future real-time UI updates)
 * Not implemented in Phase 1 but leaving hook for Phase 5
 */
export const streamCompletion = async (params: {
  prompt: string;
  systemPrompt?: string;
  onChunk: (chunk: string) => void;
}): Promise<void> => {
  // TODO: Implement streaming in Phase 5 for real-time UI updates
  throw new Error('Streaming not yet implemented');
};
