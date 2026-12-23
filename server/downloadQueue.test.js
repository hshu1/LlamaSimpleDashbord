import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { HfDownloader } from './hfDownloader.js';

test('服务重启后恢复暂停任务，继续时从实际文件长度续传', { timeout: 30000 }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dashboard-resume-'));
  const first = new HfDownloader();
  const next = new HfDownloader();
  const payload = Buffer.alloc(2 * 1024 * 1024, 42);
  const target = path.join(dir, 'test.gguf');
  const ranges = [];
  const mirror = http.createServer((req, res) => {
    ranges.push(req.headers.range);
    res.setHeader('ETag', '"model-v1"');
    if (!req.headers.range) {
      res.setHeader('Content-Length', payload.length);
      res.write(payload.subarray(0, payload.length / 2));
      return; // Deliberately leave the second half pending.
    }
    res.writeHead(206, {
      'Content-Length': payload.length / 2,
      'Content-Range': 'bytes 1048576-2097151/2097152'
    });
    res.end(payload.subarray(payload.length / 2));
  });
  t.after(async () => {
    await Promise.all([first.shutdown(), next.shutdown()]);
    mirror.closeAllConnections();
    mirror.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  mirror.listen(0, '127.0.0.1');
  await once(mirror, 'listening');
  first.restoreQueue(dir);
  const job = await first.startDownload({
    repoId: 'test/model', filename: 'test.gguf', localDir: dir,
    endpoint: 'http://127.0.0.1:' + mirror.address().port
  });
  for (let i = 0; i < 200; i++) {
    if (fs.statSync(target + '.downloading', { throwIfNoEntry: false })?.size === payload.length / 2) break;
    await delay(50);
  }
  first.jobs.get(job.id).token = 'private-test-token';
  await first.shutdown();
  assert(!fs.readFileSync(path.join(dir, 'download-queue.json'), 'utf8').includes('private-test-token'));
  next.restoreQueue(dir);
  const [restored] = next.getJobs();
  assert.equal(restored.status, 'paused');
  assert.equal(restored.percent, 50);
  const done = once(next, 'download_completed', { signal: AbortSignal.timeout(10000) });
  await next.resumeDownload(restored.id);
  await done;
  assert.deepEqual(ranges, [undefined, 'bytes=1048576-']);
  assert.deepEqual(fs.readFileSync(target), payload);
  const last = new HfDownloader();
  last.restoreQueue(dir);
  assert.deepEqual(last.getJobs(), []);
});
