import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';

const [root, edition = 'Lite'] = process.argv.slice(2);
const file = name => path.join(root, name);
for (const dir of ['config', 'logs', 'models', 'runtime', 'app/server/config']) assert(!existsSync(file(dir)));
assert(existsSync(file('winLlamaCppDeck.exe')));
mkdirSync(file('models'));
execFileSync(process.execPath, [file('app/server/downloadWorker.mjs'), '--help']);
const start = port => spawn(process.execPath, ['server/index.js'], {
  cwd: file('app'), stdio: ['pipe', 'pipe', 'inherit'],
  env: { ...process.env, NODE_ENV: 'production', PORT: port, LLAMA_DESKTOP: '1', LLAMA_RESTART_INSTANCE: '1',
    LLAMA_OPEN_BROWSER: '0', LLAMA_SERVER_EXECUTABLE: '', NODE_PATH: '' }
});
const child = start('0');
const closed = once(child, 'close');
try {
  let ready = false, checked = false;
  for await (const line of createInterface({ input: child.stdout })) {
    if (line === 'WINLLAMACPPDECK_READY') ready = true;
    const url = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    if (!url) continue;
    assert(ready);
    const html = await (await fetch(url)).text();
    assert(html.includes('<title>winLlamaCppDeck</title>'));
    const asset = html.match(/src="([^"]+\.js)"/)[1];
    assert((await fetch(url + asset)).ok);
    const response = await fetch(url + '/api/config');
    assert(response.ok);
    const data = await response.json();
    const config = data.config ?? data;
    assert.equal(config.modelsPath, file('models'));
    assert(!existsSync(config.executablePath));
    assert(existsSync(file('config/winllamacppdeck.db')));
    const replacement = start(new URL(url).port);
    const exited = once(replacement, 'close');
    try {
      for await (const message of createInterface({ input: replacement.stdout })) {
        if (message !== 'WINLLAMACPPDECK_READY') continue;
        assert.equal((await closed)[0], 0);
        assert((await fetch(url + '/api/download/jobs')).ok);
        checked = true;
        break;
      }
    } finally {
      replacement.stdin.end();
      assert.equal((await exited)[0], 0);
    }
    break;
  }
  assert(checked);
} finally {
  child.stdin.end();
  assert.equal((await closed)[0], 0);
}
console.log(edition, 'smoke test passed');
