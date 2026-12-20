import { createServer } from 'node:http';
import { Writable } from 'node:stream';
import { parse } from 'node:path';
import { globalLogger, AppError } from './common.js';
import { IcyMetadataInjector } from './utils/icy.js';
import type { StreamCallback } from './types.js';
import type { Server } from 'node:http';
import type { RadioSource } from './source.js';
import type { IcyOptions } from './utils/icy.js';
import type { Metadata } from './utils/metadata.js';

const logger = globalLogger.child({ module: 'server' });

interface ServerOptions {
    name: string;
    port: number;
    pushers: Record<string, StreamPusher>;
    source?: RadioSource;
    icyOptions?: Omit<IcyOptions, 'name'>;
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
    let icyTitle = options.name;
    const activeIcies = new Set<IcyMetadataInjector>();
    options.source?.on('metadata', (metadata: Metadata) => {
        logger.debug({ metadata }, '获取到元数据');
        const title = metadata.title ?? '[Unknown Title]';
        const artist = metadata.artist;
        const circle = metadata.album_artist;
        let mergedArtist: string | undefined = circle ?? artist;
        if (artist && circle) mergedArtist = `${circle} feat.${artist}`;
        icyTitle = (mergedArtist ?? '[Unknown Artist]') + ' - ' + title;
        for (const icy of activeIcies) {
            if (!icy.closed || !icy.destroyed) icy.update(icyTitle);
            else {
                logger.warn('无效ICY实例存在活动列表中');
                activeIcies.delete(icy);
            }
        }
    });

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
            let consumer: Writable = resp;
            let flush = () => pusher.removeConsumer(consumer);
            if (req.headers['icy-metadata'] === '1') {
                logger.debug('新建ICY实例');
                const icy = new IcyMetadataInjector({ name: options.name, ...options.icyOptions });
                activeIcies.add(icy);
                consumer = icy;
                flush = () => {
                    pusher.removeConsumer(consumer);
                    activeIcies.delete(icy);
                    icy.destroy();
                };
                resp.setHeaders(icy.getHeaders());
                icy.pipe(resp);
                icy.update(icyTitle);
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

export class StreamPusher extends Writable {
    public name: string;
    public mime: string;
    private consumers: Set<Writable> = new Set();
    private pausedConsumers: Set<Writable> = new Set();
    private pastFramesCache: Buffer | undefined;

    constructor(options: PusherOptions) {
        super();
        this.name = options.name ?? 'pusher';
        this.mime = options.mime;
    }

    override _write(chunk: Buffer, encoding: string, callback: StreamCallback): void {
        // FFmpeg的输出会以完整的帧为基本单位，所以chunk中是多个完整的帧
        if (encoding !== 'buffer') {
            logger.debug({ name: this.name }, '输入chunk不是buffer');
            callback();
            return;
        }
        for (const consumer of this.consumers) {
            this.pushToConsumer(consumer, chunk);
        }
        this.pastFramesCache = chunk;
        callback();
    }

    public addConsumer(consumer: Writable): void {
        logger.debug({ name: this.name }, '添加consumer');
        this.consumers.add(consumer);
        if (this.pastFramesCache) this.pushToConsumer(consumer, this.pastFramesCache);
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
