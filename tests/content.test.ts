import { describe, it, expect } from 'vitest';
import { loadContent } from '../src/server/content';
import { generateMap, reachable, tileAt } from '../src/shared/mapgen';
import { T } from '../src/shared/constants';

describe('콘텐츠', () => {
  const c = loadContent();
  it('참조 무결성 통과', () => expect(c.zones.length).toBeGreaterThan(0));
  it('모든 존에서 스폰→포털이 걸어서 도달 가능', () => {
    for (const z of c.zones) {
      const m = generateMap(z);
      for (const p of z.portals) expect(reachable(m, z.spawn.x, z.spawn.y, p.x, p.y), `${z.id}->${p.to}`).toBe(true);
    }
  });
  it('포털 도착 지점이 서 있을 수 있는 칸', () => {
    for (const z of c.zones) for (const p of z.portals) {
      const dest = generateMap(c.zones.find((q) => q.id === p.to)!);
      const t = tileAt(dest, p.tx, p.ty);
      expect([T.WATER, T.ROCK, T.WALL]).not.toContain(t);
    }
  });
  it('맵 생성은 결정적', () => {
    const a = generateMap(c.zones[1]), b = generateMap(c.zones[1]);
    expect(Buffer.from(a.tiles).equals(Buffer.from(b.tiles))).toBe(true);
  });
});

import { existsSync } from 'node:fs';
describe('스프라이트', () => {
  const c = loadContent();
  it('sprite 가 지정된 몬스터는 파일이 실제로 있다', () => {
    const root = new URL('..', import.meta.url).pathname;
    for (const m of c.monsters.values()) if (m.sprite) expect(existsSync(`${root}assets/third_party/reldens/sprites/monster-${m.sprite}.png`), m.id).toBe(true);
  });
});
