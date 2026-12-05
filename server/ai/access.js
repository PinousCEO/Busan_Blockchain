import { randomBytes } from 'node:crypto';
export const agentToken = randomBytes(32).toString('hex');
