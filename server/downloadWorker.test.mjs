import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { downloadStream } from './downloadWorker.mjs';

function makeStream(bytes) {
  return new ReadableStream({
    start(controller) {
      if (bytes.length > 0) controller.enqueue(bytes);
      controller.close();
    }
  });
}

function makeResponse(bytes, status, etag, total, offset = 0, finalUrl = 'https://mirror.example/file') {
  const headers = new Headers({
    'content-length': String(total - offset)
  });
  if (etag) headers.set('etag', etag);
  if (status === 206) {
    headers.set('content-range', `bytes ${offset}-${total - 1}/${total}`);
  }
  return {
    status,
    url: finalUrl,
    headers,
    body: makeStream(bytes)
  };
}

async function checkResume(firstEtag, mode, expectedRange) {
  const oldBytes = Buffer.from('12345678');
  const newBytes = Buffer.from('ABCDEFGH');
  const current = mode === 'same' ? oldBytes : newBytes;
  const requests = [];

  const fetchImpl = async (_url, opts) => {
    const range = opts.headers.Range || null;
    const ifRange = opts.headers['If-Range'] || null;
    requests.push([range, ifRange]);
    if (requests.length === 1) {
      return makeResponse(oldBytes.subarray(0, 4), 200, firstEtag, oldBytes.length);
    }
    if (range && (mode === 'same' || mode === 'bad206')) {
      return makeResponse(current.subarray(4), 206, mode === 'same' ? '"v1"' : '"v2"', 8, 4);
    }
    return makeResponse(current, 200, '"v2"', 8);
  };

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'download-worker-test-'));
  try {
    const opts = { fetchImpl, emit: () => {} };
    assert.equal(await downloadStream('owner/model', 'weights.gguf', root, 'https://mirror.example', null, opts), false);
    assert.equal(await downloadStream('owner/model', 'weights.gguf', root, 'https://mirror.example', null, opts), true);
    assert.deepEqual(fs.readFileSync(path.join(root, 'weights.gguf')), current);
    assert.deepEqual(requests[1], expectedRange ? ['bytes=4-', '"v1"'] : [null, null]);
    assert.equal(requests.length, mode === 'bad206' ? 3 : 2);
    assert.equal(fs.readdirSync(root).length, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test('resumes when ETag matches', async () => {
  await checkResume('"v1"', 'same', true);
});

test('restarts when remote version changes', async () => {
  await checkResume('"v1"', 'new', true);
});

test('restarts when 206 response ETag mismatches', async () => {
  await checkResume('"v1"', 'bad206', true);
});

test('does not send Range for weak or missing ETag', async () => {
  await checkResume('W/"v1"', 'new', false);
  await checkResume(null, 'new', false);
});

test('strips Authorization header on cross-origin redirect', async () => {
  const seenHeaders = [];
  const payload = Buffer.from('GGUFDATA');
  const fetchImpl = async (url, opts) => {
    seenHeaders.push({ url, auth: opts.headers.Authorization || null });
    if (url.startsWith('https://mirror.example/')) {
      return {
        status: 302,
        url,
        headers: new Headers({ location: 'https://cdn.other.example/blob.gguf' }),
        body: null
      };
    }
    return makeResponse(payload, 200, '"v1"', payload.length, 0, url);
  };

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'download-worker-redirect-'));
  try {
    const ok = await downloadStream(
      'owner/model',
      'model.gguf',
      root,
      'https://mirror.example',
      'hf_secret_token',
      { fetchImpl, emit: () => {} }
    );
    assert.equal(ok, true);
    assert.equal(seenHeaders.length, 2);
    assert.equal(seenHeaders[0].auth, 'Bearer hf_secret_token');
    assert.equal(seenHeaders[1].auth, null);
    assert.deepEqual(fs.readFileSync(path.join(root, 'model.gguf')), payload);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('resumes across 302 redirects with changing signed query params and CDN hosts', async () => {
  const payload = Buffer.from('0123456789ABCDEF');
  let redirectCount = 0;
  const cdnRequests = [];

  const fetchImpl = async (url, opts) => {
    if (url.startsWith('https://huggingface.co/') || url.startsWith('https://hf-mirror.com/')) {
      redirectCount += 1;
      const location = redirectCount === 1
        ? 'https://us.aws.cdn.hf.co/xet/blob?Expires=1000&X-Amz-Signature=sig1'
        : 'https://cas-bridge.xethub.hf.co/xet/blob?Expires=2000&X-Amz-Signature=sig2';
      return {
        status: 302,
        url,
        headers: new Headers({ location }),
        body: null
      };
    }

    const range = opts.headers.Range || null;
    const ifRange = opts.headers['If-Range'] || null;
    cdnRequests.push({ url, range, ifRange });
    if (!range) {
      // 首次下载中途中断（只写入前半段）
      return makeResponse(payload.subarray(0, 8), 200, '"sha256-same-etag"', payload.length, 0, url);
    }
    return makeResponse(payload.subarray(8), 206, '"sha256-same-etag"', payload.length, 8, url);
  };

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'download-worker-signed-redirect-'));
  try {
    const events = [];
    const opts = { fetchImpl, emit: e => events.push(e) };
    // 首次用 huggingface.co 下载一半中断
    assert.equal(await downloadStream('owner/model', 'weights.gguf', root, 'https://huggingface.co', null, opts), false);
    assert.equal(fs.statSync(path.join(root, 'weights.gguf.downloading')).size, 8);

    // 续传切换为 hf-mirror.com 且重定向到不同签名 URL / CDN 节点，仍应从第 8 字节 206 续传
    assert.equal(await downloadStream('owner/model', 'weights.gguf', root, 'https://hf-mirror.com', null, opts), true);
    assert.deepEqual(fs.readFileSync(path.join(root, 'weights.gguf')), payload);
    assert.equal(cdnRequests.length, 2);
    assert.equal(cdnRequests[1].range, 'bytes=8-');
    assert.equal(cdnRequests[1].ifRange, '"sha256-same-etag"');
    const secondStart = events.filter(e => e.type === 'start')[1];
    assert.equal(secondStart.resume, true);
    assert.equal(secondStart.downloaded, 8);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('resumes legacy metadata file that stored full signed URL hash', async () => {
  const payload = Buffer.from('LEGACY_RESUME_OK');
  const requests = [];
  const fetchImpl = async (url, opts) => {
    requests.push({ url, range: opts.headers.Range || null, ifRange: opts.headers['If-Range'] || null });
    return makeResponse(payload.subarray(6), 206, '"legacy-etag"', payload.length, 6, 'https://cdn.example/blob?sig=new');
  };

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'download-worker-legacy-meta-'));
  try {
    const tempPath = path.join(root, 'model.gguf.downloading');
    fs.writeFileSync(tempPath, payload.subarray(0, 6));
    fs.writeFileSync(
      `${tempPath}.json`,
      JSON.stringify({
        url: 'https://hf-mirror.com/owner/model/resolve/main/model.gguf',
        etag: '"legacy-etag"',
        resource: 'old-hash-with-expired-signature'
      })
    );

    const ok = await downloadStream('owner/model', 'model.gguf', root, 'https://hf-mirror.com', null, {
      fetchImpl,
      emit: () => {}
    });
    assert.equal(ok, true);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].range, 'bytes=6-');
    assert.equal(requests[0].ifRange, '"legacy-etag"');
    assert.deepEqual(fs.readFileSync(path.join(root, 'model.gguf')), payload);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('restarts when 206 response totalBytes mismatches saved totalBytes', async () => {
  const oldBytes = Buffer.from('12345678');
  const newBytes = Buffer.from('ABCDEFGH1234');
  const requests = [];

  const fetchImpl = async (url, opts) => {
    const range = opts.headers.Range || null;
    requests.push(range);
    if (requests.length === 1) {
      return makeResponse(oldBytes.subarray(0, 4), 200, '"v1"', oldBytes.length, 0, url);
    }
    if (range) {
      return makeResponse(newBytes.subarray(4), 206, '"v1"', newBytes.length, 4, url);
    }
    return makeResponse(newBytes, 200, '"v1"', newBytes.length, 0, url);
  };

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'download-worker-size-mismatch-'));
  try {
    const opts = { fetchImpl, emit: () => {} };
    assert.equal(await downloadStream('owner/model', 'weights.gguf', root, 'https://mirror.example', null, opts), false);
    assert.equal(await downloadStream('owner/model', 'weights.gguf', root, 'https://mirror.example', null, opts), true);
    assert.equal(requests.length, 3);
    assert.deepEqual(fs.readFileSync(path.join(root, 'weights.gguf')), newBytes);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
