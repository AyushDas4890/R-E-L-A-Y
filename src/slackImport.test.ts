import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crc32, deflateRawSync } from 'node:zlib';
import { batches, convertText, newestOnly, readSlackExport } from './slackImport.ts';
import { unzip, type ZipFile } from './unzip.ts';

// A zip as an archiver writes it: local headers and data, the central list, the end record.
export function zip(files: Record<string, string>, store = false): ArrayBuffer {
  const parts: Buffer[] = [], list: Buffer[] = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const plain = Buffer.from(text), body = store ? plain : deflateRawSync(plain), n = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(store ? 0 : 8, 8); local.writeUInt32LE(crc32(plain), 14); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(plain.length, 22); local.writeUInt16LE(n.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(store ? 0 : 8, 10); central.writeUInt32LE(body.length, 20); central.writeUInt32LE(plain.length, 24); central.writeUInt16LE(n.length, 28); central.writeUInt32LE(at, 42);
    parts.push(local, n, body); list.push(central, n);
    at += 30 + n.length + body.length;
  }
  const size = list.reduce((a, b) => a + b.length, 0), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(size, 12); end.writeUInt32LE(at, 16);
  const all = Buffer.concat([...parts, ...list, end]);
  return all.buffer.slice(all.byteOffset, all.byteOffset + all.length) as ArrayBuffer;
}

test('a zip opens, packed or stored; a damaged or foreign file says so', async () => {
  for (const store of [false, true]) {
    const files = await unzip(zip({ 'users.json': '[1]', 'a/b.json': 'é'.repeat(5000) }, store));
    assert.deepEqual(files.map((f) => [f.name, f.text().length]), [['users.json', 3], ['a/b.json', 5000]]);
  }
  await assert.rejects(unzip(new TextEncoder().encode('just some text, no zip at all here').buffer as ArrayBuffer), /isn’t a zip/);
  const liar = new Uint8Array(zip({ 'a.json': 'x'.repeat(1000) }));
  // The list at the end says the file is 10 bytes long; unpacking stops there.
  const view = new DataView(liar.buffer);
  for (let i = 0; i < liar.length - 4; i++) if (view.getUint32(i, true) === 0x02014b50) view.setUint32(i + 24, 10, true);
  await assert.rejects(unzip(liar.buffer as ArrayBuffer), /damaged/);
});

test('Slack’s markup becomes Relay’s, and code stays as it was', () => {
  const names = new Map([['C1', 'launch']]);
  const to = (s: string) => convertText(s, names);
  assert.equal(to('*bold* _it_ ~no~ 2*3*4'), '**bold** _it_ ~no~ 2*3*4');
  assert.equal(to('see <https://a.b/c|the doc> or <https://a.b/c>'), 'see the doc (https://a.b/c) or https://a.b/c');
  assert.equal(to('<@U1> in <#C1> and <#C2|old> <!here> <!subteam^S1|@crew>'), '<@U1> in #launch and #old @here @crew');
  assert.equal(to('a &lt;b&gt; &amp;amp;'), 'a <b> &amp;');
  assert.equal(to('`*x* &lt;` and ```*y*```'), '`*x* <` and ```*y*```');
});

const file = (name: string, data: unknown): ZipFile => ({ name, text: () => JSON.stringify(data) });
const exported = () => [
  file('users.json', [{ id: 'U1', name: 'ann', profile: { real_name: 'Ann Lee', email: 'ann@x.y', title: 'PM' } }, { id: 'U2', name: 'ben', profile: {} }]),
  file('channels.json', [{ id: 'C1', name: 'launch', topic: { value: 'Ship &amp; go' }, members: ['U1', 'U2'] }]),
  file('groups.json', [{ id: 'G1', name: 'secret', members: ['U1'] }]),
  file('dms.json', [{ id: 'D1', members: ['U1', 'U2'] }]),
  file('D1/2024-01-01.json', [{ type: 'message', user: 'U1', text: 'private words', ts: '1704100000.000100' }]),
  file('launch/2024-01-02.json', [
    { type: 'message', user: 'U2', text: 'second', ts: '1704200000.000100', thread_ts: '1704100000.000100', reactions: [{ name: 'tada', users: ['U1'] }, { name: 'nope', users: ['U1'] }] },
    { type: 'message', subtype: 'bot_message', bot_id: 'B1', username: 'Deploys', text: 'done', ts: '1704200001.000100' },
  ]),
  file('launch/2024-01-01.json', [
    { type: 'message', user: 'U1', text: 'first', ts: '1704100000.000100', files: [{ name: 'plan.pdf' }] },
    { type: 'message', subtype: 'channel_join', user: 'U1', text: 'joined', ts: '1704100000.000200' },
  ]),
];

test('an export becomes people, channels and messages, without joins and without direct messages', () => {
  const x = readSlackExport(exported(), { text: (s) => s, one: (n) => (n === 'tada' ? '🎉' : undefined) });
  assert.deepEqual(x.people.map((p) => p.name), ['Ann Lee', 'ben', 'Deploys']);
  assert.deepEqual(x.channels.map((c) => [c.name, c.private, c.topic, c.messages.length]), [['launch', false, 'Ship & go', 3], ['secret', true, '', 0]]);
  const [first, second] = x.channels[0].messages;
  assert.equal(first.text, 'first\n[File: plan.pdf]');
  assert.deepEqual([second.thread, second.reactions], ['1704100000.000100', [{ emoji: '🎉', users: ['U1'] }]]);
  assert.equal(JSON.stringify(x).includes('private words'), false);
  assert.throws(() => readSlackExport([file('notes.json', [])]), /isn’t a Slack export/);
});

test('a long history keeps its newest part, and goes out in pieces', () => {
  const messages = Array.from({ length: 1200 }, (_, i) => ({ ts: `${1704100000 + i}.000100`, user: 'U1', text: 'x' }));
  const channel = { id: 'C1', name: 'a', topic: '', private: false, members: [], messages };
  const cut = newestOnly([channel], 1000);
  assert.deepEqual([cut.left, cut.channels[0].messages.length, cut.channels[0].messages[0].ts], [200, 1000, '1704100200.000100']);
  assert.deepEqual(batches(messages).map((b) => b.length), [500, 500, 200]);
  assert.equal(batches([{ ts: '1', user: 'U1', text: 'y'.repeat(900_000) }, { ts: '2', user: 'U1', text: 'y'.repeat(900_000) }]).length, 2);
});
