// File storage. With Supabase configured, uploads go to a Storage bucket under unguessable paths and messages
// keep only the storage address; people get links that end instead (see links.ts), so the bucket can and should
// be private. Without Supabase, files stay inline as data URLs.
import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { PROFILE_LIMITS } from '../src/profile.ts';
import type { FileAttachment } from '../src/types.ts';

export const BUCKET = 'relay-files';

export interface FileStore {
  // Returns the attachment with `url` set and `dataUrl` dropped, or unchanged when there is nothing to store.
  offload(file: FileAttachment): Promise<FileAttachment>;
  read(file: FileAttachment): Promise<Buffer>;
  // An address that opens a stored file for a while, or null when there is no such file.
  open(path: string): Promise<string | null>;
  // Whether anyone who knows a file's storage address can read it without us. Undefined when that can't be told.
  exposed(): Promise<boolean | undefined>;
}

export function decodeDataUrl(dataUrl: string): Buffer {
  return Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
}

// Keeps a readable, path-safe tail of the original name after the random prefix.
export function storagePath(name: string, id: string = randomUUID()): string {
  const safe = name.replace(/[^\w.-]+/g, '_').slice(-80) || 'file';
  return `${id}/${safe}`;
}

// Storage serves an upload with the type it was stored with. A page stored as a page would run its own
// scripts for whoever opens the link, so those are stored as plain text.
export const storedType = (type: string): string => {
  const t = type.split(';')[0].trim().toLowerCase();
  if (!/^[\w.+-]+\/[\w.+-]+$/.test(t)) return 'application/octet-stream';
  return /html|xml|xsl|javascript|ecmascript/.test(t) && t !== 'image/svg+xml' && !/^application\/vnd\.(openxmlformats|oasis|ms-)/.test(t) ? 'text/plain' : t;
};

const MAX_FILE_BYTES = 10 * 1024 * 1024;

// Rebuilds an attachment from what a client sent. Parameters may hold commas (`codecs=vp8,opus` from a recorder). Only an inline data URL is accepted: a
// client-supplied `url` could point the server (file summaries) or other members' browsers
// (javascript: links) anywhere, so it is dropped. Returns null when nothing usable is left.
export function cleanUpload(raw: unknown): FileAttachment | null {
  if (!raw || typeof raw !== 'object') return null;
  const f = raw as Record<string, unknown>;
  if (typeof f.dataUrl !== 'string' || !/^data:[\w.+-]+\/[\w.+-]+(;[\w=.+,-]+)*;base64,/i.test(f.dataUrl)) return null;
  const size = Buffer.byteLength(f.dataUrl.slice(f.dataUrl.indexOf(',') + 1), 'base64');
  if (size > MAX_FILE_BYTES) return null;
  const type = typeof f.type === 'string' ? f.type.slice(0, 100) : '';
  return { name: String(f.name ?? 'file').slice(0, 200) || 'file', type, size, dataUrl: f.dataUrl };
}

// A banner or photo for a profile: a picture browsers can only show, never run (so no SVG), under a plain name.
export function cleanPicture(raw: unknown, name: string): FileAttachment | null {
  const file = cleanUpload(raw);
  const kind = /^data:image\/(png|jpeg|webp);base64,/i.exec(file?.dataUrl ?? '')?.[1].toLowerCase();
  return file && kind && file.size > 0 && file.size <= PROFILE_LIMITS.pictureBytes ? { ...file, type: `image/${kind}`, name: `${name}.${kind === 'jpeg' ? 'jpg' : kind}` } : null;
}

export const inlineFiles: FileStore = {
  async offload(file) {
    return file;
  },
  async read(file) {
    if (file.dataUrl) return decodeDataUrl(file.dataUrl);
    throw new Error(`${file.name} has no inline data`);
  },
  open: async () => null,
  exposed: async () => false,
};

// Long enough to play or seek through a long recording. The same address is handed out for most of that time,
// so browsers load a file once.
const OPEN_SECONDS = 2 * 60 * 60;
export const REUSE_MS = 60 * 60_000;

export function createSupabaseFiles(client: SupabaseClient): FileStore {
  const opened = new Map<string, { at: number; url: string }>();
  return {
    async offload(file) {
      if (!file.dataUrl || file.url) return file;
      const path = storagePath(file.name);
      const { error } = await client.storage
        .from(BUCKET)
        .upload(path, decodeDataUrl(file.dataUrl), { contentType: storedType(file.type) });
      if (error) throw new Error(`upload ${file.name} failed: ${error.message}`);
      const { data } = client.storage.from(BUCKET).getPublicUrl(path);
      return { name: file.name, type: file.type, size: file.size, url: data.publicUrl };
    },
    async read(file) {
      if (file.dataUrl) return decodeDataUrl(file.dataUrl);
      // Only fetch from our own bucket, never an arbitrary address stored in a message.
      const base = client.storage.from(BUCKET).getPublicUrl('').data.publicUrl;
      if (!file.url?.startsWith(base)) throw new Error(`${file.name} is not in storage`);
      const { data, error } = await client.storage.from(BUCKET).download(decodeURIComponent(file.url.slice(base.length).replace(/^\//, '')));
      if (error) throw new Error(`read ${file.name} failed: ${error.message}`);
      return Buffer.from(await data.arrayBuffer());
    },
    async open(path) {
      const hit = opened.get(path);
      if (hit && Date.now() - hit.at < REUSE_MS) return hit.url;
      const { data, error } = await client.storage.from(BUCKET).createSignedUrl(path, OPEN_SECONDS);
      if (error) return null;
      if (opened.size > 5000) opened.clear();
      opened.set(path, { at: Date.now(), url: data.signedUrl });
      return data.signedUrl;
    },
    async exposed() {
      const { data } = await client.storage.getBucket(BUCKET);
      return data?.public;
    },
  };
}

export function createFiles(): FileStore {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return inlineFiles;
  return createSupabaseFiles(createClient(url, key, { auth: { persistSession: false } }));
}
