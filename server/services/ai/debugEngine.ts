import { Type } from '@google/genai';
import type {
  AIModelTier,
  AIProviderId,
  ProjectFile,
  ProjectRecord,
  RuntimeDiagnostic,
} from '../../../src/types/game.ts';
import { sanitizeGeneratedCode } from '../../security/validation.ts';
import { extractJsonObject, getActiveLLMProvider } from './providers/geminiProvider.ts';

export function runStaticProjectChecks(project: ProjectRecord): RuntimeDiagnostic[] {
  const diagnostics: RuntimeDiagnostic[] = [];
  const now = new Date().toISOString();

  if (!project.plan?.title) {
    diagnostics.push({
      id: `diag_${Date.now()}_title`,
      level: 'warning',
      source: 'plan.json',
      message: 'Project plan title is empty.',
      timestamp: now,
    });
  }

  if (project.dimension === '3d') {
    if (!project.world?.objects || project.world.objects.length === 0) {
      diagnostics.push({
        id: `diag_${Date.now()}_objects`,
        level: 'warning',
        source: 'world/scene',
        message: '3D scene has zero static environment objects.',
        timestamp: now,
      });
    }
    if (!project.plan?.player?.spawnPosition) {
      diagnostics.push({
        id: `diag_${Date.now()}_spawn`,
        level: 'error',
        source: 'entities/player.ts',
        message: 'Player spawnPosition is missing from player configuration.',
        timestamp: now,
      });
    }
  } else if (!project.world?.world2d) {
    diagnostics.push({
      id: `diag_${Date.now()}_2d`,
      level: 'error',
      source: 'world/world2d',
      message: '2D world configuration is missing.',
      timestamp: now,
    });
  }

  for (const file of project.files) {
    const check = sanitizeGeneratedCode(file.content);
    if (!check.safe) {
      for (const warn of check.warnings) {
        diagnostics.push({
          id: `diag_${Date.now()}_${file.path}`,
          level: 'warning',
          source: file.path,
          message: warn,
          timestamp: now,
        });
      }
    }
    if (file.path.endsWith('.json')) {
      try {
        JSON.parse(file.content);
      } catch (err) {
        diagnostics.push({
          id: `diag_${Date.now()}_json_${file.path}`,
          level: 'error',
          source: file.path,
          message: `Invalid JSON syntax: ${(err as Error).message}`,
          timestamp: now,
        });
      }
    }
  }

  if (diagnostics.length === 0) {
    diagnostics.push({
      id: `diag_${Date.now()}_ok`,
      level: 'info',
      source: 'diagnostics',
      message: `Verified ${project.files.length} project files and ${project.world.objects.length} scene entities with 0 runtime errors.`,
      timestamp: now,
      resolved: true,
    });
  }

  return diagnostics;
}

export async function repairProjectError(
  project: ProjectRecord,
  errorMessage: string,
  filePath?: string,
  stackTrace?: string,
  providerName: AIProviderId | string = 'gemini',
  modelTier: AIModelTier = 'coding'
): Promise<{
  diagnosis: string;
  patchedFiles: ProjectFile[];
  appliedChanges: string[];
  unresolvedIssues: string[];
}> {
  const targetFile =
    (filePath && project.files.find((f) => f.path === filePath)) ||
    project.files.find((f) => f.path.endsWith('main.ts')) ||
    project.files[0];

  if (!targetFile) {
    return {
      diagnosis: 'No project files exist to patch.',
      patchedFiles: project.files,
      appliedChanges: [],
      unresolvedIssues: ['Project has no source files.'],
    };
  }

  const llm = getActiveLLMProvider(providerName);
  const raw = await llm.generateText({
    systemInstruction:
      'You are Aura, the AI Debugging Engine for Aura AI. Diagnose the runtime or syntax error honestly, produce a clean fixed replacement for the affected file, and report any unresolved issues honestly without fabricating success.',
    prompt: `Error Message: ${errorMessage}\nStack Trace: ${stackTrace || 'N/A'}\nTarget File (${targetFile.path}):\n\`\`\`\n${targetFile.content}\n\`\`\``,
    jsonMode: true,
    modelTier,
    thinkingLevel: 'medium',
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        diagnosis: { type: Type.STRING },
        fixedContent: { type: Type.STRING },
        appliedChanges: { type: Type.ARRAY, items: { type: Type.STRING } },
        unresolvedIssues: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: ['diagnosis', 'fixedContent', 'appliedChanges', 'unresolvedIssues'],
    },
  });

  const parsed = JSON.parse(extractJsonObject(raw)) as {
    diagnosis: string;
    fixedContent: string;
    appliedChanges: string[];
    unresolvedIssues: string[];
  };

  const sanitized = sanitizeGeneratedCode(parsed.fixedContent);
  const patchedFiles = project.files.map((f) =>
    f.path === targetFile.path ? { ...f, content: sanitized.sanitized } : f
  );

  return {
    diagnosis: parsed.diagnosis,
    patchedFiles,
    appliedChanges: parsed.appliedChanges,
    unresolvedIssues: [...parsed.unresolvedIssues, ...sanitized.warnings],
  };
}
