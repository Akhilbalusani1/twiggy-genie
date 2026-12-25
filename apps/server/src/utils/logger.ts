import pino from 'pino';
import { env } from '../config/env';

export const logger = pino({
  level: env.NODE_ENV === 'test' ? 'silent' : 'info',
  redact: ['*.password', '*.password_hash', '*.token', '*.authorization', '*.cookie', '*.confirmation_id', '*.apiKey', 'headers.authorization', 'headers.cookie'],
});
