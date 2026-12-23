import { resolve } from 'path';
import { startServer, StreamPusher } from './server.js';
import { RadioSource } from './source.js';
import { MusicDatabase } from './database.js';
import { createMetadataGetter, CompletionOptions } from './utils/metadata.js';
import { IcyMetadataInjector, IcyMetadataUpdater } from './utils/icy.js';
import config from './config.js';
import FFmpeg from './utils/ffmpeg.js';

import type { MusicData } from './types.js';
import type { FFmpegConstructorOptions } from './utils/ffmpeg.js';

const db = new MusicDatabase(config.musicDatabase);

// helpers
const playlist: MusicData[] = db.random(10);
function getNextMusicData() {
    if (playlist.length === 0) playlist.push(...db.random(10));
    const next = playlist.shift();
    return next ?? null;
}
const { artistFallback, titleFallback, pathRegex, pathMap } = config.metadata;
const completionOptions: CompletionOptions = {
    fallback: { artist: artistFallback, title: titleFallback },
    pathMatch: pathRegex && pathMap ? { regex: pathRegex, map: pathMap } : undefined,
};
// source
const source = new RadioSource({
    cacheSize: config.musicCacheSize,
    nextMusic: () => {
        const next = getNextMusicData();
        return next ? resolve(config.musicBaseDir, next.path) : null;
    },
    getMetadata: createMetadataGetter(completionOptions),
});
// transforms
const inputOptions: FFmpegConstructorOptions['inputOptions'] = {
    readrate: '1',
    logLevel: 'error',
    format: 's16le',
    channel: '2',
    simples: '48000',
};
const defaultOutputOptions: FFmpegConstructorOptions['outputOptions'] = {
    disableVideo: true,
    disableMetadata: true,
};
// pushers
const pushers: [string, StreamPusher][] = [];
for (const [name, ops] of Object.entries(config.streams)) {
    const { mime, ...userOps } = ops;
    const outputOptions = { ...defaultOutputOptions, ...userOps };
    const transform = new FFmpeg({ name: `${name}-converter`, inputOptions, outputOptions });
    const pusher = source.pipe(transform).pipe(new StreamPusher({ name: `${name}-pusher`, mime }));
    pushers.push([name, pusher]);
}
// icy helper
const icyUpdater = new IcyMetadataUpdater(source);
function createIcy(name: string) {
    let bitrate: number | undefined;
    const ops = config.streams[name];
    if (ops && ops.bitrate) {
        const unit = ops.bitrate.at(-1);
        const base = Number(ops.bitrate.slice(0, -1));
        if (unit === 'm') bitrate = base * 1000;
        else bitrate = base;
    }
    if (Number.isNaN(bitrate)) bitrate = undefined;

    const icy = new IcyMetadataInjector({ name: config.radioName, bitrate, ...config.icy });
    icyUpdater.add(icy);
    icy.once('close', () => icyUpdater.remove(icy));
    return icy;
}


startServer({ port: config.serverPort, pushers: Object.fromEntries(pushers), createIcy });
