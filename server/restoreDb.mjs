import path from 'node:path';
import { restore } from './dbBackup.js';

if (process.argv.length !== 4 || !['--offline', '--offline-portable'].includes(process.argv[2])) {
  throw new Error('请先退出控制台，再运行 restoreDb.mjs --offline 或 --offline-portable，后接备份文件名');
}
process.env.LLAMA_DESKTOP = process.argv[2] === '--offline-portable' ? '1' : '0';
const { configDir } = await import('./paths.js');
await restore(path.join(configDir, 'winllamacppdeck.db'), process.argv[3]);
console.log('数据库已恢复。');
