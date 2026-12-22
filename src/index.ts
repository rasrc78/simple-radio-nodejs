import { resolve } from 'path';
import { startServer, StreamPusher } from './server.js';
import { RadioSource } from './source.js';
import { MusicDatabase } from './database.js';
import { getMetadata } from './utils/metadata.js';
import { IcyMetadataInjector, IcyMetadataUpdater } from './utils/icy.js';
import config from './config.js';
import FFmpeg from './utils/ffmpeg.js';

import type { MusicData } from './types.js';
import type { FFmpegConstructorOptions } from './utils/ffmpeg.js';

const db = new MusicDatabase(config.musicDatabase);

const playlist: MusicData[] = db.random(10);
function getNextMusicData() {
    if (playlist.length === 0) playlist.push(...db.random(10));
    const next = playlist.shift();
    return next ?? null;
}

const pcmFormat: FFmpegConstructorOptions['outputOptions'] = {
    format: 's16le',
    channel: '2',
    simples: '48000',
};
const inputOptions: FFmpegConstructorOptions['inputOptions'] = {
    ...pcmFormat,
    readrate: '1',
    logLevel: 'warning',
};
const aacOptions = { bitrate: '128k', codec: 'aac', format: 'adts', disableMetadata: true };
const mpegOptions = { bitrate: '160k', codec: 'mp3', format: 'mp3', disableMetadata: true };
const transformIntoAAC = new FFmpeg({
    name: 'aac-converter',
    inputOptions: { ...inputOptions, showStats: true },
    outputOptions: aacOptions,
});
const transformIntoMP3 = new FFmpeg({
    name: 'aac-converter',
    inputOptions: inputOptions,
    outputOptions: mpegOptions,
});
const source = new RadioSource({
    cacheSize: config.musicCacheSize,
    nextMusic: () => {
        const next = getNextMusicData();
        return next ? resolve(config.musicBaseDir, next.path) : null;
    },
    getMetadata,
});
const pushers = {
    aac: source
        .pipe(transformIntoAAC)
        .pipe(new StreamPusher({ name: 'aac-pusher', mime: 'audio/aac' })),
    mp3: source
        .pipe(transformIntoMP3)
        .pipe(new StreamPusher({ name: 'mp3-pusher', mime: 'audio/mpeg' })),
};

const icyUpdater = new IcyMetadataUpdater(source);
function createIcy() {
    const icy = new IcyMetadataInjector({ name: config.radioName, ...config.icy });
    icyUpdater.add(icy);
    return icy;
}

startServer({ port: config.serverPort, pushers, createIcy });
