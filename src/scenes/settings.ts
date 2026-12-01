// The player's mission setup (map, squad, auto skills, fog). Kept in Phaser's registry while the
// game runs, and remembered in the browser between visits where storage is available.

import type Phaser from 'phaser';
import { MAPS } from '../data/map';
import { DEFAULT_SQUAD, ROSTER, SQUAD_SIZE } from '../data/units';

export interface Setup {
  mapIndex: number;
  squad: string[];
  autoSkills: Record<string, boolean>;
  fog: boolean;
}

const STORAGE_KEY = 'holdout.setup.v1';

/** Current setup: from this session's registry, else from storage, else defaults. */
export function loadSetup(registry: Phaser.Data.DataManager): Setup {
  const fromRegistry = registry.get('setup') as Setup | undefined;
  if (fromRegistry) return fromRegistry;
  const setup = sanitise(readStorage());
  registry.set('setup', setup);
  return setup;
}

export function saveSetup(registry: Phaser.Data.DataManager, setup: Setup) {
  const clean = sanitise(setup);
  registry.set('setup', clean);
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(clean)); } catch { /* private window or storage blocked */ }
}

function readStorage(): Partial<Setup> {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') ?? {}; } catch { return {}; }
}

/** Never trust stored data blindly: maps or soldiers may have been renamed since it was saved. */
function sanitise(s: Partial<Setup>): Setup {
  const ids = new Set(ROSTER.map((d) => d.id));
  const squad = Array.isArray(s.squad) ? [...new Set(s.squad.filter((id) => ids.has(id)))].slice(0, SQUAD_SIZE) : [];
  const auto: Record<string, boolean> = {};
  if (s.autoSkills && typeof s.autoSkills === 'object') {
    for (const [k, v] of Object.entries(s.autoSkills)) if (ids.has(k)) auto[k] = !!v;
  }
  const mapIndex = Number.isInteger(s.mapIndex) && s.mapIndex! >= 0 && s.mapIndex! < MAPS.length ? s.mapIndex! : 0;
  return { mapIndex, squad: squad.length ? squad : [...DEFAULT_SQUAD], autoSkills: auto, fog: s.fog ?? true };
}
