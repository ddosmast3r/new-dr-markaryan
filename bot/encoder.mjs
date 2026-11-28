import { spawn } from 'node:child_process';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { Readable } from 'node:stream';

// Assets produced by the encoder. Order matters: fetch video first, then covers.
const ASSETS = ['video.mp4', 'preview.jpg', 'poster.webp', 'poster-blurred.webp'];

export class RemoteEncoder {
  constructor(config) { this.config = config; }

  async request(command, { filename, json } = {}) {
    const config = this.config;
    const args = ['-T', '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes', '-o', 'ConnectTimeout=10',
      '-o', 'StrictHostKeyChecking=yes', '-o', `UserKnownHostsFile=${config.knownHosts}`, '-i', config.identity,
      `${config.user}@${config.host}`, `edjo-encode ${command}`];
    const child = spawn('ssh', args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let output = ''; let failed = false;
    child.stdout.on('data', (chunk) => {
      // JSON responses are small; binary asset streams bypass this buffer.
      if (command.startsWith('fetch ')) return;
      output += chunk; if (output.length > 65536) child.kill();
    });
    child.stderr.resume();
    const completion = new Promise((resolve, reject) => {
      child.on('error', () => reject(new Error('ENCODER_UNAVAILABLE')));
      child.on('close', (code) => code === 0 && !failed ? resolve() : reject(new Error('ENCODER_UNAVAILABLE')));
    });
    const timer = setTimeout(() => child.kill(), 30 * 60_000);
    try {
      const input = filename ? pipeline(createReadStream(filename), child.stdin) : new Promise((resolve, reject) => {
        child.stdin.on('error', reject); child.stdin.end(json ? JSON.stringify(json) : '', resolve);
      });
      await Promise.all([completion, input.catch(() => { failed = true; throw new Error('ENCODER_UNAVAILABLE'); })]);
      if (command.startsWith('fetch ')) return null;
      const result = JSON.parse(output);
      if (!result.ok) throw new Error('ENCODER_REJECTED');
      return result;
    } finally { clearTimeout(timer); if (child.exitCode === null) child.kill(); }
  }

  async fetchAsset(videoId, asset, destination) {
    const config = this.config;
    const args = ['-T', '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes', '-o', 'ConnectTimeout=10',
      '-o', 'StrictHostKeyChecking=yes', '-o', `UserKnownHostsFile=${config.knownHosts}`, '-i', config.identity,
      `${config.user}@${config.host}`, `edjo-encode fetch ${videoId} ${asset}`];
    await mkdir(path.dirname(destination), { recursive: true });
    const child = spawn('ssh', args, { stdio: ['pipe', 'pipe', 'pipe'] });
    const timer = setTimeout(() => child.kill(), 10 * 60_000);
    try {
      await pipeline(Readable.from(child.stdout), createWriteStream(destination, { mode: 0o600 }));
    } finally { clearTimeout(timer); if (child.exitCode === null) child.kill(); }
    const { size } = await stat(destination);
    if (!size) throw new Error('ENCODER_EMPTY_ASSET');
  }

  async encode(source, directory, videoId) {
    const { size } = await stat(source);
    const digest = createHash('sha256');
    for await (const chunk of createReadStream(source)) digest.update(chunk);
    const sha = digest.digest('hex');
    const result = await this.request(`encode ${videoId} ${size} ${sha}`, { filename: source });
    const expected = result.assets || {};
    for (const asset of ASSETS) {
      if (!expected[asset]) throw new Error('ENCODER_MISSING_ASSET');
      const destination = path.join(directory, asset);
      await this.fetchAsset(videoId, asset, destination);
      const actual = createHash('sha256');
      for await (const chunk of createReadStream(destination)) actual.update(chunk);
      if (actual.digest('hex') !== expected[asset].sha) throw new Error('ENCODER_CHECKSUM_MISMATCH');
      const { size: actualSize } = await stat(destination);
      if (actualSize !== expected[asset].size) throw new Error('ENCODER_SIZE_MISMATCH');
    }
    await this.request(`cleanup ${videoId}`).catch(() => {});
    return result.metadata;
  }
}
