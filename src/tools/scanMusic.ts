import { opendir } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { writeFileSync } from 'node:fs';
import Database from 'better-sqlite3';

const RS = '\x1b[2K\r';
if (!process.argv[2] || !process.argv[3]) {
    const helpMsg =
        '至少需要两个参数：<database path> <music dir> [allow suffix]\nExample: /path/to/music.db /path/to/music/library opus,mp3,aac';
    writeFileSync(1, helpMsg);
    process.exit(1);
}
scan(process.argv[2], process.argv[3], process.argv[4]);

async function scan(dbPath: string, musicDir: string, suffix?: string): Promise<void> {
    const db = new Database(dbPath);
    db.exec(`CREATE TABLE IF NOT EXISTS music (
        id      INTEGER  PRIMARY KEY,
        path    TEXT  UNIQUE  NOT NULL,
        like    INTEGER  DEFAULT 0  CHECK (like >= 0),
        dislike INTEGER  DEFAULT 0  CHECK (dislike >= 0)
    )`);

    const insert = db.prepare('INSERT INTO music (path) VALUES (?)');
    const insertMany = db.transaction((paths: string[]) => {
        for (const path of paths) insert.run(relative(musicDir, path));
    });

    console.log('开始扫描音乐文件夹');

    const allowSuffix = suffix ? suffix.split(',') : ['opus'];
    const dir = await opendir(musicDir, { recursive: true });
    let musicPath: string[] = [];
    let count = 0;

    for await (const dirent of dir) {
        if (!dirent.isFile()) continue;
        const suffix = dirent.name.split('.').at(-1);
        if (!suffix || !allowSuffix.includes(suffix)) continue;

        const fileFullPath = resolve(dirent.parentPath, dirent.name);
        musicPath.push(fileFullPath);
        if (musicPath.length >= 1000) {
            process.stdout.write(`${RS}已获取项目: ${(count = count + 1000)}`);
            insertMany(musicPath);
            musicPath = [];
        }
    }
    console.log(RS + '扫描完成');
    insertMany(musicPath);
    const total = db.prepare('SELECT COUNT(*) AS total FROM music').get() as { total: number };
    console.log(`共入库${total['total']}项`);
}
