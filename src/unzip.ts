// Opens a zip in the browser without a library: the list of files at its end, and each file unpacked with the
// browser's own DecompressionStream.
export interface ZipFile { name: string; text: () => string }
// A small zip can unpack to something enormous; stop before the tab runs out of memory.
const MAX_UNPACKED = 400 * 1024 * 1024;

export async function unzip(data: ArrayBuffer, wanted: (name: string) => boolean = () => true): Promise<ZipFile[]> {
  const view = new DataView(data);
  const bytes = new Uint8Array(data);
  // The end record is at most 64 kB (its comment) from the end.
  let end = data.byteLength - 22;
  while (end >= 0 && end > data.byteLength - 22 - 65_536 && view.getUint32(end, true) !== 0x06054b50) end -= 1;
  if (end < 0 || view.getUint32(end, true) !== 0x06054b50) throw new Error('That file isn’t a zip.');
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  if (count === 0xffff || at === 0xffffffff) throw new Error('That zip is too large to open here.');
  const out: ZipFile[] = [];
  let total = 0;
  for (let i = 0; i < count; i += 1) {
    if (at + 46 > data.byteLength || view.getUint32(at, true) !== 0x02014b50) throw new Error('That zip is damaged.');
    const flags = view.getUint16(at + 8, true), method = view.getUint16(at + 10, true);
    const packed = view.getUint32(at + 20, true), size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true), extra = view.getUint16(at + 30, true), comment = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    at += 46 + nameLength + extra + comment;
    if (name.endsWith('/') || !wanted(name)) continue;
    if (flags & 1) throw new Error('That zip has a password. Unlock it first.');
    if ((total += size) > MAX_UNPACKED) throw new Error('That export is too large to open in a browser.');
    if (local + 30 > data.byteLength || view.getUint32(local, true) !== 0x04034b50) throw new Error('That zip is damaged.');
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const body = bytes.subarray(start, start + packed);
    let plain: Uint8Array;
    if (method === 0) plain = body;
    else if (method === 8) plain = await inflate(body, size);
    else throw new Error('That zip is packed in a way this browser can’t open.');
    out.push({ name, text: () => new TextDecoder().decode(plain) });
  }
  return out;
}

// Reads no more than the zip said there would be, so a file that lies about its size can't fill the memory.
async function inflate(body: Uint8Array, size: number): Promise<Uint8Array> {
  const out = new Uint8Array(size);
  let at = 0;
  const reader = new Blob([body as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (at + value.length > size) throw new Error('That zip is damaged.');
    out.set(value, at);
    at += value.length;
  }
  if (at !== size) throw new Error('That zip is damaged.');
  return out;
}
