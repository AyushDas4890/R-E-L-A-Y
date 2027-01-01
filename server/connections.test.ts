import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answer, between, cleanPeople, connectExistingDMs, connected, emptyPeople, MAX_OPEN_REQUESTS, mayDM, mayGroupDM, remove, request, search, setBlock, stateOf, withdraw, type PeopleDoc } from './connections.ts';
import { handleProblem, normalizeHandle, suggestHandle } from './handles.ts';

function people(...ids: string[]): PeopleDoc {
  const doc = emptyPeople();
  for (const id of ids) doc.profiles[id] = { id, name: id[0].toUpperCase() + id.slice(1), handle: id, emailKey: `${id}@x.io`, seen: 0 };
  return doc;
}
let n = 0;
const id = () => `c${++n}`;

test('a request waits until the other person accepts it', () => {
  const doc = people('ann', 'bob');
  const r = request(doc, 'bob', 'ann', id(), 1);
  assert.ok(r.ok && r.notify === 'ann');
  assert.equal(stateOf(doc, 'bob', 'ann'), 'outgoing');
  assert.equal(stateOf(doc, 'ann', 'bob'), 'incoming');
  assert.equal(connected(doc, 'ann', 'bob'), false);
  // Only the person asked may answer.
  assert.equal(answer(doc, 'bob', between(doc, 'ann', 'bob')!.id, true, 2).ok, false);
  const a = answer(doc, 'ann', between(doc, 'ann', 'bob')!.id, true, 2);
  assert.ok(a.ok && a.notify === 'bob');
  assert.equal(connected(doc, 'ann', 'bob'), true);
  assert.equal(request(doc, 'bob', 'ann', id(), 3).ok, false, 'already connected');
});

test('asking someone who already asked you connects you both', () => {
  const doc = people('ann', 'bob');
  request(doc, 'bob', 'ann', id(), 1);
  assert.equal(request(doc, 'bob', 'ann', id(), 1).ok, false, 'no duplicate request');
  const r = request(doc, 'ann', 'bob', id(), 2);
  assert.ok(r.ok && r.notify === 'bob');
  assert.equal(connected(doc, 'ann', 'bob'), true);
  assert.equal(doc.connections.length, 1);
});

test('decline, withdraw and remove each leave nothing behind', () => {
  const doc = people('ann', 'bob', 'cy');
  request(doc, 'bob', 'ann', id(), 1);
  const declined = answer(doc, 'ann', between(doc, 'ann', 'bob')!.id, false, 2);
  assert.ok(declined.ok && !declined.notify, 'declining tells nobody');
  assert.equal(doc.connections.length, 0);
  request(doc, 'bob', 'cy', id(), 3);
  assert.equal(withdraw(doc, 'cy', between(doc, 'bob', 'cy')!.id).ok, false, 'only the sender withdraws');
  assert.ok(withdraw(doc, 'bob', between(doc, 'bob', 'cy')!.id).ok);
  request(doc, 'bob', 'ann', id(), 4);
  answer(doc, 'ann', between(doc, 'ann', 'bob')!.id, true, 5);
  assert.ok(remove(doc, 'bob', 'ann').ok);
  assert.equal(connected(doc, 'ann', 'bob'), false);
  assert.equal(remove(doc, 'bob', 'ann').ok, false);
});

test('blocking ends a connection and stops requests both ways', () => {
  const doc = people('ann', 'bob');
  request(doc, 'bob', 'ann', id(), 1);
  answer(doc, 'ann', between(doc, 'ann', 'bob')!.id, true, 2);
  setBlock(doc, 'ann', 'bob', true, 3);
  assert.equal(connected(doc, 'ann', 'bob'), false);
  assert.equal(request(doc, 'bob', 'ann', id(), 4).ok, false);
  assert.equal(request(doc, 'ann', 'bob', id(), 4).ok, false);
  setBlock(doc, 'ann', 'bob', false, 5);
  assert.equal(request(doc, 'bob', 'ann', id(), 6).ok, true);
});

test('open requests are limited, and nobody connects with themselves or a stranger to Relay', () => {
  const others = Array.from({ length: MAX_OPEN_REQUESTS + 1 }, (_, i) => `p${i}`);
  const doc = people('ann', ...others);
  for (const o of others.slice(0, MAX_OPEN_REQUESTS)) assert.ok(request(doc, 'ann', o, id(), 1).ok);
  assert.equal(request(doc, 'ann', others.at(-1)!, id(), 1).ok, false);
  assert.equal(request(doc, 'ann', 'ann', id(), 1).ok, false);
  assert.equal(request(doc, 'ann', 'ghost', id(), 1).ok, false);
});

test('a DM needs a connection, "DM members" and no barrier; yourself and the bot always work', () => {
  const doc = people('ann', 'bob');
  const ok = { bot: 'relaybot', canDM: true, barred: false };
  assert.equal(mayDM(doc, 'bob', 'ann', ok).ok, false);
  assert.ok(mayDM(doc, 'bob', 'bob', ok).ok);
  assert.ok(mayDM(doc, 'bob', 'relaybot', { ...ok, canDM: false }).ok);
  request(doc, 'bob', 'ann', id(), 1);
  assert.equal(mayDM(doc, 'bob', 'ann', ok).ok, false, 'pending is not enough');
  answer(doc, 'ann', between(doc, 'ann', 'bob')!.id, true, 2);
  assert.ok(mayDM(doc, 'bob', 'ann', ok).ok);
  assert.ok(mayDM(doc, 'ann', 'bob', ok).ok);
  assert.match((mayDM(doc, 'bob', 'ann', { ...ok, canDM: false }) as { message: string }).message, /role/);
  assert.match((mayDM(doc, 'bob', 'ann', { ...ok, barred: true }) as { message: string }).message, /barrier/);
  setBlock(doc, 'bob', 'ann', true, 3);
  assert.equal(mayDM(doc, 'ann', 'bob', ok).ok, false);
});

test('search finds handles and names, whole emails only, and never blocked people', () => {
  const doc = people('ann', 'bob', 'bobby', 'cy');
  doc.profiles.cy.name = 'Cy Bobson';
  assert.deepEqual(search(doc, 'ann', '@bob', new Set()).map((h) => h.id), ['bob', 'bobby']);
  assert.deepEqual(search(doc, 'ann', 'bob', new Set()).map((h) => h.id), ['bob', 'bobby', 'cy']);
  assert.deepEqual(search(doc, 'ann', 'bob@x.io', new Set()).map((h) => h.id), ['bob']);
  assert.deepEqual(search(doc, 'ann', 'bob@x', new Set()), [], 'no partial emails');
  assert.deepEqual(search(doc, 'ann', 'ann', new Set()), [], 'not yourself');
  assert.deepEqual(search(doc, 'ann', 'bob', new Set(['bobby'])).map((h) => h.id), ['bob', 'cy'], 'hidden ids');
  setBlock(doc, 'bob', 'ann', true, 1);
  assert.deepEqual(search(doc, 'ann', 'bob', new Set()).map((h) => h.id), ['bobby', 'cy'], 'blocked either way');
  assert.equal(JSON.stringify(search(doc, 'ann', 'cy', new Set())).includes('@x.io'), false, 'no emails in results');
});

test('existing DM pairs become connections once', () => {
  const doc = people('ann', 'bob', 'cy');
  setBlock(doc, 'cy', 'ann', true, 1);
  assert.equal(connectExistingDMs(doc, [['ann', 'bob'], ['bob', 'ann'], ['ann', 'cy'], ['ann', 'ann']], id, 5), 1);
  assert.equal(connected(doc, 'ann', 'bob'), true);
  assert.equal(doc.migratedDMs, 5);
});

test('a stored people document is cleaned on load', () => {
  const doc = cleanPeople({ profiles: { a: { id: 'a', handle: 'a1', name: 'A', seen: 0 }, bad: { name: 'x' } }, connections: [{ id: 'c', from: 'a', to: 'b', status: 'weird' }], blocks: [null] });
  assert.deepEqual(Object.keys(doc.profiles), ['a']);
  assert.equal(doc.connections.length, 0);
  assert.equal(doc.blocks.length, 0);
  assert.equal(cleanPeople(null).connections.length, 0);
});

test('handles are checked and suggested', () => {
  const taken = new Set(['ada.lovelace']);
  const isTaken = (h: string) => taken.has(h);
  assert.equal(normalizeHandle(' @Ada '), 'ada');
  assert.equal(handleProblem('ada', isTaken), null);
  assert.match(handleProblem('ad', isTaken)!, /3 to 30/);
  assert.match(handleProblem('.ada', isTaken)!, /3 to 30/);
  assert.match(handleProblem('a..b', isTaken)!, /3 to 30/);
  assert.match(handleProblem('admin', isTaken)!, /reserved/);
  assert.match(handleProblem('ada.lovelace', isTaken)!, /taken/);
  assert.equal(suggestHandle('Ada Lovelace', null, isTaken), 'ada.lovelace2');
  assert.equal(suggestHandle('Zoë Ñu', null, isTaken), 'zoe.nu');
  assert.equal(suggestHandle('', 'x.y_z@mail.io', isTaken), 'x.y_z');
  assert.equal(suggestHandle('Al', 'al@mail.io', isTaken), 'al.user');
  assert.equal(handleProblem(suggestHandle('!!!', '', isTaken), isTaken), null);
});

test('the Connections page lists connections, requests both ways and blocks', async () => {
  const { connectionsFor } = await import('./connections.ts');
  const doc = people('ann', 'bob', 'cy', 'dee');
  request(doc, 'bob', 'ann', id(), 1);
  request(doc, 'ann', 'cy', id(), 2);
  request(doc, 'dee', 'ann', id(), 3);
  answer(doc, 'ann', between(doc, 'ann', 'dee')!.id, true, 4);
  setBlock(doc, 'ann', 'bob', true, 5);
  request(doc, 'cy', 'dee', id(), 6);
  const s = connectionsFor(doc, 'ann');
  assert.deepEqual(s.connected.map((p) => p.id), ['dee']);
  assert.deepEqual(s.incoming.map((r) => r.person.id), []);
  assert.deepEqual(s.outgoing.map((r) => r.person.id), ['cy']);
  assert.deepEqual(s.blocked.map((p) => p.id), ['bob']);
  assert.equal(s.me.handle, 'ann');
  assert.equal(JSON.stringify(s).includes('@x.io'), false);
});

test('group DMs: the starter must be connected to everyone; blocks and barriers anywhere in the group refuse it', () => {
  const doc = people('ann', 'bob', 'cat', 'dan');
  const link = (a: string, b: string) => { request(doc, a, b, id(), 1); answer(doc, b, between(doc, a, b)!.id, true, 2); };
  link('ann', 'bob');
  link('ann', 'cat');
  const none = () => false;
  const open = { creating: true, canDM: true, barred: none };
  assert.equal(mayGroupDM(doc, 'ann', ['ann', 'bob'], open).ok, false, 'two people is a plain DM');
  assert.equal(mayGroupDM(doc, 'ann', ['ann', 'bob'], { ...open, creating: false }).ok, true, 'a group someone left keeps working');
  assert.equal(mayGroupDM(doc, 'ann', ['ann', 'bob', 'cat'], open).ok, true, 'bob and cat need not know each other');
  assert.equal(mayGroupDM(doc, 'ann', ['ann', 'bob', 'dan'], open).ok, false, 'ann is not connected to dan');
  assert.equal(mayGroupDM(doc, 'bob', ['ann', 'bob', 'cat'], open).ok, false, 'bob is not connected to cat, so he cannot start it');
  assert.equal(mayGroupDM(doc, 'bob', ['ann', 'bob', 'cat'], { ...open, creating: false }).ok, true, 'but he can post once it exists');
  assert.equal(mayGroupDM(doc, 'ann', ['ann', 'bob', 'cat'], { ...open, canDM: false }).ok, false);
  assert.equal(mayGroupDM(doc, 'ann', ['ann', 'bob', 'cat'], { ...open, barred: (a, b) => a === 'bob' && b === 'cat' }).ok, false);
  setBlock(doc, 'cat', 'bob', true, 3);
  assert.equal(mayGroupDM(doc, 'ann', ['ann', 'bob', 'cat'], open).ok, false);
  assert.equal(mayGroupDM(doc, 'ann', ['ann', 'b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7', 'b8'], open).ok, false, 'too many');
});

test('teammates DM without asking first; a block, a barrier or a role still stops it', () => {
  const doc = emptyPeople();
  const team = { bot: 'relaybot', canDM: true, barred: false, teammates: true };
  assert.ok(mayDM(doc, 'ann', 'bob', team).ok);
  assert.equal(mayDM(doc, 'ann', 'bob', { ...team, barred: true }).ok, false);
  assert.equal(mayDM(doc, 'ann', 'bob', { ...team, canDM: false }).ok, false);
  setBlock(doc, 'bob', 'ann', true, 1);
  assert.equal(mayDM(doc, 'ann', 'bob', team).ok, false);
});
