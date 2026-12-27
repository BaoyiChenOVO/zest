import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const androidDir = path.join(root, 'android');
const distApkDir = path.join(root, 'dist-apk');
const builtApk = path.join(androidDir, 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk');
const targetApk = path.join(distApkDir, 'Zest-debug.apk');

const home = os.homedir();
const defaultJdk = path.join(home, '.local', 'android-toolchain', 'jdk');
const defaultSdk = path.join(home, '.local', 'android-toolchain', 'sdk');
const cachedGradle = path.join(
  home,
  '.gradle',
  'wrapper',
  'dists',
  'gradle-8.14.3-bin',
  '40dfek2kz346l18gf9ltjsnyd',
  'gradle-8.14.3',
  'bin',
  'gradle'
);

const env = { ...process.env };
if (!env.JAVA_HOME && fs.existsSync(defaultJdk)) env.JAVA_HOME = defaultJdk;
if (!env.ANDROID_HOME && fs.existsSync(defaultSdk)) env.ANDROID_HOME = defaultSdk;

function run(cmd, args, cwd = root) {
  const res = spawnSync(cmd, args, {
    cwd,
    stdio: 'inherit',
    env,
    shell: process.platform === 'win32',
  });
  if (res.status !== 0) process.exit(res.status ?? 1);
}

console.log('[build-apk] Running npm run cap:sync...');
run('npm', ['run', 'cap:sync']);

const gradleBin = fs.existsSync(cachedGradle)
  ? cachedGradle
  : (process.platform === 'win32' ? 'gradlew.bat' : './gradlew');
const gradleArgs = fs.existsSync(cachedGradle) && process.env.GRADLE_OFFLINE === '1'
  ? ['assembleDebug', '--offline', '--console=plain']
  : ['assembleDebug', '--console=plain'];

console.log(`[build-apk] Running ${gradleBin} ${gradleArgs.join(' ')}...`);
run(gradleBin, gradleArgs, androidDir);

if (!fs.existsSync(builtApk)) {
  console.error('[build-apk] Expected APK not found:', builtApk);
  process.exit(1);
}

fs.mkdirSync(distApkDir, { recursive: true });
fs.copyFileSync(builtApk, targetApk);
const sizeMb = (fs.statSync(targetApk).size / (1024 * 1024)).toFixed(2);
console.log(`[build-apk] Copied APK to ${targetApk} (${sizeMb} MB)`);

const notesArg = process.argv.slice(2);
run(process.execPath, [path.join(root, 'scripts', 'release-meta.mjs'), ...notesArg]);
