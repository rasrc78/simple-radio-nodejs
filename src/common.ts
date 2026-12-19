import pino from 'pino';

export const globalLogger = pino({ level: process.env['LOG_LEVEL'] ?? 'info' });

type Context = Record<string, unknown>;
export class AppError extends Error {
    public context: Context | undefined;
    constructor(message?: string, context?: Context, options?: ErrorOptions) {
        super(message, options);
        this.context = context;
    }
}
