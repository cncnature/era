import type { ZoneDef } from './mapgen';

export type Stat = 'maxHp' | 'maxMp' | 'maxCp' | 'pAtk' | 'mAtk' | 'pDef' | 'mDef' | 'atkSpd' | 'castSpd' | 'crit' | 'speed' | 'acc' | 'eva';
export type Stats = Record<Stat, number>;
export const EQUIP_SLOTS = ['weapon', 'helm', 'chest', 'legs', 'gloves', 'boots', 'neck', 'ear', 'ring'] as const;
export type EquipSlot = typeof EQUIP_SLOTS[number];

export interface ClassDef {
  id: string; name: string; base: 'fighter' | 'mystic'; model: string; desc: string;
  /** [기본값, 레벨당 증가] */
  grow: Partial<Record<Stat, [number, number]>>;
  skills: string[];
  next?: { to: string; lv: number }[];
}
export interface SkillDef {
  id: string; name: string; desc: string; lv: number;
  kind: 'phys' | 'magic' | 'heal' | 'buff' | 'debuff';
  power: number; mp: number; cast: number; reuse: number; range: number;
  aoe?: number; self?: boolean;
  buff?: { stat: Stat; mul: number; dur: number; name: string };
  anim: 'attack' | 'spin' | 'cast' | 'shoot';
  fx: string; icon: string; color: string;
}
export interface MonsterDef {
  id: string; name: string; model: string; lv: number;
  hp: number; pAtk: number; pDef: number; mDef: number; mAtk?: number;
  atkSpd: number; speed: number; range: number; aggro: boolean; exp: number;
  adena: [number, number];
  drops: { item: string; chance: number; min: number; max: number }[];
  scale?: number; tint?: string; boss?: boolean; respawn?: number;
  skill?: { name: string; power: number; range: number; reuse: number; fx: string };
}
export interface ItemDef {
  id: string; name: string; kind: 'currency' | 'potion' | 'etc' | 'weapon' | 'armor' | 'scroll' | 'pet'; icon: string; price: number; stack: boolean; desc: string;
  slot?: EquipSlot; grade?: string; stats?: Partial<Record<Stat, number>>;
  enchant?: 'weapon' | 'armor'; blessed?: boolean;
  pet?: { name: string; model: string; scale: number; atk: number; spd: number };
  use?: { hp?: number; mp?: number; cd: number };
}
export interface NpcDef {
  id: string; name: string; model: string; title: string; lines: string[];
  shop?: string[]; teleports?: { to: string; x: number; y: number; label: string; price: number }[];
}
export interface ModelDef {
  file: string; scale: number; tint?: string; hide?: string[]; static?: 'crawl' | 'stomp' | 'sway';
  anims: { idle?: string; run?: string; attack?: string[]; cast?: string; shoot?: string; spin?: string; hit?: string; die?: string; sit?: string; sitIdle?: string; cheer?: string };
}
export interface SpawnDef { zone: string; monster: string; x: number; y: number; n: number; r: number }
export interface NpcSpot { zone: string; npc: string; x: number; y: number; rot: number }

export interface RawContent {
  classes: ClassDef[]; skills: SkillDef[]; monsters: MonsterDef[]; items: ItemDef[]; npcs: NpcDef[];
  zones: ZoneDef[]; spawns: SpawnDef[]; npcSpots: NpcSpot[]; models: Record<string, ModelDef>;
}
export interface Content extends RawContent {
  classById: Map<string, ClassDef>; skillById: Map<string, SkillDef>; monsterById: Map<string, MonsterDef>;
  itemById: Map<string, ItemDef>; npcById: Map<string, NpcDef>; zoneById: Map<string, ZoneDef>;
}

/** 참조 무결성 검사 후 색인을 붙인다. 문제가 있으면 throw */
export function buildContent(raw: RawContent): Content {
  const idx = <T extends { id: string }>(arr: T[], what: string) => {
    const m = new Map<string, T>(); for (const x of arr) { if (m.has(x.id)) throw new Error(`중복 ${what}: ${x.id}`); m.set(x.id, x); } return m;
  };
  const c: Content = { ...raw, classById: idx(raw.classes, '직업'), skillById: idx(raw.skills, '스킬'), monsterById: idx(raw.monsters, '몬스터'),
    itemById: idx(raw.items, '아이템'), npcById: idx(raw.npcs, 'NPC'), zoneById: idx(raw.zones, '지역') };
  const need = (ok: unknown, msg: string) => { if (!ok) throw new Error(msg); };
  need(c.itemById.has('adena'), '아데나 아이템 없음');
  for (const k of raw.classes) {
    need(raw.models[k.model], `직업 ${k.id} 모델 ${k.model}`);
    for (const s of k.skills) need(c.skillById.has(s), `직업 ${k.id} 스킬 ${s}`);
    for (const n of k.next ?? []) need(c.classById.has(n.to), `직업 ${k.id} 전직 ${n.to}`);
  }
  for (const m of raw.monsters) { need(raw.models[m.model], `몬스터 ${m.id} 모델 ${m.model}`); for (const d of m.drops) need(c.itemById.has(d.item), `몬스터 ${m.id} 드롭 ${d.item}`); }
  for (const it of raw.items) if (it.kind === 'weapon' || it.kind === 'armor') need(it.slot && (EQUIP_SLOTS as readonly string[]).includes(it.slot), `장비 ${it.id} 슬롯`);
  for (const it of raw.items) if (it.pet) need(raw.models[it.pet.model], `펫 ${it.id} 모델`);
  for (const n of raw.npcs) {
    need(raw.models[n.model], `NPC ${n.id} 모델 ${n.model}`);
    for (const s of n.shop ?? []) need(c.itemById.has(s), `NPC ${n.id} 상점 ${s}`);
    for (const t of n.teleports ?? []) need(c.zoneById.has(t.to), `NPC ${n.id} 순간이동 ${t.to}`);
  }
  for (const z of raw.zones) for (const p of z.portals) need(c.zoneById.has(p.to), `지역 ${z.id} 포털 ${p.to}`);
  for (const s of raw.spawns) { need(c.zoneById.has(s.zone), `스폰 지역 ${s.zone}`); need(c.monsterById.has(s.monster), `스폰 몬스터 ${s.monster}`); }
  for (const s of raw.npcSpots) { need(c.zoneById.has(s.zone), `NPC 위치 지역 ${s.zone}`); need(c.npcById.has(s.npc), `NPC 위치 ${s.npc}`); }
  return c;
}
