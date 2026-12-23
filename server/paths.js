import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const portableRoot = process.env.LLAMA_DESKTOP === '1'
  ? fileURLToPath(new URL('../../', import.meta.url)) : null;
export const configDir = portableRoot
  ? path.join(portableRoot, 'config') : fileURLToPath(new URL('./config/', import.meta.url));
