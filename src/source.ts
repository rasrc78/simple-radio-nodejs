import { readFile } from 'node:fs/promises';
import { Readable, ReadableOptions } from 'node:stream';
import { globalLogger, AppError } from './common.js';
import FFmpeg from './utils/ffmpeg.js';
import type { StreamCallback } from './types.js';
import { extractMetadata } from './utils/metadata.js';

interface RadioSourceOptions extends ReadableOptions {
    cacheSize?: number;
    nextMusic(): string | null;
}

const logger = globalLogger.child({ module: 'source' });

export class RadioSource extends Readable {
    public cacheSize: number = 2;
    private cache: Buffer[] = [];
    private nextMusic;
    private isPushing = false;
    private isCaching = false;
    private activeStream: Readable | null = null;
    private signal?: AbortSignal;

    constructor(options: RadioSourceOptions) {
        super(options);
        if (this.cacheSize < 2) {
            throw new AppError('cacheLimit不能小于2');
        }
        this.nextMusic = options.nextMusic;
        this.cacheSize = options.cacheSize ?? 2;
        this.signal = options.signal;
    }

    override _construct(callback: StreamCallback): void {
        this.cacheMusic()
            .then((music) => {
                if (music) this.cache[0] = music;
                callback();
            })
            .catch(callback);
    }

    override _read(): void {
        if (this.isPushing) return;
        this.pushData();
    }

    private cacheMusic(): Promise<Buffer | null> {
        const next = this.nextMusic();
        if (!next) return Promise.resolve(null);
        logger.debug({ path: next }, '缓存歌曲');
        const music = readFile(next);
        return music;
    }

    private convertMusic(music: Buffer): Readable {
        const ffmpeg = new FFmpeg(
            {
                name: 'pcm-converter',
                inputOptions: { logLevel: 'warning' },
                outputOptions: {
                    disableVideo: true,
                    disableMetadata: true,
                    format: 's16le',
                    channel: '2',
                    filters: { aresample: '48000' },
                },
            },
            { signal: this.signal },
        );

        ffmpeg.once('error', (err) => {
            logger.debug({ err }, 'FFmpeg子进程错误');
            this.destroy(err);
        });
        ffmpeg.end(music);
        return ffmpeg;
    }

    private pushData(): void {
        if (this.isPushing) {
            logger.debug('pushData()被重复调用');
            return;
        }
        if (this.readableEnded || this.destroyed) {
            logger.debug('pushData()在流结束时被调用');
            return;
        }

        if (!this.activeStream) {
            const music = this.cache.shift();
            if (!music && !this.isCaching) {
                logger.debug('播放队列结束');
                this.push(null);
                return;
            }
            if (!this.isCaching) {
                this.isCaching = true;
                const tasks = [];
                for (let i = 0; i < this.cacheSize - this.cache.length - 1; i++) {
                    const task = this.cacheMusic().then((music) => {
                        if (!music) return;
                        this.cache[this.cache.length + i] = music;
                    });
                    tasks.push(task);
                }
                const after = Promise.all(tasks);
                after.catch((err) => this.destroy(err)).finally(() => (this.isCaching = false));
            }

            if (!music) {
                logger.warn('缓存消费速度大于获取速度');
                return;
            }
            // 获取元数据
            const metadata = extractMetadata(music, ['title', 'album', 'artist', 'album_artist']);
            metadata
                .then((result) => this.emit('metadata', result))
                .catch((err) => logger.error({ err }, '获取元数据时出错'));
            // 转码
            const converted = this.convertMusic(music);
            this.activeStream = converted;
            const nextMusic = () => {
                logger.debug('FFmpeg子进程stdout关闭');
                this.activeStream = null;
                this.isPushing = false;
                this.pushData();
            };
            converted.once('end', nextMusic);
            converted.once('error', nextMusic);
        }
        if (this.activeStream) {
            this.isPushing = true;
            const converted = this.activeStream;
            converted.once('readable', () => {
                const chunk = converted.read();
                if (!chunk) return;
                this.push(chunk);
                this.isPushing = false;
            });
        }
    }
}
