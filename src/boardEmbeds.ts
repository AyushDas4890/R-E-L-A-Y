// Links that can play inside a whiteboard card. Only these sites may be framed (`frame-src` in server/headers.ts and
// vercel.json), and only once someone presses play: until then the other site doesn't learn who is reading.
export const EMBED_HOSTS = ['https://www.youtube-nocookie.com', 'https://player.vimeo.com', 'https://www.loom.com', 'https://embed.figma.com'] as const;

export interface Embed { name: string; src: string }

export function embedFor(link: string | undefined): Embed | null {
  let u: URL;
  try {
    u = new URL(link ?? '');
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const host = u.hostname.toLowerCase().replace(/^(www|m)\./, '');
  const path = u.pathname;
  if (host === 'youtube.com' || host === 'youtu.be') {
    const id = host === 'youtu.be' ? path.slice(1) : path === '/watch' ? u.searchParams.get('v') ?? '' : /^\/(?:shorts|embed|live)\/([\w-]+)/.exec(path)?.[1] ?? '';
    return /^[\w-]{11}$/.test(id) ? { name: 'YouTube', src: `${EMBED_HOSTS[0]}/embed/${id}` } : null;
  }
  if (host === 'vimeo.com') {
    const id = /^\/(\d{5,12})(?:\/|$)/.exec(path)?.[1];
    return id ? { name: 'Vimeo', src: `${EMBED_HOSTS[1]}/video/${id}` } : null;
  }
  if (host === 'loom.com') {
    const id = /^\/(?:share|embed)\/([0-9a-f]{32})/.exec(path)?.[1];
    return id ? { name: 'Loom', src: `${EMBED_HOSTS[2]}/embed/${id}` } : null;
  }
  if (host === 'figma.com') {
    const m = /^\/(design|file|board|proto|slides)\/([A-Za-z0-9]{10,40})/.exec(path);
    if (!m) return null;
    const node = u.searchParams.get('node-id');
    return { name: 'Figma', src: `${EMBED_HOSTS[3]}/${m[1] === 'file' ? 'design' : m[1]}/${m[2]}?embed-host=relay${node && /^[\d:-]{1,40}$/.test(node) ? `&node-id=${encodeURIComponent(node)}` : ''}` };
  }
  return null;
}

// What people typed or pasted, when it is one link and nothing else.
export function oneLink(text: string): string | null {
  const t = text.trim();
  if (!/^https?:\/\/\S+$/i.test(t) || t.length > 2000) return null;
  try {
    return new URL(t).href;
  } catch {
    return null;
  }
}

export const siteOf = (link: string): string => {
  try {
    return new URL(link).hostname.replace(/^www\./, '');
  } catch {
    return link;
  }
};
