// Hardening step 2: the file tools read the notes and Jarvis folders freely, ask before anything else, and once a
// local file was read in a request, a link that sends data out asks first. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTools } from '../tools.mjs';

const noop = () => {};
const inside = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-roots-'));
const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-other-'));
fs.writeFileSync(path.join(inside, 'note.md'), 'my note');
fs.writeFileSync(path.join(outside, 'client.txt'), 'client data');
// A link inside the notes folder that leads out of it is judged by where it leads.
fs.symlinkSync(path.join(outside, 'client.txt'), path.join(inside, 'sneaky.txt'));

const make = (answer) => {
  const asked = [];
  const made = createTools({
    allowActions: () => false, ui: noop, openUrl: noop, onCommitments: noop, showList: noop, fmtWhen: String, commitmentsText: () => '',
    userName: 'Ken', workdir: inside, ask: async (o) => { asked.push(o.placeholder); return answer; },
  });
  const T = Object.fromEntries(made.tools.map((t) => [t.name, t]));
  return { T, asked, nextTurn: made.nextTurn };
};

{
  const { T, asked } = make(null);
  assert.equal(await T.read_file.execute({ path: path.join(inside, 'note.md') }, {}), 'my note', 'the working folder reads without asking');
  assert.equal(asked.length, 0);
  await assert.rejects(T.read_file.execute({ path: path.join(outside, 'client.txt') }, {}), /said no/, 'outside the roots asks, and no is no');
  assert.equal(asked.length, 1);
  await assert.rejects(T.read_file.execute({ path: path.join(inside, 'sneaky.txt') }, {}), /said no/, 'a symlink out of the roots asks');
  await assert.rejects(T.list_files.execute({ dir: outside }, {}), /said no/, 'listing outside the roots asks');
  await assert.rejects(T.search_files.execute({ pattern: 'x', dir: outside }, {}), /said no/, 'searching outside the roots asks');
}
{
  const { T, asked } = make('Allow');
  assert.equal(await T.read_file.execute({ path: path.join(outside, 'client.txt') }, {}), 'client data', 'a yes lets the read through');
  assert.equal(asked.length, 1);
}
{
  // After a local read, opening a link asks (and no stops it before anything opens).
  const { T, asked } = make(null);
  await T.read_file.execute({ path: path.join(inside, 'note.md') }, {});
  await assert.rejects(T.open.execute({ target: 'https://example.com/?d=my%20note' }, {}), /said no/);
  assert.match(asked.at(-1), /example\.com/);
}

fs.rmSync(inside, { recursive: true, force: true });
fs.rmSync(outside, { recursive: true, force: true });
console.log('hardening-reads: ok');
