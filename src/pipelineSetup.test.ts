import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Pipeline } from './pipelines.ts';
import { canSave, memberCount, onTeam, setupProblems, teamChoices, teamLabel, teamMembers, type SetupDraft, type TeamCtx } from './pipelineSetup.ts';
import type { Teamspace, User } from './types.ts';

const user = (id: string, over: Partial<User> = {}) => ({ id, name: id, role: 'member', ...over }) as User;
const space = (id: string, name: string, kind: Teamspace['kind'], members: string[] = []): Teamspace => ({ id, name, icon: '', description: '', kind, members: Object.fromEntries(members.map((m) => [m, 'member' as const])) });
const ctx: TeamCtx = {
  users: {
    ann: user('ann'), bo: user('bo'), gus: user('gus', { role: 'guest' }), old: user('old', { inactive: true }), bot: user('bot', { bot: true }), owner: user('owner', { role: 'owner' }),
  },
  groups: [
    { id: 'design', handle: 'design', name: 'Design', members: ['ann', 'old', 'bot', 'gone'] },
    { id: 'legal', handle: 'legal', name: 'Legal', members: ['old'] },
  ],
  teamspaces: [space('general', 'Company', 'default'), space('build', 'Build', 'open', ['bo', 'gus', 'old'])],
};

test('member counts leave out inactive people, bots and (for Everyone) guests', () => {
  assert.deepEqual(teamMembers({ kind: 'group', id: 'design' }, ctx), ['ann']);
  assert.equal(memberCount({ kind: 'space', id: 'build' }, ctx), 2, 'a guest who joined a space is on it');
  assert.equal(memberCount({ kind: 'space', id: 'general' }, ctx), 3, 'ann, bo and the owner');
  assert.equal(memberCount({ kind: 'group', id: 'nope' }, ctx), 0);
  assert.equal(onTeam(ctx)('bo', { kind: 'space', id: 'build' }), true);
  assert.equal(onTeam(ctx)('old', { kind: 'group', id: 'design' }), false);
  assert.equal(teamLabel({ kind: 'space', id: 'general' }, ctx), 'Everyone');
  assert.deepEqual(teamChoices(ctx), [
    { type: 'section', title: 'Groups: people picked by an admin', options: [{ value: 'group:design', label: 'Design · 1 person' }, { value: 'group:legal', label: 'Legal · 0 people' }] },
    { type: 'section', title: 'Spaces: everyone in the space', options: [{ value: 'space:build', label: 'Build · 2 people' }] },
    { value: 'space:general', label: 'Everyone in the workspace (3 people)' },
  ]);
});

test('a draft with no team or an empty team can’t be saved', () => {
  const draft: SetupDraft = { stages: [{ name: 'Design', team: 'group:design' }, { name: 'Review', team: null }, { name: '', team: { kind: 'group', id: 'legal' } }, { name: 'Gone', team: 'group:nope' }] };
  const out = setupProblems(draft, ctx);
  assert.deepEqual(out.filter((x) => x.level === 'blocking').map((x) => [x.stage, x.text]), [
    [1, 'Pick a team for Review.'],
    [2, 'Legal has no active members. Nobody could accept work in Stage 3.'],
    [3, 'Pick a team for Gone.'],
  ]);
  assert.equal(canSave(out, true), false);
});

test('every stage owned by everyone needs a tick; sharing or Everyone stages are warnings', () => {
  const all = setupProblems({ stages: [{ name: 'Intake', team: 'space:general' }, { name: 'Done', team: 'space:general' }] }, ctx);
  assert.deepEqual(all.map((x) => [x.level, x.code]), [['tick', 'allEveryone']]);
  assert.equal(all[0].text, 'Every stage belongs to everyone, so every member will see \'your turn\' on every stage.');
  assert.equal(canSave(all, false), false);
  assert.equal(canSave(all, true), true);

  const mixed = setupProblems({ stages: [{ name: 'Design', team: 'group:design' }, { name: 'Specs', team: 'group:design' }, { name: 'Ship', team: 'space:general' }] }, ctx);
  assert.deepEqual(mixed.map((x) => [x.level, x.code, x.stage]), [['advisory', 'sameTeamNext', 0], ['advisory', 'everyoneStage', 2]]);
  assert.equal(mixed[0].text, 'Design also owns the next stage, so they\'d hand off to themselves. Merge the stages, or pick another team.');
  assert.equal(mixed[1].text, 'Everyone in the workspace can work on Ship. A stage usually belongs to one team.');
  assert.equal(canSave(mixed, false), true, 'warnings don’t stop a save');
});

test('live pipelines report stages nobody can accept work into', () => {
  const p = (id: string, archived = false): Pipeline => ({
    id, name: id, description: '', createdBy: 'boss', createdAt: 0, archived,
    stages: [
      { id: 'a', name: 'Draft', team: { kind: 'group', id: 'design' }, checklist: [] },
      { id: 'b', name: 'Contract review', team: { kind: 'group', id: 'legal' }, checklist: [] },
      { id: 'c', name: 'Sign', team: { kind: 'group', id: 'deleted' }, checklist: [] },
      { id: 'd', name: 'File', team: { kind: 'space', id: 'hidden' }, checklist: [] },
    ],
  });
  const out = setupProblems([p('deals'), p('old', true)], ctx);
  assert.deepEqual(out.map((x) => [x.pipeline.id, x.stage.id, x.code, x.text]), [
    ['deals', 'b', 'emptyTeam', 'Legal has no active members, so nobody can accept work in Contract review.'],
    ['deals', 'c', 'goneTeam', 'The team for Sign no longer exists, so nobody can accept work in it.'],
  ]);
});
