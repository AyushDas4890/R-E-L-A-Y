import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clampVolume, playback, readVoices, volumeLabel, writeVoices } from './huddleVolume.ts';

test('volume stays between 0 and 200%', () => {
  assert.equal(clampVolume(-1), 0);
  assert.equal(clampVolume(3), 2);
  assert.equal(clampVolume(1.234), 1.23);
  assert.equal(clampVolume('x'), 1);
  assert.equal(clampVolume(Number.NaN), 1);
});

test('up to 100% the element plays it; above, a gain node boosts it', () => {
  assert.deepEqual(playback({ volume: 0.5, muted: false }, false), { elementVolume: 0.5, elementMuted: false, gain: null });
  assert.deepEqual(playback({ volume: 1, muted: false }, false), { elementVolume: 1, elementMuted: false, gain: null });
  assert.deepEqual(playback({ volume: 1.5, muted: false }, false), { elementVolume: 1, elementMuted: true, gain: 1.5 });
});

test('mute for me, deafen and zero volume all silence the person', () => {
  assert.equal(playback({ volume: 1.5, muted: true }, false).elementMuted, true);
  assert.equal(playback({ volume: 1.5, muted: true }, false).gain, null);
  assert.equal(playback({ volume: 1, muted: false }, true).elementMuted, true);
  assert.equal(playback({ volume: 0, muted: false }, false).elementMuted, true);
});

test('labels read as percentages', () => {
  assert.equal(volumeLabel(1.5), '150%');
  assert.equal(volumeLabel(0), '0%');
});

test('saved settings survive a round trip and drop defaults and junk', () => {
  const raw = writeVoices({ a: { volume: 1.5, muted: false }, b: { volume: 1, muted: false }, c: { volume: 1, muted: true } });
  assert.deepEqual(JSON.parse(raw), { a: { volume: 1.5, muted: false }, c: { volume: 1, muted: true } });
  assert.deepEqual({ ...readVoices(raw) }, { a: { volume: 1.5, muted: false }, c: { volume: 1, muted: true } });
  assert.deepEqual({ ...readVoices('not json') }, {});
  assert.deepEqual({ ...readVoices('[1]') }, {});
  assert.deepEqual({ ...readVoices('{"__proto__":{"volume":9}}') }, {});
});
