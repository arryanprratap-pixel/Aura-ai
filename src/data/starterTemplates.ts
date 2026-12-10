import { getStarterTemplates as getServerStarterTemplates } from '../../server/templates/starterTemplates';
import type { ProjectRecord } from '../types/game';

export function getLocalStarterTemplates(): ProjectRecord[] {
  return getServerStarterTemplates();
}
