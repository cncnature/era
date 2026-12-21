import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { scryptSync, randomBytes, timingSafeEqual } from 'node:crypto';

export class Db {
  private d: DatabaseSync;
  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.d = new DatabaseSync(path);
    this.d.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS accounts(name TEXT PRIMARY KEY COLLATE NOCASE, salt BLOB NOT NULL, hash BLOB NOT NULL, data TEXT NOT NULL, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS world(k TEXT PRIMARY KEY, v TEXT NOT NULL);`);
  }
  createAccount(name: string, pass: string, data: unknown): boolean {
    const salt = randomBytes(16), hash = scryptSync(pass, salt, 32);
    try { this.d.prepare('INSERT INTO accounts VALUES (?,?,?,?,?)').run(name, salt, hash, JSON.stringify(data), Date.now()); return true; }
    catch { return false; }
  }
  /** 비밀번호가 맞으면 저장 데이터, 아니면 null. 계정이 없으면 undefined. */
  login(name: string, pass: string): any | null | undefined {
    const r = this.d.prepare('SELECT salt,hash,data FROM accounts WHERE name=?').get(name) as any;
    if (!r) return undefined;
    const h = scryptSync(pass, r.salt, 32);
    return timingSafeEqual(h, r.hash) ? JSON.parse(r.data) : null;
  }
  saveChar(name: string, data: unknown) { this.d.prepare('UPDATE accounts SET data=? WHERE name=?').run(JSON.stringify(data), name); }
  /** 접속하지 않은 캐릭터 데이터를 고친다(혈맹 추방 등) */
  updateChar(name: string, fn: (d: any) => void) { const r = this.d.prepare('SELECT data FROM accounts WHERE name=?').get(name) as any; if (!r) return; const d = JSON.parse(r.data); fn(d); this.saveChar(name, d); }
  getWorld<T>(k: string): T | undefined { const r = this.d.prepare('SELECT v FROM world WHERE k=?').get(k) as any; return r ? JSON.parse(r.v) : undefined; }
  setWorld(k: string, v: unknown) { this.d.prepare('INSERT INTO world(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').run(k, JSON.stringify(v)); }
  close() { this.d.close(); }
}
