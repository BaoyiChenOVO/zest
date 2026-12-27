import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const apkPath = path.join(root, 'dist-apk', 'Zest-debug.apk');
const metaPath = path.join(root, 'dist-apk', 'latest.json');
const gradlePath = path.join(root, 'android', 'app', 'build.gradle');

if (!fs.existsSync(apkPath)) {
  console.error('APK not found:', apkPath);
  process.exit(1);
}

const gradle = fs.readFileSync(gradlePath, 'utf8');
const codeMatch = gradle.match(/versionCode\s+(\d+)/);
const nameMatch = gradle.match(/versionName\s+["']([^"']+)["']/);
const versionCode = codeMatch ? Number(codeMatch[1]) : 1;
const versionName = nameMatch ? nameMatch[1] : '1.0.0';

const stat = fs.statSync(apkPath);
const hash = createHash('sha256').update(fs.readFileSync(apkPath)).digest('hex');

const args = process.argv.slice(2);
const notesIdx = args.indexOf('--notes');
const notes = notesIdx >= 0 && args[notesIdx + 1] ? args[notesIdx + 1] : '';

const meta = {
  app: 'zest',
  versionCode,
  versionName,
  size: stat.size,
  builtAt: Math.round(stat.mtimeMs),
  sha256: hash,
  notes,
};

fs.mkdirSync(path.dirname(metaPath), { recursive: true });
fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2) + '\n', 'utf8');
console.log('[release-meta] wrote', metaPath, `Zest v${versionName} (${versionCode}) sha256=${hash.slice(0, 12)}...`);
