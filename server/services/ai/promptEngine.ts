import { Type } from '@google/genai';
import type { AIModelTier, GamePlan, PromptAnalysis } from '../../../src/types/game.ts';
import { extractJsonObject, getActiveLLMProvider } from './providers/geminiProvider.ts';

export async function analyzePrompt(
  prompt: string,
  dimensionHint: 'auto' | '3d' | '2d' = 'auto',
  modelTier: AIModelTier = 'balanced',
  providerName = 'gemini'
): Promise<PromptAnalysis> {
  const llm = getActiveLLMProvider(providerName);

  const raw = await llm.generateText({
    systemInstruction:
      'You are Aura, the Prompt Understanding Engine for Aura AI. Extract exact game architecture requirements from the user prompt. Return valid JSON only.',
    prompt: `Analyze this game idea and extract structured game requirements.\nDimension preference: ${dimensionHint}\nUser Prompt: "${prompt}"`,
    jsonMode: true,
    modelTier,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        genre: { type: Type.STRING },
        dimension: { type: Type.STRING, enum: ['3d', '2d'] },
        mechanics: { type: Type.ARRAY, items: { type: Type.STRING } },
        playerEntity: { type: Type.STRING },
        environmentTheme: { type: Type.STRING },
        requiredObjects: { type: Type.ARRAY, items: { type: Type.STRING } },
        physicsRequirements: { type: Type.ARRAY, items: { type: Type.STRING } },
        platforms: { type: Type.ARRAY, items: { type: Type.STRING } },
        visualStyle: { type: Type.STRING },
        weatherRequested: {
          type: Type.STRING,
          enum: ['clear', 'rain', 'monsoon', 'fog', 'snow'],
        },
        timeOfDayRequested: {
          type: Type.STRING,
          enum: ['dawn', 'noon', 'golden_hour', 'dusk', 'night'],
        },
      },
      required: [
        'genre',
        'dimension',
        'mechanics',
        'playerEntity',
        'environmentTheme',
        'requiredObjects',
        'physicsRequirements',
        'platforms',
        'visualStyle',
        'weatherRequested',
        'timeOfDayRequested',
      ],
    },
  });

  const parsed = JSON.parse(extractJsonObject(raw)) as PromptAnalysis;
  if (dimensionHint === '2d' || dimensionHint === '3d') {
    parsed.dimension = dimensionHint;
  }
  return parsed;
}

export async function createGamePlan(
  prompt: string,
  analysis: PromptAnalysis,
  modelTier: AIModelTier = 'balanced',
  providerName = 'gemini'
): Promise<GamePlan> {
  const llm = getActiveLLMProvider(providerName);

  const raw = await llm.generateText({
    systemInstruction:
      'You are Aura, the Game Planner for Aura AI. Design a complete, structured, production-ready game architecture plan matching the analyzed prompt. Use threejs-pbr for 3D games and phaser3-arcade for 2D games. Keep missions and coordinates grounded in a -180 to +180 meter world arena. Return valid JSON only.',
    prompt: `User Prompt: "${prompt}"\nAnalyzed Requirements: ${JSON.stringify(analysis)}\n\nGenerate a full GamePlan JSON.`,
    jsonMode: true,
    modelTier,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING },
        description: { type: Type.STRING },
        gameType: { type: Type.STRING },
        dimension: { type: Type.STRING, enum: ['3d', '2d'] },
        engine: { type: Type.STRING, enum: ['threejs-pbr', 'phaser3-arcade', 'canvas2d-arcade'] },
        scenes: { type: Type.ARRAY, items: { type: Type.STRING } },
        environmentSummary: { type: Type.STRING },
        assetRequirements: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              query: { type: Type.STRING },
              category: {
                type: Type.STRING,
                enum: [
                  'vehicle',
                  'building',
                  'skyscraper',
                  'village_house',
                  'tree',
                  'flyover',
                  'road_prop',
                  'streetlight',
                  'traffic_car',
                  'auto_rickshaw',
                  'terrain_feature',
                  'water',
                  'collectible',
                  'obstacle',
                ],
              },
              count: { type: Type.INTEGER },
              priority: { type: Type.STRING, enum: ['high', 'medium', 'low'] },
            },
            required: ['query', 'category', 'count', 'priority'],
          },
        },
        player: {
          type: Type.OBJECT,
          properties: {
            type: {
              type: Type.STRING,
              enum: [
                'sports_car',
                'rally_car',
                'suv',
                'character',
                '2d_runner',
                '2d_car',
                '2d_platformer',
              ],
            },
            name: { type: Type.STRING },
            color: { type: Type.STRING },
            accentColor: { type: Type.STRING },
            topSpeed: { type: Type.NUMBER },
            acceleration: { type: Type.NUMBER },
            handling: { type: Type.NUMBER },
            braking: { type: Type.NUMBER },
            mass: { type: Type.NUMBER },
            spawnPosition: {
              type: Type.OBJECT,
              properties: {
                x: { type: Type.NUMBER },
                y: { type: Type.NUMBER },
                z: { type: Type.NUMBER },
              },
              required: ['x', 'y', 'z'],
            },
          },
          required: [
            'type',
            'name',
            'color',
            'accentColor',
            'topSpeed',
            'acceleration',
            'handling',
            'braking',
            'mass',
            'spawnPosition',
          ],
        },
        controls: {
          type: Type.OBJECT,
          properties: {
            keyboard: { type: Type.ARRAY, items: { type: Type.STRING } },
            touch: { type: Type.ARRAY, items: { type: Type.STRING } },
          },
          required: ['keyboard', 'touch'],
        },
        mechanics: { type: Type.ARRAY, items: { type: Type.STRING } },
        lightingSummary: { type: Type.STRING },
        audioEffects: { type: Type.ARRAY, items: { type: Type.STRING } },
        physicsSummary: { type: Type.STRING },
        missions: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              title: { type: Type.STRING },
              description: { type: Type.STRING },
              targetPosition: {
                type: Type.OBJECT,
                properties: {
                  x: { type: Type.NUMBER },
                  y: { type: Type.NUMBER },
                  z: { type: Type.NUMBER },
                },
                required: ['x', 'y', 'z'],
              },
              rewardPoints: { type: Type.INTEGER },
              completed: { type: Type.BOOLEAN },
            },
            required: ['id', 'title', 'description', 'targetPosition', 'rewardPoints', 'completed'],
          },
        },
        uiElements: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: [
        'title',
        'description',
        'gameType',
        'dimension',
        'engine',
        'scenes',
        'environmentSummary',
        'assetRequirements',
        'player',
        'controls',
        'mechanics',
        'lightingSummary',
        'audioEffects',
        'physicsSummary',
        'missions',
        'uiElements',
      ],
    },
  });

  const plan = JSON.parse(extractJsonObject(raw)) as GamePlan;
  plan.dimension = analysis.dimension;
  plan.engine = analysis.dimension === '2d' ? 'phaser3-arcade' : 'threejs-pbr';
  return plan;
}
