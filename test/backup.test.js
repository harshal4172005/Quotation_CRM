import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {readSheet} from 'read-excel-file/node';
import {openStore} from '../src/store.js';
import {leadRegister} from '../src/leads.js';
import {snapshot} from '../src/backup.js';

test('online backup includes a separate Excel lead register from the same snapshot', async () => {
  const root = await mkdtemp(join(tmpdir(), 'p3q-backup-test-'));
  const directory = join(root, 'data');
  const backups = join(root, 'backups');
  const store = openStore(directory);
  try {
    const user = {id: 'test-admin', role: 'admin'};
    store.run('INSERT INTO users (id,name,email,role) VALUES (?,?,?,?)', user.id, 'Admin', 'admin@example.test', user.role);
    const leads = leadRegister(store);
    const lead = leads.create('Example Ltd', user);
    leads.update(lead.id, user, {fields: {Area: 'Surat'}, contacts: [{name: 'Priya', email: 'priya@example.test'}]},
      'Contact confirmed', 'test', lead.revision);
    const name = await snapshot(directory, backups);
    const db = new DatabaseSync(join(backups, name), {readOnly: true});
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    db.close();
    const excel = (await readdir(backups)).find(file => file.endsWith('.xlsx'));
    assert.ok(excel);
    assert.deepEqual((await readSheet(join(backups, excel), 'Leads'))[1].slice(0, 3), ['Example Ltd', 'Surat', 'Admin']);
    assert.equal((await readSheet(join(backups, excel), 'Contacts'))[1][1], 'Priya');
  } finally {
    store.db.close();
    await rm(root, {recursive: true, force: true});
  }
});
