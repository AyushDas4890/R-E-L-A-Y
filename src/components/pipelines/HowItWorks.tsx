// How it works (docs/specs/2026-12-pipelines-redesign.md, section 3.6): a walkthrough generated from the picked
// pipeline. Its stages in order with their teams and checklists, what each button does, more you can do, who can
// see it, and how fast work moves (flowOf, unchanged). It replaces the old help strip and the Stats toggle.
import type { CSSProperties } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { StackItem } from '@astryxdesign/core/Stack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Link } from '@astryxdesign/core/Link';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { Card } from '@astryxdesign/core/Card';
import { List, ListItem } from '@astryxdesign/core/List';
import { Collapsible } from '@astryxdesign/core/Collapsible';
import { Stepper, Step } from '@astryxdesign/core/Stepper';
import type { Pipeline, Stage } from '../../pipelines.ts';
import { durationText, flowOf, type StageFlow } from '../../pipelineView.ts';
import { memberCount, peopleText } from '../../pipelineSetup.ts';
import { hueClass, teamNoun, type HowItWorksProps, type PipelineCtx } from './types.ts';
import { dataFlag, StageDisc } from './StageMarks.tsx';

// The model sentence (section 2). It also appears in the empty states.
export const MODEL_SENTENCE = 'A pipeline is a line of teams. An item is one piece of work moving down the line. Each stage belongs to one team: the team ticks its checklist, then hands the item off to the next team, who accepts it or sends it back.';

// "Design", "Design and Build", "Design, Build and QA".
const andList = (xs: string[]): string => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

// The five verbs a team uses, plus Finish, each in one sentence.
const BUTTONS: { verb: string; text: string }[] = [
  { verb: 'Hand off', text: 'Asks the next team to accept it. You can take it back until they do.' },
  { verb: 'Accept', text: 'Your team takes it on and gets this stage\'s checklist.' },
  { verb: 'Send back', text: 'Returns it to the team that sent it, with what\'s missing.' },
  { verb: 'Take back', text: 'Cancels a handoff that hasn\'t been accepted yet.' },
  { verb: 'Mark blocked', text: 'Marks it as stuck on something outside the team, with a reason.' },
  { verb: 'Finish', text: 'Ends the last stage and moves it to Done.' },
];

// The step title: "Design · Design team (6 people)". The default space reads "Everyone (42 people)".
function stageTitle(ctx: PipelineCtx, stage: Stage): string {
  const people = peopleText(memberCount(stage.team, ctx.snap));
  return `${stage.name} · ${teamNoun(ctx, stage.team)} (${people})`;
}

// The sentences under one stage of the walkthrough. Shared wording with set-up's Check step.
export function stageSentences(ctx: PipelineCtx, p: Pipeline, index: number): string[] {
  const stage = p.stages[index];
  const team = ctx.teamLabel(stage.team);
  const next = p.stages[index + 1];
  const checks = stage.checklist.filter((c) => c.trim());
  return [
    checks.length ? `Checklist: ${checks.join(', ')}` : `No checklist: ${team} can hand it off as soon as they accept it.`,
    next
      ? `Then ${team} hands it to ${next.name}. ${ctx.teamLabel(next.team)} accepts it, or sends it back with a reason.`
      : `${team} finishes it and it moves to Done.`,
  ];
}

// "Who can see this pipeline: everyone in Design, Build and QA, plus people who manage pipelines."
function whoSees(ctx: PipelineCtx, p: Pipeline): string {
  if (p.stages.some((s) => ctx.isEveryone(s.team))) return 'Who can see this pipeline: everyone in the workspace except guests, plus people who manage pipelines.';
  const teams = [...new Set(p.stages.map((s) => ctx.teamLabel(s.team)))];
  return `Who can see this pipeline: everyone in ${andList(teams)}, plus people who manage pipelines.`;
}

// "Ana Ruiz and Ben Ode manage pipelines and can move an item to any stage, with a reason. It's saved in the audit log."
function managersText(ctx: PipelineCtx): string {
  const tail = 'can move an item to any stage, with a reason. It\'s saved in the audit log.';
  const names = ctx.managers.map((m) => m.name);
  if (!names.length) return `People who manage pipelines ${tail}`;
  return `${andList(names)} ${names.length === 1 ? 'manages' : 'manage'} pipelines and ${tail}`;
}

// "Design · 4 here now · usually 2 days here · 1 day to be accepted · sent back 3 times". Parts with nothing
// measured yet are left out.
function flowRow(f: StageFlow): string {
  return [
    `${f.now} here now`,
    f.stay !== null ? `usually ${durationText(f.stay)} here` : '',
    f.wait !== null ? `${durationText(f.wait)} to be accepted` : '',
    f.sentBack ? `sent back ${f.sentBack} ${f.sentBack === 1 ? 'time' : 'times'}` : '',
  ].filter(Boolean).join(' · ');
}

// "12 items finished. They took 6 days on average. Build holds items longest (3 days)."
function flowSummary(finished: number, cycle: number | null, stages: StageFlow[]): string {
  const parts = [`${finished} ${finished === 1 ? 'item' : 'items'} finished.`];
  if (finished > 0 && cycle !== null) parts.push(`${finished === 1 ? 'It' : 'They'} took ${durationText(cycle)} on average.`);
  const longest = stages.reduce<StageFlow | null>((best, f) => (f.stay !== null && (best === null || f.stay > (best.stay ?? -1)) ? f : best), null);
  if (longest && longest.stay !== null) parts.push(`${longest.stage.name} holds items longest (${durationText(longest.stay)}).`);
  return parts.join(' ');
}

export function HowItWorks({ ctx, pipeline: p, created, onDismissCreated }: HowItWorksProps) {
  const first = p.stages[0];
  const description = p.description.trim();
  const channel = p.channelId ? ctx.snap.channels[p.channelId] : undefined;
  const flow = flowOf(p, ctx.state.items, ctx.now);
  // The longest usual stay, so each stage's bar in "How fast work moves" is a share of it.
  const longest = Math.max(0, ...flow.stages.map((x) => x.stay ?? 0));

  return (
    <VStack gap={5} className="pl-how">
      {created && (
        <Banner
          status="success"
          title={`${p.name} is ready.${first ? ` ${ctx.teamLabel(first.team)} can start adding items.` : ''}`}
          endContent={ctx.canStart(p) ? <Button size="sm" variant="primary" label="Add the first item" onClick={() => { onDismissCreated?.(); ctx.openNewItem({ pipelineId: p.id }); }} /> : undefined}
          isDismissable
          onDismiss={onDismissCreated}
        />
      )}

      <VStack gap={2}>
        <Heading level={2}>{`How ${p.name} works`}</Heading>
        {description && <Text as="p">{description}</Text>}
        {!description && ctx.isManager && (
          <Link onClick={() => ctx.openSetup({ mode: 'edit', pipelineId: p.id, section: 'basics' })}>Add a sentence about what it's for</Link>
        )}
        <Text as="p" type="supporting" size="lg" className="pl-lead">{MODEL_SENTENCE}</Text>
      </VStack>

      {p.stages.length > 0 && (
        <Stepper orientation="vertical" activeStep={-1} label={`Stages of ${p.name}`}>
          {p.stages.map((stage, i) => (
            <Step key={stage.id} step={i} label={stageTitle(ctx, stage)} indicator={<StageDisc index={i} />}>
              <VStack gap={1}>
                {stageSentences(ctx, p, i).map((line) => <Text key={line} as="p" type="supporting">{line}</Text>)}
                {ctx.isManager && (
                  <Link onClick={() => ctx.openSetup({ mode: 'edit', pipelineId: p.id, section: 'stages', stageId: stage.id })}>Edit stage</Link>
                )}
              </VStack>
            </Step>
          ))}
        </Stepper>
      )}
      {p.stages.length > 0 && (
        <HStack gap={2} vAlign="center" className="pl-how-done" aria-hidden>
          <StageDisc index={0} done />
          <Text type="supporting">Done</Text>
        </HStack>
      )}

      <Card>
        <VStack gap={2}>
          <Heading level={3}>What the buttons do</Heading>
          <List hasDividers edge="outset">
            {BUTTONS.map((b) => (
              <ListItem key={b.verb} label={<Text weight="semibold">{b.verb}</Text>} description={<Text type="supporting">{b.text}</Text>} />
            ))}
          </List>
        </VStack>
      </Card>

      <Collapsible trigger="More you can do" defaultIsOpen={false}>
        <VStack gap={2}>
          <Text as="p">Needs first: link items this one depends on. The team is told when they're finished.</Text>
          <Text as="p">Who's on it and due dates: reminders go to that person.</Text>
          <Text as="p">{managersText(ctx)}</Text>
        </VStack>
      </Collapsible>

      <VStack gap={1}>
        <Text as="p">{whoSees(ctx, p)}</Text>
        {p.channelId && (channel
          ? <Text as="p">Updates are posted in <Link type="inherit" onClick={() => ctx.openChannel(channel.id)}>{`#${channel.name}`}</Link></Text>
          : <Text as="p">Updates are posted in a channel you can't see.</Text>)}
      </VStack>

      <Collapsible trigger="How fast work moves (last 30 days)" defaultIsOpen={false}>
        <VStack gap={2}>
          <Text as="p">{flowSummary(flow.finishedLately, flow.cycle, flow.stages)}</Text>
          <List hasDividers>
            {flow.stages.map((f) => {
              const index = p.stages.findIndex((s) => s.id === f.stage.id);
              const share = longest > 0 && f.stay !== null ? Math.min(1, f.stay / longest) : 0;
              const top = longest > 0 && f.stay === longest;
              return (
                <ListItem
                  key={f.stage.id}
                  label={<Text weight="semibold">{f.stage.name}</Text>}
                  description={longest > 0 && f.stay !== null ? (
                    <VStack as="span" gap={1}>
                      <Text type="supporting">{flowRow(f)}</Text>
                      <StackItem as="span" className={`pl-bar ${hueClass(index)}`} aria-hidden>
                        {/* The share is data (0 to 1), not styling: the stylesheet scales the fill by it. */}
                        <StackItem as="span" className="pl-bar__fill" data-top={dataFlag(top)}
                          style={{ '--pl-share': String(share) } as CSSProperties} />
                      </StackItem>
                    </VStack>
                  ) : <Text type="supporting">{flowRow(f)}</Text>}
                />
              );
            })}
          </List>
          <Text as="p" type="supporting" size="sm">Filters don't apply here.</Text>
        </VStack>
      </Collapsible>
    </VStack>
  );
}
