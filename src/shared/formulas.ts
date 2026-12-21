import type { ClassDef, Stats, Stat } from './content';
import { MAX_LEVEL } from './constants';

/** lv → lv+1 에 필요한 경험치 */
export const expToNext = (lv: number) => (lv >= MAX_LEVEL ? Infinity : Math.floor(60 * Math.pow(lv, 2.4)));

const BASE: Stats = { maxHp: 100, maxMp: 40, maxCp: 60, pAtk: 10, mAtk: 6, pDef: 40, mDef: 30, atkSpd: 1.1, castSpd: 1, crit: 4, speed: 5.2, acc: 30, eva: 30 };

export function classStats(k: ClassDef, lv: number): Stats {
  const s = { ...BASE };
  for (const [key, [b, per]] of Object.entries(k.grow) as [Stat, [number, number]][]) s[key] = b + per * (lv - 1);
  return s;
}

/** 물리 피해(일반 공격·물리 스킬). power 는 스킬 위력(일반 공격은 0) */
export function physDamage(pAtk: number, pDef: number, power: number, crit: boolean, r: () => number) {
  const base = ((pAtk + power) * 70) / Math.max(1, pDef);
  return Math.max(1, Math.round(base * (0.9 + r() * 0.2) * (crit ? 2 : 1)));
}
/** 마법 피해. 리니지2식으로 √마공에 비례 */
export function magicDamage(mAtk: number, mDef: number, power: number, crit: boolean, r: () => number) {
  const base = (91 * Math.sqrt(mAtk) * power) / Math.max(1, mDef);
  return Math.max(1, Math.round(base * (0.9 + r() * 0.2) * (crit ? 2.5 : 1)));
}
/** 명중 확률: 기본 90%, 레벨 차·회피 보정, 60~98% 사이 */
export function hitChance(acc: number, eva: number, lvDiff: number) {
  return Math.min(0.98, Math.max(0.6, 0.9 + (acc - eva) * 0.01 + lvDiff * 0.02));
}
/** 레벨 차이에 따른 경험치 보정(너무 약한 몹은 적게) */
export function expMul(playerLv: number, mobLv: number) {
  const d = playerLv - mobLv;
  if (d <= 5) return 1;
  return Math.max(0.05, 1 - (d - 5) * 0.12);
}
