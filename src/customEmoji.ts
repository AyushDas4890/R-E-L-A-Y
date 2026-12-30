// A workspace's own emoji: written as :name:, in messages and as a reaction.
export interface CustomEmoji { name: string; url: string; by: string; at: number }
export const MAX_EMOJI = 500;
export const MAX_EMOJI_BYTES = 256 * 1024;
export const EMOJI_TYPES = ['image/png', 'image/gif', 'image/webp', 'image/jpeg'];
export const emojiName = (raw: unknown): string => (typeof raw === 'string' ? raw.trim().toLowerCase().replace(/^:|:$/g, '').replace(/[\s-]+/g, '_').replace(/[^a-z0-9_+]/g, '').slice(0, 32) : '');
/** The name in a reaction that is written as :name:, or null for an ordinary emoji. */
export const customName = (reaction: string): string | null => /^:([a-z0-9_+]{2,32}):$/.exec(reaction)?.[1] ?? null;

// The open workspace's emoji by name, for drawing them inside text (set by App whenever they change).
let urls = new Map<string, string>();
export const setEmojiUrls = (list: CustomEmoji[]): void => { urls = new Map(list.map((e) => [e.name, e.url])); };
export const emojiUrl = (name: string): string | undefined => urls.get(name);
