import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildContent, type Content, type RawContent } from '../shared/content';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'content');
const read = (f: string) => JSON.parse(readFileSync(join(dir, f), 'utf8'));
export function loadContent(): Content {
  const raw: RawContent = {
    classes: read('classes.json'), skills: read('skills.json'), monsters: read('monsters.json'), items: read('items.json'),
    npcs: read('npcs.json'), zones: read('zones.json'), spawns: read('spawns.json'), npcSpots: read('npc_spots.json'), models: read('models.json'),
  };
  return buildContent(raw);
}
