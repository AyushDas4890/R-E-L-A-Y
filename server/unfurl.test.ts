import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firstUrl, isPrivateAddress, parsePreview, unfurl } from './unfurl.ts';
import { storagePath } from './files.ts';

test('firstUrl finds the first link and trims trailing punctuation', () => {
  assert.equal(firstUrl('see https://example.com/a. and http://b.org'), 'https://example.com/a');
  assert.equal(firstUrl('no links here'), null);
});

test('isPrivateAddress blocks loopback, private and link-local ranges', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '::1', 'fd00::1', '::ffff:10.0.0.1']) {
    assert.equal(isPrivateAddress(ip), true, ip);
  }
  for (const ip of ['8.8.8.8', '172.32.0.1', '2606:4700::1111']) assert.equal(isPrivateAddress(ip), false, ip);
});

test('isPrivateAddress sees through IPv6 spellings of private IPv4 addresses', () => {
  for (const ip of ['::ffff:7f00:1', '::ffff:a9fe:a9fe', '::127.0.0.1', '64:ff9b::a00:1', '2002:7f00:1::', '0:0:0:0:0:0:0:1', 'fe80::1%eth0', '224.0.0.1', 'garbage']) {
    assert.equal(isPrivateAddress(ip), true, ip);
  }
  assert.equal(isPrivateAddress('::ffff:808:808'), false);
});

test('parsePreview drops non-http preview images', () => {
  assert.equal(parsePreview('<title>t</title><meta property="og:image" content="javascript:alert(1)">', 'https://x.io')?.image, undefined);
});

test('parsePreview prefers Open Graph tags and resolves relative images', () => {
  const html = `<head><title>Fallback</title>
    <meta property="og:title" content="Hello &amp; welcome">
    <meta property="og:description" content="A page">
    <meta property="og:image" content="/img.png"></head>`;
  assert.deepEqual(parsePreview(html, 'https://www.example.com/post'), {
    url: 'https://www.example.com/post',
    title: 'Hello & welcome',
    description: 'A page',
    image: 'https://www.example.com/img.png',
    site: 'example.com',
  });
});

test('parsePreview falls back to <title> and returns null without one', () => {
  assert.equal(parsePreview('<title>Just a title</title>', 'https://x.io')?.title, 'Just a title');
  assert.equal(parsePreview('<p>nothing</p>', 'https://x.io'), null);
});

test('storagePath keeps a safe tail of the name under a random folder', () => {
  assert.equal(storagePath('my report (final).pdf', 'abc'), 'abc/my_report_final_.pdf');
});

test('parsePreview reads a hostile page in one quick pass', () => {
  const started = performance.now();
  const size = 512 * 1024;
  for (const unit of ['<meta ', '<meta property="og:title"', '<meta a', '<title', '<title ', '<title>', '<meta property=\'', '<meta content="', '<meta x=', '<meta/']) {
    parsePreview(unit.repeat(Math.ceil(size / unit.length)), 'https://x.io');
    parsePreview(`${unit}${' '.repeat(size)}`, 'https://x.io');
    parsePreview(`${unit}${'a'.repeat(size)}`, 'https://x.io');
  }
  assert.ok(performance.now() - started < 2000, `${performance.now() - started} ms`);
});

test('parsePreview keeps quotes and angle brackets inside an attribute', () => {
  const p = parsePreview(`<META content="It's 2 > 1" property="og:title"><meta name='description' content='Say "hi"'/>`, 'https://x.io');
  assert.equal(p?.title, "It's 2 > 1");
  assert.equal(p?.description, 'Say "hi"');
});

test('firstUrl ignores absurdly long links', () => {
  assert.equal(firstUrl(`http://a${'.'.repeat(7000)}x`), null);
});

test('unfurl refuses odd ports, passwords and private addresses without connecting', async () => {
  for (const url of ['https://example.com:8443/', 'http://example.com:22/', 'https://user:pw@example.com/', 'http://127.0.0.1/', 'http://[::1]/', 'ftp://example.com/']) {
    assert.equal(await unfurl(url), null, url);
  }
});
