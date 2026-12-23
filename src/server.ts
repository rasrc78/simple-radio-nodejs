import { createServer } from 'node:http';
import { Writable } from 'node:stream';
import { parse } from 'node:path';
import { globalLogger, AppError } from './common.js';
import { IcyMetadataInjector } from './utils/icy.js';
import type { StreamCallback } from './types.js';
import type { Server } from 'node:http';

const logger = globalLogger.child({ module: 'server' });

interface ServerOptions {
    port: number;
    pushers: Record<string, StreamPusher>;
    createIcy(name: string): IcyMetadataInjector; // 这里的name和pushers中的键相同
    
}
interface PusherOptions {
    name?: string;
    mime: string;
}

export function startServer(options: ServerOptions): Server {
    const subNames = Object.keys(options.pushers);
    for (const name of subNames) {
        if (/\//.test(name)) {
            throw new AppError('sources包含非法名称', { name });
        }
    }

    const server = createServer((req, resp) => {
        logger.debug(
            { method: req.method, path: req.url, ip: req.socket.remoteAddress },
            '传入连接',
        );
        if (req.method !== 'GET' || !req.url) {
            resp.statusCode = 400;
            resp.end();
            return;
        } else {
            const parsedUri = parse(req.url);
            const pusher = options.pushers[parsedUri.base];
            if (!pusher || parsedUri.dir !== '/stream') {
                resp.statusCode = 404;
                resp.end();
                return;
            }
            // 默认的consumer是ServerResponse实例
            let consumer: Writable = resp;
            let flush = (err: unknown) => {
                if (err instanceof Error) logger.error({ err });
                pusher.removeConsumer(consumer);
            };
            // 当连接启用ICY时，consumer为ICY实例
            if (req.headers['icy-metadata'] === '1') {
                logger.debug('新建ICY实例');
                const icy = options.createIcy(parsedUri.base);
                consumer = icy;
                flush = (err: unknown) => {
                    if (err instanceof Error) logger.error({ err });
                    pusher.removeConsumer(consumer);
                    icy.destroy();
                };
                resp.setHeaders(icy.getHeaders());
                icy.pipe(resp);
                icy.once('error', (err: Error) => logger.error({ err }));
                icy.once('close', () => logger.debug('ICY实例被关闭'));
            }
            resp.once('finish', flush);
            resp.once('error', flush);
            resp.once('close', flush);
            resp.setHeader('Content-Type', pusher.mime);
            pusher.addConsumer(consumer);
        }
    });
    server.listen(options.port);
    logger.info(`服务已启动，监听端口${options.port}`);
    return server;
}

interface FramesCacheItem {
    time: number;
    data: Buffer;
}
export class StreamPusher extends Writable {
    public name: string;
    public mime: string;
    private consumers: Set<Writable> = new Set();
    private pausedConsumers: Set<Writable> = new Set();
    private framesCache: FramesCacheItem[] = [];
    private framesCacheTimeLength: number = 2000;

    constructor(options: PusherOptions) {
        super();
        this.name = options.name ?? 'pusher';
        this.mime = options.mime;
    }

    override _write(chunk: Buffer, encoding: string, callback: StreamCallback): void {
        // FFmpeg的输出会以完整的帧为基本单位，所以chunk中是多个完整的帧
        if (encoding !== 'buffer') {
            logger.debug({ name: this.name }, '传入的chunk不是buffer');
            callback();
            return;
        }
        const now = Date.now();
        this.framesCache.push({ time: now, data: chunk });
        while (this.framesCache[0] && now - this.framesCache[0].time > this.framesCacheTimeLength)
            this.framesCache.shift();
        for (const consumer of this.consumers) {
            this.pushToConsumer(consumer, chunk);
        }
        callback();
    }

    public addConsumer(consumer: Writable): void {
        logger.debug({ name: this.name }, '添加consumer');
        for (const item of this.framesCache) {
            this.pushToConsumer(consumer, item.data);
        }
        this.consumers.add(consumer);
    }

    public removeConsumer(consumer: Writable): void {
        logger.debug({ name: this.name }, '移除consumer');
        this.consumers.delete(consumer);
        this.pausedConsumers.delete(consumer);
    }

    private pushToConsumer(consumer: Writable, chunk: Buffer) {
        if (!consumer.writable) this.consumers.delete(consumer);
        const ok = consumer.write(chunk);
        if (!ok) {
            this.consumers.delete(consumer);
            this.pausedConsumers.add(consumer);
            consumer.once('drain', () => {
                this.pausedConsumers.delete(consumer);
                this.consumers.add(consumer);
            });
        }
    }
}
