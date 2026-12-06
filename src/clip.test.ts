import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CLIP_AUDIO_BITS, CLIP_LIMIT_BYTES, CLIP_MAX_SECONDS, CLIP_STOP_BYTES, SCREEN_VIDEO_BITS, baseType, clipClock, clipName, clipStopReason, pickClipType } from './clip.ts';

test('a 30-second screen clip at the recording bitrate fits the 4 MB file limit', () => {
  const bytes = ((SCREEN_VIDEO_BITS + CLIP_AUDIO_BITS) / 8) * 30;
  assert.ok(bytes < CLIP_STOP_BYTES, `${bytes} bytes`);
  assert.ok(CLIP_STOP_BYTES < CLIP_LIMIT_BYTES);
});

test('the recorder type is the first one the browser supports', () => {
  assert.equal(pickClipType('screen', (t) => t === 'video/webm;codecs=vp8,opus' || t === 'video/webm'), 'video/webm;codecs=vp8,opus');
  assert.equal(pickClipType('screen', (t) => t === 'video/mp4'), 'video/mp4');
  assert.equal(pickClipType('audio', (t) => t === 'audio/mp4'), 'audio/mp4');
  assert.equal(pickClipType('screen', () => false), '');
});

test('saved clips drop codec parameters, whose commas break data URLs', () => {
  assert.equal(baseType('video/webm;codecs=vp8,opus', 'screen'), 'video/webm');
  assert.equal(baseType('', 'screen'), 'video/webm');
  assert.equal(baseType('', 'audio'), 'audio/webm');
  assert.equal(baseType('Video/MP4', 'screen'), 'video/mp4');
});

test('clip names carry an extension matching the container', () => {
  assert.equal(clipName('screen', 'video/webm', 5), 'screen-clip-5.webm');
  assert.equal(clipName('screen', 'video/mp4', 5), 'screen-clip-5.mp4');
  assert.equal(clipName('audio', 'audio/ogg', 5), 'audio-clip-5.ogg');
});

test('the timer reads minutes and seconds', () => {
  assert.equal(clipClock(0), '0:00');
  assert.equal(clipClock(7.9), '0:07');
  assert.equal(clipClock(90), '1:30');
  assert.equal(clipClock(-3), '0:00');
});

test('recording stops by itself near the size limit or at the time limit', () => {
  assert.equal(clipStopReason(100, 10), '');
  assert.equal(clipStopReason(CLIP_STOP_BYTES, 10), 'size');
  assert.equal(clipStopReason(100, CLIP_MAX_SECONDS), 'time');
});
