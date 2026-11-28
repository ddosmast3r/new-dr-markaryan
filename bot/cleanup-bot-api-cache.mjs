import { readdir, stat, unlink } from 'node:fs/promises';
import path from 'node:path';

const MAX_AGE_MS = Number(process.env.BOT_API_CACHE_MAX_AGE_MS || 6 * 60 * 60 * 1000);
const ROOT = process.env.TELEGRAM_API_FILES_DIR || '/var/lib/telegram-bot-api';

async function walk(dir, cutoff) {
  let freed = 0;
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      freed += await walk(full, cutoff);
    } else if (entry.isFile()) {
      const s = await stat(full).catch(() => null);
      if (s && s.mtimeMs < cutoff) {
        await unlink(full).catch(() => {});
        freed += s.size;
      }
    }
  }
  return freed;
}

const cutoff = Date.now() - MAX_AGE_MS;
const freed = await walk(ROOT, cutoff);
console.log(`Bot API cache cleanup finished; freed ${Math.round(freed / 1_000_000)} MB.`);
