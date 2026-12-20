import { Transform, TransformCallback, TransformOptions } from 'node:stream';
import { globalLogger } from '../common.js';

export interface IcyOptions {
    name: string;
    description?: string; // 关于流的描述
    metaint?: number; // 插入元数据间隔的字节数
    public?: number; // 表示流是否希望被列入目录
    url?: string; // 流的地址
    genre?: string; //流的类型/流派
    bitrate?: number; //流的比特率，单位kbps
}

const METADATA_MAX_LEN = 255 * 16; // 首字节*16 为元数据大小，故最大为 0xFF*16

export class IcyMetadataInjector extends Transform {
    public name: string;
    public description: string | undefined;
    public metaint: number;
    public public: number;
    public url: string | undefined;
    public genre: string | undefined;
    public bitrate: number | undefined;
    public headers: Record<string, string | number | undefined>;
    private streamTitle: string;
    private streamUrl: string | undefined;
    private currentLength: number = 0;

    constructor(options: IcyOptions, streamOptions?: TransformOptions) {
        super(streamOptions);
        this.name = options.name;
        this.description = options.description;
        this.metaint = options.metaint ?? 16000;
        this.public = options.public ?? 0;
        this.url = options.url;
        this.genre = options.genre;
        this.bitrate = options.bitrate;
        this.streamTitle = this.name;
        this.streamUrl = this.url;

        this.headers = {
            'Icy-Name': this.name,
            'Icy-Description': this.description,
            'Icy-Metaint': this.metaint,
            'Icy-Public': this.public,
            'Icy-URL': this.url,
            'Icy-Genre': this.genre,
            'Icy-BR': this.bitrate || undefined,
        };
    }

    public update(title: string, url?: string): void {
        globalLogger.debug({ module: 'icy', title, url }, '元数据更新');
        this.streamTitle = title;
        if (!this.url) this.streamUrl = url;
    }

    public getHeaders(): Map<string, string | number> {
        const headers = new Map();
        for (const [k, v] of Object.entries(this.headers)) {
            if (v !== undefined) headers.set(k, v);
        }
        return headers;
    }

    private getMetadata(): Buffer {
        const title = `StreamTitle='${this.streamTitle}';`;
        const url = this.streamUrl ? `StreamUrl='${this.streamUrl}';` : '';
        let metadata = title + url;
        if (metadata.length > METADATA_MAX_LEN - 1) {
            globalLogger.warn({ module: 'icy', metadata }, '元数据过长，尝试进行裁剪');
            if (title.length <= METADATA_MAX_LEN - 1) metadata = title;
            else metadata = `StreamTitle='${this.streamTitle.slice(0, METADATA_MAX_LEN - 19)}...';`;
        }
        const metaBuf = Buffer.from(metadata, 'utf-8');
        const chunkCount = Math.ceil(metaBuf.length / 16);
        const countByte = Buffer.from([chunkCount]);
        // globalLogger.debug({ module: 'icy', metadata }, '推送元数据');
        return Buffer.concat([countByte, metaBuf], chunkCount * 16);
    }

    override _transform(chunk: unknown, _encoding: never, callback: TransformCallback): void {
        if (!(chunk instanceof Buffer)) return;
        this.currentLength += chunk.length;
        if (this.metaint > this.currentLength) {
            this.push(chunk);
            callback();
            return;
        }

        const offset = chunk.length - this.currentLength + this.metaint;
        const metadata = this.getMetadata();
        const merged = Buffer.concat([chunk.subarray(0, offset), metadata, chunk.subarray(offset)]);
        this.push(merged);
        callback();
    }
}
