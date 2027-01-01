/** A channel's name as it is stored: lower case, words joined by dashes. Empty when nothing usable is left. */
export const channelSlug = (name: string): string => name.toLowerCase().replace(/[^a-z0-9-_]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
