import {readFile} from 'node:fs/promises';
import {basename} from 'node:path';
import {openStore} from '../src/store.js';
import {knowledgeStore, knowledgeSummary} from '../src/knowledge-base.js';

const file = process.argv[2];
if (!file || !process.env.DATA_DIR) throw new Error('Set DATA_DIR and provide the knowledge workbook path.');
const store = openStore(process.env.DATA_DIR);
try {
  const result = await knowledgeStore(store).publish(await readFile(file), basename(file));
  console.log(JSON.stringify(knowledgeSummary(result)));
} finally {
  store.db.close();
}
