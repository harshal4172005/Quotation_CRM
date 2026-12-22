import {backup, DatabaseSync} from 'node:sqlite';
import {mkdir, readdir, rename, rm} from 'node:fs/promises';
import {basename, join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

export async function snapshot(directory, destination, keep = 14) {
  await mkdir(destination, {recursive: true, mode: 0o700});
  const name = 'operations-' + new Date().toISOString().replaceAll(':', '-') + '.sqlite';
  const target = join(destination, name);
  const partial = target + '.partial';
  const database = new DatabaseSync(join(directory, 'operations.sqlite'), {readOnly: true});
  try {
    await backup(database, partial);
    await rename(partial, target);
  } finally {
    database.close();
    await rm(partial, {force: true});
  }
  const snapshots = (await readdir(destination)).filter(entry => /^operations-[\dTZ.-]+\.sqlite$/.test(entry)).sort().reverse();
  await Promise.all(snapshots.slice(keep).map(entry => rm(join(destination, entry))));
  return basename(target);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const name = await snapshot(resolve(process.env.DATA_DIR || './data'), resolve(process.env.BACKUP_DIR || './backups'));
  console.log(name);
}

