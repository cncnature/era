// 클라이언트(사람)와 봇이 같은 메시지를 쓴다 — 별도 에이전트 API 없음.
export type C2S =
  | { t: 'login'; name: string; pass: string; create?: boolean }
  | { t: 'in'; seq: number; mx: number; my: number }
  | { t: 'target'; id: number | null }
  | { t: 'skill'; id: string; target?: number }
  | { t: 'chat'; ch: 'say' | 'global' | 'whisper'; msg: string; to?: string }
  | { t: 'use'; slot: number }
  | { t: 'equip'; slot: number }
  | { t: 'unequip'; slot: 'weapon' | 'armor' | 'tool' }
  | { t: 'drop'; slot: number }
  | { t: 'interact'; id: number }
  | { t: 'accept'; quest: string }
  | { t: 'turnin'; quest: string }
  | { t: 'craft'; recipe: string }
  | { t: 'donate'; slot: number; qty: number }
  | { t: 'buy'; item: string; qty: number }
  | { t: 'sell'; slot: number; qty: number }
  | { t: 'respawn' }
  | { t: 'ping'; c: number };

export interface WireEnt {
  id: number; k: 'p' | 'm' | 'n' | 'r' | 'i';
  x: number; y: number; hp?: number; mh?: number;
  d: string;       // 종류 id(몬스터/npc/노드/아이템) 또는 플레이어 이름
  lv?: number; f?: number;   // f: 비트 플래그 1=공격중 2=사망 4=채집불가
}
export interface Me {
  x: number; y: number; hp: number; mh: number; xp: number; xn: number; lv: number; ack: number; shells: number; zone: string;
}
export interface ItemStack { id: string; q: number }
export interface QuestState { id: string; state: 'active' | 'ready' | 'done'; prog: number }
export interface Ev { k: 'dmg' | 'heal' | 'miss' | 'lvl' | 'fx'; id: number; v?: number; x: number; y: number; crit?: boolean; s?: string }

export type S2C =
  | { t: 'welcome'; id: number; me: Me; zone: { id: string; name: string; w: number; h: number; seed: number }; era: EraInfo; tick: number }
  | { t: 'err'; msg: string }
  | { t: 'snap'; tick: number; me: Me; add: WireEnt[]; rm: number[]; ev: Ev[] }
  | { t: 'inv'; items: (ItemStack | null)[]; eq: { weapon: string | null; armor: string | null; tool: string | null } }
  | { t: 'quests'; list: QuestState[] }
  | { t: 'chat'; ch: string; from: string; msg: string }
  | { t: 'era'; era: EraInfo }
  | { t: 'zone'; zone: { id: string; name: string; w: number; h: number; seed: number }; me: Me }
  | { t: 'dialog'; npc: string; name: string; text: string; quests: { id: string; title: string; state: string; desc: string }[]; shop?: { item: string; price: number }[]; monument?: boolean }
  | { t: 'pong'; c: number; tick: number }
  | { t: 'log'; msg: string };

export interface EraInfo { id: number; name: string; points: number; next: number | null; top: { name: string; pts: number }[] }
