export const TICK_HZ = 20;
export const TICK_MS = 1000 / TICK_HZ;
export const SNAP_EVERY = 2;          // 10Hz 스냅샷
export const VIEW_R = 22;             // 관심영역 반경(타일)
export const CELL = 8;                // 공간 격자 크기
export const PLAYER_SPEED = 4.2;      // 타일/초
export const PLAYER_RADIUS = 0.3;
export const INV_SLOTS = 24;
export const MAX_LEVEL = 30;

export enum T { GRASS = 0, DIRT = 1, SAND = 2, WATER = 3, ROCK = 4, FLOOR = 5, WALL = 6, PORTAL = 7 }
export const BLOCKED = new Set<number>([T.WATER, T.ROCK, T.WALL]);

export const xpForLevel = (lv: number) => Math.floor(40 * Math.pow(lv, 1.55));
