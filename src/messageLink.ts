// Links to one message: https://<relay>/?ws=<workspace>&m=<message>. They say nothing about the message itself, and
// open it only for someone who can already see it (server/chatRuntime.ts).
const ID = /^[0-9a-f-]{36}$/;

export const messageLink = (origin: string, workspaceId: string, id: string): string => `${origin}/?ws=${encodeURIComponent(workspaceId)}&m=${id}`;

/** The message a link points at, when it is one of ours. */
export function messageLinkId(url: string, origin: string): string | null {
  try {
    const u = new URL(url.replace(/[.,;:!?)]+$/, ''));
    const id = u.searchParams.get('m') ?? '';
    return u.origin === origin && u.pathname === '/' && ID.test(id) ? id : null;
  } catch {
    return null;
  }
}

/** The first message linked in a text, for the preview under it. */
export function linkedMessage(text: string, origin: string): string | null {
  for (const url of text.match(/https?:\/\/[^\s<]+/g) ?? []) {
    const id = messageLinkId(url, origin);
    if (id) return id;
  }
  return null;
}
