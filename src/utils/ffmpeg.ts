import { spawn } from 'node:child_process';
import { Duplex, DuplexOptions } from 'node:stream';
import { globalLogger } from '../common.js';
import type { StreamCallback } from '../types.js';

type FFmpegFilters = Record<string, FFmpegFilterParameter>;
type FFmpegFilterParameter = string | Record<string, string> | null;
interface FFmpegAudioOptions {
    bitrate: string;
    format: string;
    codec: string;
    channel: string;
    simples: string;
    filters: FFmpegFilters;
}
interface FFmpegInputBaseOptions {
    readrate: string;
    logLevel: string;
    showStats: boolean;
}
interface FFmpegOutputBaseOptions {
    disableVideo: boolean;
    disableMetadata: boolean;
}

export interface FFmpegConstructorOptions {
    name?: string;
    input?: string;
    output?: string;
    inputOptions?: Partial<Omit<FFmpegAudioOptions & FFmpegInputBaseOptions, 'filters'>>;
    outputOptions?: Partial<FFmpegAudioOptions & FFmpegOutputBaseOptions>;
}

type FFmpegOptions = FFmpegAudioOptions & FFmpegInputBaseOptions & FFmpegOutputBaseOptions;
type OptionKeys = keyof FFmpegOptions;
// 需要额外处理的选项，在MAP里排除掉
type SpecialOptionKeys = 'filters' | 'disableVideo' | 'disableMetadata' | 'showStats';
const OPTION_KEY_MAP: Record<Exclude<OptionKeys, SpecialOptionKeys>, `-${string}`> = {
    bitrate: '-b:a',
    channel: '-ac',
    codec: '-c:a',
    format: '-f',
    logLevel: '-v',
    readrate: '-readrate',
    simples: '-ar',
};

const logger = globalLogger.child({ module: 'ffmpeg' });

export default class FFmpeg extends Duplex {
    public name: string = 'ffmpeg';
    private ffmpeg;
    constructor(options: FFmpegConstructorOptions, streamOptions?: DuplexOptions) {
        super(streamOptions);
        if (options.name) this.name = options.name;

        const inputArgs = options.inputOptions ? formatFFmpegOptions(options.inputOptions) : [];
        const outputArgs = options.outputOptions ? formatFFmpegOptions(options.outputOptions) : [];
        // prettier-ignore
        const args = [
            ...inputArgs,
            '-i', options.input ?? 'pipe:0',
            ...outputArgs,
            options.output ?? 'pipe:1',
        ]

        this.ffmpeg = spawn('ffmpeg', args, { signal: streamOptions?.signal });
        this.ffmpeg.once('error', (err) => {
            logger.debug({ name: this.name, err }, 'FFmpeg子进程错误');
            this.destroy(err);
        });
        this.ffmpeg.once('close', (code: number | null) => {
            logger.debug({ name: this.name, code }, 'FFmpeg子进程关闭');
        });
        this.ffmpeg.stdout.once('end', () => {
            logger.debug({ name: this.name }, 'FFmpeg子进程stdout结束，同步结束此实例readable');
            this.push(null);
        });

        const formatFFmpegLogs = (logs: string) => {
            if (!logs) return;
            if (/\r$/.test(logs)) {
                process.stderr.write(logs);
                return;
            }
            const logsWithoutNewline = logs.at(-1) === '\n' ? logs.slice(0, -1) : logs;
            logger.info({ name: this.name, source: 'ffmpeg' }, logsWithoutNewline);
        };
        this.ffmpeg.stderr.on('data', (chunk: Buffer) => {
            const string = chunk.toString('utf-8');
            formatFFmpegLogs(string);
        });
    }

    override _read(): void {
        this.ffmpeg.stdout.once('readable', () => {
            const chunk = this.ffmpeg.stdout.read();
            this.push(chunk);
        });
    }

    override _write(chunk: Buffer, _encoding: never, callback: StreamCallback): void {
        if (this.ffmpeg.stdin.write(chunk)) {
            callback();
        } else {
            this.ffmpeg.stdin.once('drain', callback);
        }
    }

    override _final(callback: StreamCallback): void {
        logger.debug({ name: this.name }, '此实例writable结束');
        this.ffmpeg.stdin.end();
        this.ffmpeg.stdin.once('finish', callback);
    }

    override _destroy(err: Error | null, callback: StreamCallback): void {
        logger.debug({ name: this.name, err }, '此实例被销毁');
        if (this.ffmpeg.exitCode !== null) {
            callback(err);
            return;
        }
        const kill = setTimeout(() => {
            if (this.ffmpeg.exitCode !== null) return;
            logger.warn({ name: this.name }, 'FFmpeg子进程退出超时，强制终止');
            this.ffmpeg.kill('SIGKILL');
        }, 10_000);
        this.ffmpeg.once('close', () => {
            clearTimeout(kill);
            callback(err);
        });
        callback(err);
    }
}

function formatFilters(filters: FFmpegFilters): string {
    const formated: string[] = [];
    for (const [k, v] of Object.entries(filters)) {
        let section;
        if (typeof v === 'string') {
            section = `${k}=${v}`;
        } else if (v === null) {
            section = k;
        } else {
            const params = Object.entries(v)
                .map(([k, v]) => `${k}=${v}`)
                .join(':');
            section = `${k}=${params}`;
        }
        formated.push(section);
    }
    return formated.join(',');
}

function formatFFmpegOptions(options: Partial<FFmpegOptions>): string[] {
    const formated: string[] = [];
    // 额外处理选项
    if (options.showStats) formated.push('-stats');
    if (options.disableVideo) formated.push('-vn');
    if (options.disableMetadata) formated.push('-map_metadata', '-1');
    if (options.filters) formated.push('-af', formatFilters(options.filters));
    // 通用
    for (const [k, v] of Object.entries(options) as [string, unknown][]) {
        // @ts-ignore
        const optionKey = OPTION_KEY_MAP[k] as string | undefined;
        if (!optionKey || typeof v !== 'string' || !v) continue;
        formated.push(optionKey, v);
    }
    return formated;
}
