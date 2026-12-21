export const TICK_HZ = 20;
export const TICK_MS = 1000 / TICK_HZ;
export const SNAP_EVERY = 2;          // 2틱마다(10Hz) 스냅샷
export const VIEW_R = 34;             // 시야 반경(타일 = 미터)
export const CELL = 8;                // 공간 해시 칸 크기
export const RUN_SPEED = 5.2;         // 플레이어 달리기 속도(m/s)
export const PLAYER_RADIUS = 0.35;
export const MELEE_RANGE = 1.7;
export const INV_SLOTS = 40;
export const MAX_LEVEL = 60;
export const ADENA = 'adena';

/** 타일 종류. 논리 맵은 1m 격자 */
export const enum T { GRASS = 0, DIRT = 1, SAND = 2, WATER = 3, FOREST = 4, CLIFF = 5, PAVE = 6, BUILDING = 7, ROCK = 8 }
export const BLOCKED = new Set<number>([T.WATER, T.FOREST, T.CLIFF, T.BUILDING, T.ROCK]);
