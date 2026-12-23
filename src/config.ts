import 'dotenv/config';
import { globalLogger, AppError } from './common.js';
import { FFmpegConstructorOptions } from './utils/ffmpeg.js';

const env = process.env;
function require<T>(value: T): NonNullable<T> {
    if (value === undefined || value === null || Number.isNaN(value))
        throw new AppError('必填项为空', { value });
    return value;
}
function toNumber(value: unknown): number | undefined {
    return Number(value) || undefined;
}

const basic = {
    radioName: require(env['RADIO_NAME']),
    serverPort: require(Number(env['SERVER_PORT'])),
    musicBaseDir: require(env['MUSIC_BASE_DIR']),
    musicDatabase: require(env['MUSIC_DATABASE']),
    musicCacheSize: toNumber(env['MUSIC_CACHE_SIZE']),
};

const icy = {
    description: env['ICY_DESC'],
    metaint: toNumber(env['ICY_METAINT']),
    public: toNumber(env['ICY_PUBLIC']),
    url: env['ICY_URL'],
    genre: env['ICY_GENRE'],
};

const metadata = {
    artistFallback: env['METADATA_ARTIST_FALLBACK'] ?? '[Unknown Artist]',
    titleFallback: env['METADATA_TITLE_FALLBACK'] ?? '[Unknown Artist]',
    pathRegex: undefined as RegExp | undefined,
    pathMap: undefined as [string, number][] | undefined,
};
const pathRegex = env['METADATA_FROM_PATH_REGEX'];
const pathMap = env['METADATA_FROM_PATH_MAP'];
if (pathRegex) metadata.pathRegex = new RegExp(pathRegex);
if (pathMap) metadata.pathMap = pathMap.split(',').map((s) => s.split('=')) as [string, number][];

type StreamsOptions = FFmpegConstructorOptions['outputOptions'] & { mime: string };
const streams = JSON.parse(require(env['STREAMS'])) as Record<string, StreamsOptions>;

const config = {
    ...basic,
    streams,
    icy,
    metadata,
};
globalLogger.info({ ...config, module: 'config' }, '成功加载配置');
export default config;
