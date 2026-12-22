import { spawn } from 'node:child_process';
import { globalLogger, AppError } from '../common.js';

const logger = globalLogger.child({ module: 'metadata' });

// 此外常见的还有 album, album_artist, track
export type Metadata<K extends string> = Record<K, string> & Record<Exclude<string, K>, string>;
export async function getMetadata(
    music: Buffer,
    path?: string,
): Promise<Metadata<'title' | 'artist' | 'duration'>> {
    const streamData = await extract(music);
    const metadata = complete({ metadata: streamData.tags, path });
    return { ...metadata, duration: streamData.duration };
}

export interface StreamData {
    tags: Metadata<string>;
    duration: string; // 以秒为单位
}
interface ErrorData {
    code: number;
    string: string;
}
interface FFprobeOutput {
    streams?: StreamData[];
    error?: ErrorData;
}
export function extract(music: Buffer): Promise<StreamData> {
    // prettier-ignore
    const args = [
        '-v', 'quiet',
        '-show_error',
        '-select_streams', 'a:0',
        '-show_entries', 'stream:stream_tags',
        '-of', 'json',
        '-i', 'pipe:0',
    ];
    const ffprobe = spawn('ffprobe', args);

    const chunks: string[] = [];
    ffprobe.stdout.on('data', (chunk: unknown) => {
        chunks.push(String(chunk));
    });
    ffprobe.stdout.once('end', () => {
        // 因为ffprobe读取完所需部分就会自动退出
        // 缓冲区里的字节流继续推入会导致EPIPE错误
        ffprobe.stdin.destroy();
    });
    ffprobe.stdin.on('error', (err: NodeJS.ErrnoException) => {
        const ctx = { module: 'metadata', err };
        if (err.code === 'EPIPE') logger.warn(ctx);
        else logger.error(ctx);
    });
    ffprobe.stdin.end(music);

    return new Promise((resolve, rejects) => {
        ffprobe.once('close', () => {
            const output = chunks.join('');
            if (!output) {
                rejects(new AppError('输出为空'));
                return;
            }
            let result;
            try {
                result = JSON.parse(output) as FFprobeOutput;
            } catch (err) {
                rejects(new AppError('无法解析为JSON', { output }));
                return;
            }
            if (result.streams && result.streams[0]) {
                resolve(keysToLowerCase(result.streams[0]));
            } else if (result.error) {
                rejects(new AppError(`${result.error.code}: ${result.error.string}`));
            } else {
                rejects(new AppError('未知输出', { output: result }));
            }
        });
    });
}

export interface CompletionSources {
    metadata?: Metadata<string>;
    path?: string;
}
interface PathMatch {
    regex: RegExp;
    map: [string, number][];
}
export interface CompletionOptions {
    fallback?: Record<string, string>;
    pathMatch?: PathMatch;
}
export function complete(
    sources: CompletionSources,
    options: CompletionOptions = {},
): Metadata<'title' | 'artist'> {
    const pathMatch = options.pathMatch;
    const fallback: Record<string, string> = {
        artist: '[Unknown Artist]',
        title: '[Unknown Title]',
        ...options.fallback,
    };
    const { metadata, path } = sources;

    let metadataFromPath: string[][] = [];
    if (path && pathMatch) {
        const match = path.match(pathMatch.regex);
        for (const [k, index] of pathMatch.map) {
            if (match && match[index]) metadataFromPath.push([k, match[index]]);
        }
        logger.debug({ match, map: pathMatch.map }, '从路径中提取到元数据');
    }
    return { ...fallback, ...Object.fromEntries(metadataFromPath), ...metadata };
}

function keysToLowerCase<T extends object>(obj: T): T {
    if (!obj || Array.isArray(obj)) return obj;
    const lowerCaseEntries = Object.entries(obj).map(([k, v]) => {
        const lowerKey = k.toLowerCase();
        const lowerValue = typeof v === 'object' ? keysToLowerCase(v) : v;
        return [lowerKey, lowerValue];
    });
    return Object.fromEntries(lowerCaseEntries);
}
