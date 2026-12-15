// Repairs a half-installed pnpm so that Turborepo can start it.
//
// Why this exists: when an OLDER pnpm (10 or 11) reads `packageManager:
// pnpm@12.x` it downloads pnpm 12 into its tools directory with lifecycle
// scripts disabled. pnpm 12's `pnpm` launcher is then still the placeholder that
// its own install.js was meant to replace with the native binary: a shell script
// WITHOUT a shebang. Shells run it fine, so `pnpm ...` works, but `turbo` starts
// `pnpm` with a plain exec, which the kernel refuses ("Exec format error
// (os error 8)"), and every `turbo run` fails. See pnpm/pnpm#16594.
//
// What it does: for each `pnpm` on PATH that is exactly that placeholder, run
// the install.js sitting next to it (pnpm's own installer; it hard-links the
// already-downloaded native binary into place, no network). It does nothing when
// pnpm 12 was installed normally (Docker images, CI), and never fails the
// install: if a repair is not possible it prints how to fix it by hand.
//
// Runs from the root "postinstall" script, and can be run directly:
//   node scripts/ensure-pnpm-native.mjs
import { spawnSync } from 'node:child_process';
import { existsSync, openSync, readSync, closeSync, realpathSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import process from 'node:process';

const PLACEHOLDER_START = "# pnpm's native binary replaces this file";

/** First bytes of a file as text, or '' when it cannot be read. */
function head(file, length = 64) {
  let fd;
  try {
    fd = openSync(file, 'r');
    const buffer = Buffer.alloc(length);
    const read = readSync(fd, buffer, 0, length, 0);
    return buffer.subarray(0, read).toString('latin1');
  } catch {
    return '';
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function placeholders() {
  const found = new Set();
  const names = process.platform === 'win32' ? [] : ['pnpm'];
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (dir === '') continue;
    for (const name of names) {
      const candidate = join(dir, name);
      if (!existsSync(candidate)) continue;
      let real;
      try {
        real = realpathSync(candidate);
      } catch {
        continue;
      }
      if (head(real).startsWith(PLACEHOLDER_START)) found.add(real);
    }
  }
  return [...found];
}

let failed = false;
for (const launcher of placeholders()) {
  const installer = join(dirname(launcher), 'install.js');
  if (!existsSync(installer)) {
    failed = true;
    continue;
  }
  // install.js takes its "set up the binary" path only outside a postinstall event.
  const env = { ...process.env };
  delete env.npm_lifecycle_event;
  const result = spawnSync(process.execPath, [installer], { env, stdio: 'inherit' });
  if (result.status === 0 && !head(launcher).startsWith(PLACEHOLDER_START)) {
    console.error(`[ensure-pnpm-native] linked the native pnpm binary at ${launcher}`);
  } else {
    failed = true;
  }
}

if (failed) {
  console.warn(
    '[ensure-pnpm-native] pnpm on PATH is a shell placeholder and could not be repaired.\n' +
      '  "turbo run ..." may fail with "Exec format error (os error 8)".\n' +
      '  Fix: install the pinned pnpm directly (https://pnpm.io/installation) so that\n' +
      '  `pnpm --version` matches "packageManager" in package.json without self-updating.',
  );
}
