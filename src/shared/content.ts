import type { ZoneDef } from './mapgen';

export interface ItemDef { id: string; name: string; type: 'mat' | 'food' | 'weapon' | 'armor' | 'tool'; icon: string; sell: number; era: number;
  heal?: number; atk?: number; def?: number; range?: number; cd?: number; reqLv?: number; tier?: number; eraPts?: number }
export interface MonsterDef { id: string; name: string; icon: string; sprite?: string; lv: number; hp: number; atk: number; def: number; xp: number; speed: number;
  aggro: number; range: number; cd: number; respawn: number; minEra?: number; drops: { item: string; p: number }[]; shells: [number, number] }
export interface SpawnDef { zone: string; monster: string; n: number; area: [number, number, number, number]; minEra?: number }
export interface NodeDef { id: string; name: string; icon: string; item: string; q: [number, number]; tier: number; respawn: number; minEra?: number; extra?: { item: string; p: number }[] }
export interface NodePlacement { zone: string; node: string; n: number; area: [number, number, number, number] }
export interface NpcDef { id: string; name: string; icon: string; zone: string; x: number; y: number; text: string; quests: string[]; monument?: boolean; shop?: { item: string; price: number }[] }
export interface QuestDef { id: string; npc: string; title: string; desc: string; type: 'kill' | 'collect' | 'donate'; target: string; count: number; xp: number; shells: number; items: { item: string; q: number }[]; req?: string }
export interface RecipeDef { id: string; out: string; q: number; in: { item: string; q: number }[]; era: number }
export interface SkillDef { id: string; name: string; icon: string; lv: number; cd: number; type: 'hit' | 'heal' | 'aoe'; mult?: number; range?: number; heal?: number; radius?: number }
export interface EraDef { id: number; name: string; goal: number }

export interface Content {
  eras: EraDef[]; zones: ZoneDef[]; items: Map<string, ItemDef>; monsters: Map<string, MonsterDef>; spawns: SpawnDef[];
  nodes: Map<string, NodeDef>; placements: NodePlacement[]; npcs: Map<string, NpcDef>; quests: Map<string, QuestDef>;
  recipes: RecipeDef[]; skills: Map<string, SkillDef>;
}

const byId = <T extends { id: string }>(a: T[]) => new Map(a.map((x) => [x.id, x]));

/** 콘텐츠 검증: 참조 무결성을 시작 시점에 확인해, 오타로 인한 런타임 오류를 막는다. */
export function buildContent(raw: { eras: any; zones: any; items: any; monsters: any; spawns: any; nodes: any; npcs: any; quests: any; recipes: any; skills: any }): Content {
  const c: Content = {
    eras: raw.eras, zones: raw.zones, items: byId<ItemDef>(raw.items), monsters: byId<MonsterDef>(raw.monsters), spawns: raw.spawns,
    nodes: byId<NodeDef>(raw.nodes.defs), placements: raw.nodes.placements, npcs: byId<NpcDef>(raw.npcs), quests: byId<QuestDef>(raw.quests),
    recipes: raw.recipes, skills: byId<SkillDef>(raw.skills),
  };
  const errs: string[] = [];
  const need = (ok: boolean, m: string) => { if (!ok) errs.push(m); };
  const zoneIds = new Set(c.zones.map((z) => z.id));
  need(c.eras.every((e, i) => e.id === i) , 'eras id는 0부터 연속이어야 합니다');
  const chk = (id: string, where: string) => need(c.items.has(id), `${where}: 알 수 없는 아이템 ${id}`);
  for (const m of c.monsters.values()) m.drops.forEach((d) => chk(d.item, `monster ${m.id}`));
  for (const n of c.nodes.values()) { chk(n.item, `node ${n.id}`); n.extra?.forEach((e) => chk(e.item, `node ${n.id}`)); }
  for (const s of c.spawns) { need(zoneIds.has(s.zone), `spawn zone ${s.zone}`); need(c.monsters.has(s.monster), `spawn monster ${s.monster}`); }
  for (const p of c.placements) { need(zoneIds.has(p.zone), `placement zone ${p.zone}`); need(c.nodes.has(p.node), `placement node ${p.node}`); }
  for (const n of c.npcs.values()) { need(zoneIds.has(n.zone), `npc zone ${n.zone}`); n.quests.forEach((q) => need(c.quests.has(q), `npc ${n.id} quest ${q}`)); n.shop?.forEach((s) => chk(s.item, `npc ${n.id} shop`)); }
  for (const q of c.quests.values()) {
    need(c.npcs.has(q.npc), `quest ${q.id} npc`);
    if (q.type === 'kill') need(c.monsters.has(q.target), `quest ${q.id} target`);
    if (q.type === 'collect') chk(q.target, `quest ${q.id}`);
    q.items.forEach((i) => chk(i.item, `quest ${q.id} reward`));
    if (q.req) need(c.quests.has(q.req), `quest ${q.id} req`);
  }
  for (const r of c.recipes) { chk(r.out, `recipe ${r.id}`); r.in.forEach((i) => chk(i.item, `recipe ${r.id}`)); }
  for (const z of c.zones) z.portals.forEach((p) => {
    need(zoneIds.has(p.to), `portal ${z.id}->${p.to}`);
    const dest = c.zones.find((q) => q.id === p.to); if (dest) need(p.tx > 0 && p.ty > 0 && p.tx < dest.w - 1 && p.ty < dest.h - 1, `portal ${z.id}->${p.to} 도착 좌표`);
  });
  if (errs.length) throw new Error('콘텐츠 오류:\n' + errs.join('\n'));
  return c;
}
