// Types for scripts/let-in.mjs, which is plain JavaScript so it can run in the
// container (it has no TypeScript). Used by src/server/__tests__/let-in.test.ts.
/** The few parts of a better-sqlite3 database the script uses. */
export interface Statement {
  run(...params: unknown[]): unknown;
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
}
export interface Db {
  prepare(sql: string): Statement;
  exec(sql: string): unknown;
  transaction<T>(work: () => T): () => T;
  close(): unknown;
}
type Env = Record<string, string | undefined>;

export const CODE_LETTERS: string;
export const CODE_MINUTES: number;
export function makeCode(): string;
export function hashCode(code: string): string;
export function showCode(code: string): string;
export function databaseFile(url: string, cwd?: string): string;

export class Usage extends Error {}

export interface FoundAccount {
  id: string;
  name: string;
  made: string;
  lastUsed: string;
  groups: string[];
  passkeys: number;
  recoveryKey: boolean;
  signedInDevices: number;
  letInBefore: number;
  letInByFriends: number;
  friendsStopped: number;
}
export function find(db: Db, words: string): FoundAccount[];

export interface Made {
  code: string;
  expiresAt: number;
  letInId: string;
  personId: string;
  name: string;
}
export function make(db: Db, personId: string, reason: string, now?: number): Made;

export interface Message {
  title: string;
  body: string;
  url: string;
  tag: string;
}
export function messageFor(letInId: string): Message;

export interface WebPush {
  setVapidDetails(subject: string, publicKey: string, privateKey: string): void;
  sendNotification(
    subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
    payload: string,
    options?: object,
  ): Promise<unknown>;
}
export function tell(db: Db, personId: string, letInId: string, env?: Env, webpush?: WebPush | null): Promise<number | null>;

export function main(args: string[], env?: Env, out?: (line: string) => void): Promise<void>;
