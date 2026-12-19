import { createServer } from 'node:http';
import { Writable } from 'node:stream';
import { parse } from 'node:path';
import { globalLogger, AppError } from './common.js';
import type { StreamCallback } from './types.js';
import type { Server, ServerResponse } from 'node:http';

const loaclLogger = globalLogger.child({ module: 'server' });

interface ServerOptions {
    port: number;
    pushers: Record<string, StreamPusher>;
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
        loaclLogger.debug(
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
            pusher.addConsumer(resp);
        }
    });
    server.listen(options.port);
    loaclLogger.info(`服务已启动，监听端口${options.port}`);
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
            loaclLogger.debug({ name: this.name }, '输入chunk不是buffer');
            callback();
            return;
        }
        for (const consumer of this.consumers) {
            this.pushToConsumer(consumer, chunk);
        }
        this.pastFramesCache = chunk;
        callback();
    }

    public addConsumer(consumer: ServerResponse): void {
        loaclLogger.debug({ name: this.name }, '添加consumer');

        this.consumers.add(consumer);
        const removeSelf = () => this.removeConsumer(consumer);
        consumer.once('finish', removeSelf);
        consumer.once('error', removeSelf);
        consumer.once('close', removeSelf);

        consumer.setHeader('Content-Type', this.mime);
        if (this.pastFramesCache) this.pushToConsumer(consumer, this.pastFramesCache);
    }

    public removeConsumer(consumer: Writable): void {
        loaclLogger.debug({ name: this.name }, '移除consumer');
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
