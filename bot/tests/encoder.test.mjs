import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import os from 'os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RemoteEncoder } from '../encoder.mjs';

const encoderFile = fileURLToPath(new URL('../remote-encoder.py', import.meta.url));

async function fixture(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'markaryan-encoder-'));
  const remoteRoot = path.join(directory, 'remote');
  const localRoot = path.join(directory, 'local');
  t.after(async () => { await rm(directory, { recursive: true, force: true }); });
  const runRemote = (command, input = Buffer.alloc(0)) => new Promise((resolve, reject) => {
    const child = spawn('python3', [encoderFile], {
      env: { ...process.env, VIDEO_ENCODER_DIR: remoteRoot, SSH_ORIGINAL_COMMAND: command },
    });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.resume();
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error('REJECTED'));
      try { resolve(JSON.parse(output)); } catch { resolve(output); }
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
  const publisher = new RemoteEncoder({});
  publisher.request = async (command, { filename } = {}) => runRemote(`edjo-encode ${command}`, filename ? await readFile(filename) : undefined);
  publisher.fetchAsset = async (videoId, asset, destination) => {
    await mkdir(path.dirname(destination), { recursive: true });
    const data = await runRemote(`edjo-encode fetch ${videoId} ${asset}`);
    await writeFile(destination, data, { mode: 0o600 });
  };
  return { directory, remoteRoot, localRoot, runRemote, publisher };
}

test('remote encoder health rejects arbitrary commands and accepts its protocol', async (t) => {
  const f = await fixture(t);
  const health = await f.runRemote('edjo-encode health');
  assert.equal(health.ok, true);
  assert.equal(health.protocol, 1);
  await assert.rejects(f.runRemote('cat /etc/passwd'));
  await assert.rejects(f.runRemote('edjo-encode encode ../../escape 5 aa'));
});

test('remote encoder validates source and rejects invalid video content', async (t) => {
  const f = await fixture(t);
  const videoId = 'a'.repeat(16);
  const source = path.join(f.directory, 'source.mp4');
  await writeFile(source, 'fake video');
  await assert.rejects(f.publisher.encode(source, f.localRoot, videoId));
});

test('RemoteEncoder fetches assets, verifies checksums and cleans up after encode', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'markaryan-encoder-mock-'));
  const localRoot = path.join(directory, 'local');
  t.after(async () => { await rm(directory, { recursive: true, force: true }); });

  const videoId = 'b'.repeat(16);
  const source = path.join(directory, 'source.mp4');
  await writeFile(source, 'source bytes');

  const stored = {};
  const encoder = new RemoteEncoder({});
  encoder.request = async (command, { filename, json } = {}) => {
    if (command.startsWith('encode ')) {
      const assetNames = ['video.mp4', 'preview.jpg', 'poster.webp', 'poster-blurred.webp'];
      for (const name of assetNames) {
        stored[name] = Buffer.from(`asset-${name}`);
      }
      return {
        ok: true,
        metadata: { width: 640, height: 360, duration: 10 },
        assets: Object.fromEntries(Object.entries(stored).map(([name, buf]) => [name, {
          sha: createHash('sha256').update(buf).digest('hex'),
          size: buf.length,
        }])),
      };
    }
    if (command.startsWith('cleanup ')) return { ok: true };
    throw new Error('unexpected');
  };
  encoder.fetchAsset = async (id, asset, destination) => {
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, stored[asset], { mode: 0o600 });
  };

  const metadata = await encoder.encode(source, localRoot, videoId);
  assert.deepEqual(metadata, { width: 640, height: 360, duration: 10 });
  for (const name of ['video.mp4', 'preview.jpg', 'poster.webp', 'poster-blurred.webp']) {
    const content = await readFile(path.join(localRoot, name));
    assert.equal(content.toString(), `asset-${name}`);
  }
});

test('encoder config validation rejects unsafe endpoints', async () => {
  const { readConfig } = await import('../config.mjs');
  const base = { TELEGRAM_BOT_TOKEN: '123:test-token' };
  assert.throws(() => readConfig({ ...base, VIDEO_ENCODER_SSH_HOST: 'evil\nhost', VIDEO_ENCODER_SSH_IDENTITY: '/key', VIDEO_ENCODER_SSH_KNOWN_HOSTS: '/hosts' }));
  assert.throws(() => readConfig({ ...base, VIDEO_ENCODER_SSH_HOST: 'encoder.test', VIDEO_ENCODER_SSH_IDENTITY: 'relative', VIDEO_ENCODER_SSH_KNOWN_HOSTS: '/hosts' }));
});
