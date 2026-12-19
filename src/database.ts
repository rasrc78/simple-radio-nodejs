import Database from 'better-sqlite3';
import type { MusicData } from './types.js';

export class MusicDatabase {
    private db: Database.Database;
    private stmtCache: Map<string, Database.Statement> = new Map();

    constructor(path: string) {
        this.db = new Database(path);
        this.db.pragma('journal_mode = WAL');
    }

    public get(id: number): MusicData | undefined {
        const select = this.prepareWithCache('SELECT * FROM music WHERE id = ?');
        return select.get(id) as MusicData | undefined;
    }
    public random(amount: number): MusicData[] {
        // 算法原理见 https://chengzhaoxi.xyz/5b1f95eb.html
        const datas = this.prepareWithCache(
            'SELECT id, path, like, dislike FROM music',
        ).iterate() as IterableIterator<MusicData>;

        const pool: (MusicData & { r: number })[] = [];
        for (const data of datas) {
            const weight = Math.max(1 + (data.like * 100 - data.dislike * 50), 0.01);

            const r = (1 - Math.random()) ** (1 / weight);
            if (pool.length <= amount) {
                pool.push({ ...data, r });
                continue;
            }
            for (let i = 0; i < pool.length; i++) {
                const previous = pool[i]!.r;
                if (r > previous) {
                    pool[i] = { ...data, r };
                    break;
                }
            }
        }
        return pool;
    }

    public setPopularity(type: 'like' | 'dislike', id: number, value: number): void {
        const set = this.prepareWithCache(`UPDATE music SET ${type} = ? WHERE id = ?`);
        set.run(value, id);
    }
    public addPopularity(type: 'like' | 'dislike', id: number, value: number): void {
        const update = this.prepareWithCache(`UPDATE music SET ${type} = ${type} + ? WHERE id = ?`);
        update.run(value, id);
    }
    public reducePopularity(type: 'like' | 'dislike', id: number, value: number): void {
        const update = this.prepareWithCache(`UPDATE music SET ${type} = ${type} + ? WHERE id = ?`);
        update.run(-value, id);
    }

    private prepareWithCache(stmtString: string): Database.Statement {
        const stmtCache = this.stmtCache.get(stmtString);
        if (stmtCache) return stmtCache;
        const stmt = this.db.prepare(stmtString);
        this.stmtCache.set(stmtString, stmt);
        return stmt;
    }
}

export default MusicDatabase;
