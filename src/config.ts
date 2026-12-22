import 'dotenv/config';
import { globalLogger, AppError } from './common.js';

const env = process.env;
function require(value: unknown): unknown {
    if (value === undefined || value === null || Number.isNaN(value))
        throw new AppError('必填项为空', { value });
    return value;
}
function toNumber(value: unknown): Number | undefined {
    return Number(value) || undefined;
}

const basic = {
    radioName: require(env['RADIO_NAME']) as string,
    serverPort: require(Number(env['SERVER_PORT'])) as number,
    musicBaseDir: require(env['MUSIC_BASE_DIR']) as string,
    musicDatabase: require(env['MUSIC_DATABASE']) as string,
    musicCacheSize: env['MUSIC_CACHE_SIZE'] as number | undefined,
};

const icy = {
    description: env['ICY_DESC'] as string | undefined,
    metaint: toNumber(env['ICY_METAINT']) as number | undefined,
    public: toNumber(env['ICY_PUBLIC']) as number | undefined,
    url: env['ICY_URL'] as string | undefined,
    genre: env['ICY_GENRE'] as string | undefined,
};

const metadata = {
    artistFallback: env['METADATA_ARTIST_FALLBACK'] as string | undefined,
    titleFallback: env['METADATA_TITLE_FALLBACK'] as string | undefined,
    pathRegex: undefined as RegExp | undefined,
    pathMap: undefined as [string, number][] | undefined,
};
const pathRegex = env['METADATA_FROM_PATH_MAP'];
const pathMap = env['METADATA_FROM_PATH_MAP'];
if (pathRegex) metadata.pathRegex = new RegExp(pathRegex);
if (pathMap)
    metadata.pathMap = pathMap.split(',').map((str) => str.split('=')) as [string, number][];

const config = {
    ...basic,
    icy,
    metadata,
};
globalLogger.info({ ...config, module: 'config' }, '成功加载配置');
export default config;
