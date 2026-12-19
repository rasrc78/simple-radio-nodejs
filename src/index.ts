import { resolve } from 'path';
import { startServer, StreamPusher } from './server.js';
import { RadioSource } from './source.js';
import { MusicDatabase } from './database.js';
import config from './config.js';
import FFmpeg from './utils/ffmpeg.js';

import type { MusicData } from './types.js';
import type { FFmpegConstructorOptions } from './utils/ffmpeg.js';

const db = new MusicDatabase(config.musicDatabase);

const playlist: MusicData[] = db.random(10);
function getNextSong() {
    const next = playlist.shift();
    if (!next) throw new Error('playlist为空');
    if (playlist.length === 0) playlist.push(...db.random(10));
    return next;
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
const pcmSource = new RadioSource({
    nextMusic: () => resolve(config.musicBaseDir, getNextSong().path),
    cacheSize: config.musicCacheSize,
});
const sources = {
    aac: pcmSource
        .pipe(transformIntoAAC)
        .pipe(new StreamPusher({ name: 'aac-pusher', mime: 'audio/aac' })),
    mp3: pcmSource
        .pipe(transformIntoMP3)
        .pipe(new StreamPusher({ name: 'mp3-pusher', mime: 'audio/mpeg' })),
};
startServer({ port: config.serverPort, pushers: sources });
