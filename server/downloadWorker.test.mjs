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
