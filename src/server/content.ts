import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { buildContent, type Content } from '../shared/content';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'content');
const j = (f: string) => JSON.parse(readFileSync(join(dir, f), 'utf8'));
export function loadContent(): Content {
  return buildContent({ eras: j('eras.json'), zones: j('zones.json'), items: j('items.json'), monsters: j('monsters.json'), spawns: j('spawns.json'),
    nodes: j('nodes.json'), npcs: j('npcs.json'), quests: j('quests.json'), recipes: j('recipes.json'), skills: j('skills.json') });
}
