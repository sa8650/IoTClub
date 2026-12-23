type Param = string | number | null | undefined | boolean;

const clean = (params: Param[]) => params.map((p) => (p === undefined ? null : typeof p === "boolean" ? Number(p) : p));

/** Thin wrapper that keeps every query a prepared statement. */
export class Db {
  constructor(readonly d1: D1Database) {}
  stmt(sql: string, ...params: Param[]): D1PreparedStatement {
    const prepared = this.d1.prepare(sql);
    return params.length ? prepared.bind(...clean(params)) : prepared;
  }
  one<T>(sql: string, ...params: Param[]): Promise<T | null> {
    return this.stmt(sql, ...params).first<T>();
  }
  async all<T>(sql: string, ...params: Param[]): Promise<T[]> {
    return (await this.stmt(sql, ...params).all<T>()).results;
  }
  /** Returns the number of changed rows. */
  async run(sql: string, ...params: Param[]): Promise<number> {
    return (await this.stmt(sql, ...params).run()).meta.changes;
  }
  /** D1 batches are transactions: any failure rolls everything back. */
  async batch(statements: D1PreparedStatement[]): Promise<D1Result[]> {
    return statements.length ? this.d1.batch(statements) : [];
  }
  /** Runs several reads in one round trip. */
  async many<T extends unknown[]>(...statements: D1PreparedStatement[]): Promise<{ [K in keyof T]: T[K][] }> {
    return (await this.d1.batch(statements)).map((r) => r.results) as { [K in keyof T]: T[K][] };
  }
}

export const placeholders = (n: number): string => Array(n).fill("?").join(",");

export interface Page {
  page: number;
  pageSize: number;
  offset: number;
}
export function readPage(query: Record<string, string>, defaultSize = 20, maxSize = 50): Page {
  const page = Math.min(Math.max(Math.trunc(Number(query.page)) || 1, 1), 500);
  const pageSize = Math.min(Math.max(Math.trunc(Number(query.pageSize)) || defaultSize, 1), maxSize);
  return { page, pageSize, offset: (page - 1) * pageSize };
}
export const paged = <T>(items: T[], total: number, p: Page) => ({ items, total, page: p.page, pageSize: p.pageSize, pages: Math.max(1, Math.ceil(total / p.pageSize)) });

/** Escapes LIKE wildcards; pair with ESCAPE '\\'. */
export const likeTerm = (value: string): string => `%${value.trim().slice(0, 80).replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
