import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchTeam, PIPELINE_TEMPLATES, templateStages } from './pipelineTemplates.ts';

const options = [
  { value: 'space:general', label: 'Company (space)' },
  { value: 'space:design', label: 'Design (space)' },
  { value: 'group:eng', label: 'Engineering team (group)' },
  { value: 'group:devops', label: 'DevOps (group)' },
  { value: 'space:mkt', label: 'Marketing (space)' },
];

test('each stage goes to the team named like it, and an unmatched stage gets no team', () => {
  const content = PIPELINE_TEMPLATES.find((t) => t.id === 'content')!;
  assert.deepEqual(templateStages(content, options).map((s) => s.team), ['space:mkt', 'space:mkt', '', 'space:mkt']);
  // Whole words only: "ops" doesn't pick DevOps.
  assert.equal(matchTeam({ name: 'Setup', checklist: [], team: ['ops'] }, options), '');
  assert.equal(matchTeam({ name: 'X', checklist: [] }, []), '');
});

test('every template is a valid pipeline: 2 to 12 named stages', () => {
  for (const t of PIPELINE_TEMPLATES) {
    assert.ok(t.stages.length >= 2 && t.stages.length <= 12, t.id);
    assert.ok(t.stages.every((s) => s.name.trim()), t.id);
  }
});

test('the redesigned set-up asks for a team when no name matches, instead of guessing', () => {
  const product = PIPELINE_TEMPLATES.find((t) => t.id === 'product')!;
  assert.equal(matchTeam({ name: 'Setup', checklist: [], team: ['ops'] }, options), '');
  assert.equal(matchTeam(product.stages[0], options), 'space:design');
  assert.deepEqual(templateStages(product, options).map((s) => [s.team, s.matched]), [['space:design', true], ['group:eng', true], ['', false], ['', false]]);
  assert.deepEqual(templateStages(product, options)[0].checklist, ['Specs written', 'Design reviewed'], 'one check per entry');
});

test('every template says in one line why you would pick it', () => {
  for (const t of PIPELINE_TEMPLATES) assert.ok(t.why.trim().endsWith('.'), t.id);
});
