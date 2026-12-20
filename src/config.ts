import 'dotenv/config';
import { globalLogger, AppError } from './common.js';

function require(value: unknown): unknown {
    if (value === undefined || value === null || Number.isNaN(value))
        throw new AppError('必填项为空', { value });
    return value;
}

const env = process.env;
const config = {
    serverPort: require(Number(env['SERVER_PORT'])) as number,
    musicBaseDir: require(env['MUSIC_BASE_DIR']) as string,
    musicDatabase: require(env['MUSIC_DATABASE']) as string,
    musicCacheSize: env['MUSIC_CACHE_SIZE'] as number | undefined,
    radioName: require(env['RADIO_NAME']) as string,
    icyDescription: env['ICY_DESC'] as string | undefined,
    icyMetaint: env['ICY_METAINT'] as number | undefined,
    icyPublic: env['ICY_PUBLIC'] as number | undefined,
    icyUrl: env['ICY_URL'] as string | undefined,
    icyGenre: env['ICY_GENRE'] as string | undefined,
};
globalLogger.info({ ...config, module: 'config' }, '成功加载配置');
export default config;
