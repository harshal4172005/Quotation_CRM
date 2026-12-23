import {backup, DatabaseSync} from 'node:sqlite';
import {realpathSync} from 'node:fs';
import {mkdir, readdir, rename, rm, writeFile} from 'node:fs/promises';
import {basename, join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {leadRegister} from './leads.js';

async function exportLeadSnapshot(snapshotFile, destination, stamp) {
  const db = new DatabaseSync(snapshotFile, {readOnly: true});
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'leads'").get()) return;
    const store = {
      get: (sql, ...args) => db.prepare(sql).get(...args),
      all: (sql, ...args) => db.prepare(sql).all(...args),
    };
    const bytes = await leadRegister(store).exportXlsx({id: '', role: 'admin'});
    const file = join(destination, 'lead-register-' + stamp + '.xlsx');
    await writeFile(file + '.partial', bytes, {mode: 0o600});
    await rename(file + '.partial', file);
  } finally {
    db.close();
  }
}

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
  await exportLeadSnapshot(target, destination, name.slice('operations-'.length, -'.sqlite'.length));
  const snapshots = (await readdir(destination)).filter(entry => /^operations-[\dTZ.-]+\.sqlite$/.test(entry)).sort().reverse();
  await Promise.all(snapshots.slice(keep).map(entry => rm(join(destination, entry))));
  const leadExports = (await readdir(destination)).filter(entry => /^lead-register-[\dTZ.-]+\.xlsx$/.test(entry)).sort().reverse();
  await Promise.all(leadExports.slice(keep).map(entry => rm(join(destination, entry))));
  return basename(target);
}

export function scheduleSnapshots(directory, destination) {
  let running = false;
  async function run() {
    if (running) return;
    running = true;
    try {
      await snapshot(directory, destination);
    } catch (error) {
      console.error('Quotation backup failed', error.code || error.name);
    } finally {
      running = false;
    }
  }
  setTimeout(run, 60_000).unref();
  setInterval(run, 24 * 60 * 60_000).unref();
}

if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  const name = await snapshot(resolve(process.env.DATA_DIR || './data'), resolve(process.env.BACKUP_DIR || './backups'));
  console.log(name);
}
