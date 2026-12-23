import { Transform, TransformCallback, TransformOptions } from 'node:stream';
import { globalLogger } from '../common.js';
import type { RadioSource } from '../source.js';
import type { Metadata } from './metadata.js';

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
    private previousMetadata: string | undefined;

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
            'Icy-BR': this.bitrate || undefined, // TODO
        };
    }

    public update(title: string, url?: string): void {
        // globalLogger.debug({ module: 'icy', title, url }, '元数据更新');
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
            else metadata = `StreamTitle='${this.streamTitle.slice(0, METADATA_MAX_LEN - 18)}...';`;
        }
        if (metadata === this.previousMetadata) return Buffer.from([0x00]);
        this.previousMetadata = metadata;
        const metaBuf = Buffer.from(metadata, 'utf-8');
        const chunkCount = Math.ceil(metaBuf.length / 16);
        const countByte = Buffer.from([chunkCount]);
        // globalLogger.debug({ module: 'icy', metadata }, '推送元数据');
        return Buffer.concat([countByte, metaBuf], chunkCount * 16 + 1);
    }

    private _push(chunk: Buffer) {
        const offset = chunk.length - this.currentLength + this.metaint;
        const before = chunk.subarray(0, offset);
        const after = chunk.subarray(offset);
        const metadata = this.getMetadata();
        this.currentLength = after.length;
        this.push(before);
        this.push(metadata);
        if (after.length > this.metaint) {
            this._push(after);
            return;
        }
        this.push(after);
    }

    override _transform(chunk: unknown, _encoding: never, callback: TransformCallback): void {
        if (!(chunk instanceof Buffer)) return;
        this.currentLength += chunk.length;
        if (this.metaint >= this.currentLength) {
            this.push(chunk);
            callback();
            return;
        }
        this._push(chunk);
        callback();
    }
}

export class IcyMetadataUpdater {
    public streamTitle: string | undefined;
    public streamUrl: string | undefined;
    private targets = new Set<IcyMetadataInjector>();

    constructor(source: RadioSource) {
        source.on('metadata', (metadata: Metadata) => {
            const newTitle = this.formater(metadata);
            if (!newTitle) this.streamTitle = 'where is title?  Σ(っ °Д °;)っ';
            else this.streamTitle = newTitle;
            for (const icy of this.targets) {
                if (!icy.closed || !icy.destroyed) icy.update(this.streamTitle);
                else this.remove(icy);
            }
        });
    }

    public add(icy: IcyMetadataInjector) {
        if (this.streamTitle) icy.update(this.streamTitle, this.streamUrl);
        this.targets.add(icy);
        globalLogger.debug({ module: 'icy', size: this.targets.size }, '添加ICY实例到更新列表');
    }
    public remove(icy: IcyMetadataInjector) {
        this.targets.delete(icy);
        globalLogger.debug({ module: 'icy', rest: this.targets.size }, '从更新列表移除ICY实例');
    }

    private formater(metadata: Metadata): string | null {
        const title = metadata['title'];
        if (!title) return null;
        const artist = metadata['artist'];
        const circle = metadata['album_artist'];
        if (!artist && !circle) return title;
        if (circle && artist && circle !== artist) return `${circle}(${artist}) - ${title}`;
        return `${circle || artist} - ${title}`;
    }
}
