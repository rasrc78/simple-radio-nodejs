import { spawn } from 'node:child_process';
import { AppError } from '../common.js';

export interface Metadata {
    title?: string;
    album?: string;
    track?: string;
    artist?: string;
    album_artist?: string;
    [x: string]: string | undefined;
}
interface StreamData {
    tags: Metadata;
}
interface FFprobeOutput {
    error?: {
        code: number;
        string: string;
    };
    streams?: StreamData[];
}

export function extractMetadata(buffer: Buffer, tags?: string[]): Promise<Metadata> {
    const entriesList = tags && tags.length > 0 ? `stream_tags=${tags.join(',')}` : 'stream_tags';
    // prettier-ignore
    const args = [
        '-v', 'quiet',
        '-show_error',
        '-select_streams', 'a:0',
        '-show_entries', entriesList,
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
    ffprobe.stdin.end(buffer);

    return new Promise((resolve, rejects) => {
        ffprobe.once('close', (code) => {
            if (chunks.length === 0) {
                rejects(new AppError('FFprobe输出为空'));
                return;
            }

            let result: FFprobeOutput;
            try {
                result = JSON.parse(chunks.join(''));
            } catch {
                rejects(new AppError('输出无法解析为JSON'));
                return;
            }

            if (code && code !== 0) {
                const err = new AppError('FFprobe退出码非零', {
                    code,
                    string: result.error?.string,
                });
                rejects(err);
                return;
            }

            const streamData = result.streams?.[0];
            if (streamData && streamData.tags) {
                resolve(keyNameToLowerCase(streamData.tags) as Metadata);
                return;
            }
        });
    });
}

function keyNameToLowerCase(obj: object): unknown {
    if (!obj || Array.isArray(obj)) return obj;
    const lowerCaseEntries = Object.entries(obj).map(([k, v]) => {
        const lowerKey = k.toLowerCase();
        const lowerValue = typeof v === 'object' ? keyNameToLowerCase(v) : v;
        return [lowerKey, lowerValue];
    });
    return Object.fromEntries(lowerCaseEntries);
}
