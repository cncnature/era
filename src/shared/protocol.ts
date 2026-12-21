// 클라이언트 → 서버
export type C2S =
  | { t: 'login'; name: string; pass: string; create?: boolean; cls?: string }
  | { t: 'move'; x: number; y: number }                 // 땅 클릭
  | { t: 'target'; id: number }                          // 클릭 선택 (0 = 해제)
  | { t: 'attack'; id: number }                          // 공격(두 번 클릭·F)
  | { t: 'skill'; id: string }                           // 현재 대상에게 스킬
  | { t: 'stop' }
  | { t: 'sit' }
  | { t: 'pickup'; id: number }
  | { t: 'talk'; id: number }
  | { t: 'buy'; npc: number; item: string; n: number }
  | { t: 'sell'; npc: number; slot: number; n: number }
  | { t: 'teleport'; npc: number; idx: number }
  | { t: 'use'; slot: number }
  | { t: 'equip'; slot: number }                         // 가방 칸 → 장착
  | { t: 'unequip'; slot: string }                       // 장비 칸 → 가방
  | { t: 'save' }
  | { t: 'auto'; on: boolean }
  | { t: 'enchant'; scroll: number; inv?: number; eq?: string }       // 주문서 칸 + 대상(가방 칸 또는 장비 칸)
  | { t: 'pvp'; on: boolean }
  | { t: 'party'; op: 'invite' | 'leave' | 'kick'; id?: number }
  | { t: 'clan'; op: 'create' | 'invite' | 'leave' | 'kick' | 'disband'; id?: number; name?: string }
  | { t: 'trade'; op: 'req' | 'add' | 'remove' | 'adena' | 'ok' | 'cancel'; id?: number; slot?: number; n?: number; idx?: number }
  | { t: 'answer'; id: number; yes: boolean }
  | { t: 'chat'; msg: string }
  | { t: 'respawn' }
  | { t: 'ping'; c: number };

/** 엔티티 종류: p 플레이어, m 몬스터, n NPC, d 떨어진 아이템 */
export interface WireEnt {
  id: number; k: 'p' | 'm' | 'n' | 'd' | 'e';     // e = 펫
  x: number; y: number; r: number;            // 위치(m), 바라보는 방향(rad)
  name: string; lv: number; hp: number;       // hp: 0~100 %
  model: string; st: Act; tg: number;
  title?: string; wpn?: string; wpnE?: number; pvp?: boolean; clan?: string; owner?: string; boss?: boolean; item?: string; n?: number; cls?: string; scale?: number; tint?: string; aggro?: boolean;
}
export type Act = 'idle' | 'run' | 'atk' | 'cast' | 'dead' | 'sit';

export interface Me {
  id: number; name: string; cls: string; clsName: string; lv: number; exp: number; next: number;
  hp: number; mp: number; cp: number; maxHp: number; maxMp: number; maxCp: number;
  pAtk: number; mAtk: number; pDef: number; mDef: number; atkSpd: number; castSpd: number; crit: number; speed: number;
  adena: number; target: number; cast?: { skill: string; end: number; total: number };
  auto: boolean; pvp: boolean;
  cd: Record<string, number>; buffs: { name: string; left: number }[]; skills: string[];
}

export type Ev =
  | { k: 'dmg'; a: number; t: number; v: number; crit?: boolean; miss?: boolean; skill?: string }
  | { k: 'heal'; t: number; v: number }
  | { k: 'cast'; a: number; t: number; skill: string; ms: number }
  | { k: 'fx'; a: number; t: number; fx: string }
  | { k: 'swing'; a: number; t: number }
  | { k: 'lvl'; id: number; lv: number }
  | { k: 'die'; id: number }
  | { k: 'pick'; id: number; by: number };

export type S2C =
  | { t: 'welcome'; id: number; me: Me; zone: ZoneInfo; tick: number }
  | { t: 'err'; msg: string }
  | { t: 'zone'; zone: ZoneInfo }
  | { t: 'snap'; tick: number; me: Me; add: WireEnt[]; rm: number[]; ev: Ev[] }
  | { t: 'inv'; items: (InvSlot | null)[]; equip: Record<string, string | null>; enc: Record<string, number> }
  | { t: 'ask'; id: number; text: string }
  | { t: 'party'; members: { id: number; name: string; lv: number; hp: number; mp: number; cls: string; leader: boolean }[] }
  | { t: 'clan'; name: string | null; leader?: string; members?: { name: string; lv: number; on: boolean }[] }
  | { t: 'trade'; open: boolean; with?: string; mine?: InvSlot[]; theirs?: InvSlot[]; myAdena?: number; theirAdena?: number; myOk?: boolean; theirOk?: boolean }
  | { t: 'chat'; ch: 'all' | 'sys' | 'party' | 'clan' | 'dmg' | 'exp'; from: string; msg: string }
  | { t: 'dialog'; npc: number; name: string; title: string; text: string; shop?: { item: string; price: number }[]; teleports?: { label: string; price: number }[] }
  | { t: 'dead' }
  | { t: 'pong'; c: number };

export interface InvSlot { id: string; n: number; e?: number }
export interface ZoneInfo { id: string; name: string }
