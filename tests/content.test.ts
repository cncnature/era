import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { loadContent } from '../src/server/content';
import { generateMap, reachable } from '../src/shared/mapgen';

describe('콘텐츠', () => {
  const c = loadContent();
  it('참조 무결성', () => { expect(c.classes.length).toBeGreaterThan(1); });
  it('모든 모델 파일이 있다', () => { for (const m of Object.values(c.models)) expect(existsSync('assets/models/' + m.file), m.file).toBe(true); });
  it('모든 포털·NPC·스폰이 시작점에서 걸어서 닿는다', () => {
    for (const z of c.zones) { const map = generateMap(z);
      for (const p of z.portals) expect(reachable(map, z.spawn.x, z.spawn.y, p.x, p.y), `${z.id}→${p.to}`).toBe(true);
      for (const s of c.spawns.filter((s) => s.zone === z.id)) expect(reachable(map, z.spawn.x, z.spawn.y, s.x, s.y), `${z.id} ${s.monster}`).toBe(true);
    }
  });
});
