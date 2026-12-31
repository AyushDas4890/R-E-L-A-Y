// One line-icon set for the whole interface: Font Awesome Classic icons with SVG path fallback.
const FA_CLASS_MAP = {
  lock: 'fa-solid fa-lock',
  maximize: 'fa-solid fa-expand',
  minimize: 'fa-solid fa-compress',
  pip: 'fa-solid fa-window-restore',
  headphones: 'fa-solid fa-headphones',
  bellOff: 'fa-solid fa-bell-slash',
  bell: 'fa-solid fa-bell',
  menu: 'fa-solid fa-bars',
  moon: 'fa-solid fa-moon',
  message: 'fa-solid fa-comment',
  bookmark: 'fa-solid fa-bookmark',
  zap: 'fa-solid fa-bolt',
  clock: 'fa-solid fa-clock',
  users: 'fa-solid fa-users',
  gem: 'fa-solid fa-gem',
  settings: 'fa-solid fa-gear',
  plus: 'fa-solid fa-plus',
  close: 'fa-solid fa-xmark',
  building: 'fa-solid fa-building',
  pencil: 'fa-solid fa-pen-to-square',
  star: 'fa-solid fa-star',
  user: 'fa-solid fa-user',
  check: 'fa-solid fa-check',
  image: 'fa-solid fa-image',
  file: 'fa-solid fa-file-lines',
  checkSquare: 'fa-solid fa-square-check',
  square: 'fa-regular fa-square',
  sparkles: 'fa-solid fa-wand-magic-sparkles',
  megaphone: 'fa-solid fa-bullhorn',
  smile: 'fa-solid fa-face-smile',
  mic: 'fa-solid fa-microphone',
  micOff: 'fa-solid fa-microphone-slash',
  video: 'fa-solid fa-video',
  paperclip: 'fa-solid fa-paperclip',
  send: 'fa-solid fa-paper-plane',
  stop: 'fa-solid fa-stop',
  pin: 'fa-solid fa-thumbtack',
  trash: 'fa-solid fa-trash-can',
  flag: 'fa-solid fa-flag',
  monitor: 'fa-solid fa-desktop',
  logout: 'fa-solid fa-arrow-right-from-bracket',
  volumeX: 'fa-solid fa-volume-xmark',
  search: 'fa-solid fa-magnifying-glass',
  command: 'fa-solid fa-keyboard',
  bot: 'fa-solid fa-robot',
  home: 'fa-solid fa-house',
  more: 'fa-solid fa-ellipsis',
  grid: 'fa-solid fa-table-cells-large',
  bolt: 'fa-solid fa-bolt-lightning',
  chevron: 'fa-solid fa-chevron-right',
  inbox: 'fa-solid fa-inbox',
  panelLeft: 'fa-solid fa-table-columns',
  back: 'fa-solid fa-arrow-left',
  database: 'fa-solid fa-database',
  layout: 'fa-solid fa-table',
  calendar: 'fa-solid fa-calendar-days',
  globe: 'fa-solid fa-globe',
  chevronDown: 'fa-solid fa-chevron-down',
  chevronRight: 'fa-solid fa-chevron-right',
  hash: 'fa-solid fa-hashtag',
  folder: 'fa-solid fa-folder',
  panelsTopLeft: 'fa-solid fa-table-columns',
  template: 'fa-solid fa-file-lines',
  chart: 'fa-solid fa-chart-column',
  copy: 'fa-solid fa-copy',
  route: 'fa-solid fa-route',
  volume: 'fa-solid fa-volume-high',
  sitemap: 'fa-solid fa-sitemap',
  shield: 'fa-solid fa-shield-halved',
  sliders: 'fa-solid fa-sliders',
  external: 'fa-solid fa-arrow-up-right-from-square',
  userPlus: 'fa-solid fa-user-plus',
  gavel: 'fa-solid fa-gavel',
  reply: 'fa-solid fa-reply',
  forward: 'fa-solid fa-share',
  at: 'fa-solid fa-at',
  link: 'fa-solid fa-link',
  archive: 'fa-solid fa-box-archive',
  unread: 'fa-solid fa-envelope',
  poll: 'fa-solid fa-square-poll-horizontal',
  shapes: 'fa-solid fa-shapes',
} as const;

const PATHS = {
  lock: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4',
  maximize: 'M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7',
  minimize: 'M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7',
  pip: 'M3 5h18v14H3zM12 12h7v5h-7z',
  headphones: 'M3 14v-2a9 9 0 0 1 18 0v2M3 14h4v6H5a2 2 0 0 1-2-2zM21 14h-4v6h2a2 2 0 0 0 2-2z',
  bellOff: 'M8.7 3A6 6 0 0 1 18 8c0 2.7.6 4.5 1.2 5.6M6.3 6.3C6.1 6.9 6 7.4 6 8c0 7-3 9-3 9h14M10.3 21a2 2 0 0 0 3.4 0M2 2l20 20',
  bell: 'M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a2 2 0 0 0 3.4 0',
  menu: 'M4 6h16M4 12h16M4 18h16',
  moon: 'M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z',
  message: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z',
  bookmark: 'M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z',
  zap: 'M13 2 3 14h9l-1 8 10-12h-9z',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7v5l3 2',
  users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
  gem: 'M6 3h12l4 6-10 13L2 9zM2 9h20M12 22 8 9l4-6 4 6z',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z',
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M18 6 6 18',
  building: 'M4 21V4a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v17M15 9h4a1 1 0 0 1 1 1v11M3 21h18M8 7h3M8 11h3M8 15h3',
  pencil: 'M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z',
  star: 'm12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z',
  user: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z',
  check: 'M20 6 9 17l-5-5',
  image: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM3 16l5-5 5 5 3-3 5 5M15.5 8.5h.01',
  file: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h8',
  checkSquare: 'M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11',
  square: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z',
  sparkles: 'M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z',
  megaphone: 'm3 11 18-5v12L3 14zM11.6 16.8a3 3 0 1 1-5.8-1.6',
  smile: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01',
  mic: 'M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3ZM19 10v2a7 7 0 0 1-14 0v-2M12 19v3',
  micOff: 'M2 2l20 20M9 9v3a3 3 0 0 0 5.1 2.1M15 9.3V5a3 3 0 0 0-5.7-1.3M19 10v2a7 7 0 0 1-.1 1.2M5 10v2a7 7 0 0 0 12 5M12 19v3',
  video: 'm22 8-6 4 6 4zM14 6H4a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2Z',
  paperclip: 'm21.4 11-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5',
  send: 'M22 2 11 13M22 2l-7 20-4-9-9-4z',
  stop: 'M6 6h12v12H6z',
  pin: 'M12 17v5M9 10.8a2 2 0 0 1-1.1 1.8l-1.8.9A2 2 0 0 0 5 15.2V17h14v-1.8a2 2 0 0 0-1.1-1.8l-1.8-.9a2 2 0 0 1-1.1-1.8V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1z',
  trash: 'M3 6h18M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2',
  flag: 'M4 22V4M4 4h14l-2 4 2 4H4',
  monitor: 'M2 4h20v12H2zM8 21h8M12 16v5',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
  volumeX: 'M11 5 6 9H2v6h4l5 4zM22 9l-6 6M16 9l6 6',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16ZM21 21l-4.3-4.3',
  command: 'M15 6a3 3 0 1 1 3 3h-12a3 3 0 1 1 3-3v12a3 3 0 1 1-3-3h12a3 3 0 1 1-3 3z',
  bot: 'M12 8V4H8M4 8h16v12H4zM2 14h2M20 14h2M15 13v2M9 13v2',
  home: 'M3 11 12 3l9 8M5 9.5V21h14V9.5M10 21v-6h4v6',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z',
  bolt: 'M13 2 3 14h9l-1 8 10-12h-9z',
  chevron: 'm9 6 6 6-6 6',
  inbox: 'M22 12h-6l-2 3h-4l-2-3H2M5.5 5.1 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.7 4H7.3a2 2 0 0 0-1.8 1.1Z',
  panelLeft: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM9 3v18',
  back: 'm15 6-6 6 6 6',
  database: 'M12 8c4.4 0 8-1.3 8-3s-3.6-3-8-3-8 1.3-8 3 3.6 3 8 3ZM4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  layout: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM3 9h18M9 21V9',
  calendar: 'M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01M16 18h.01',
  globe: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18',
  chevronDown: 'm6 9 6 6 6-6',
  chevronRight: 'm9 6 6 6-6 6',
  hash: 'M4 9h16M4 15h16M10 3 8 21M16 3l-2 18',
  folder: 'M2 6a2 2 0 0 1 2-2h4l2 2h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6z',
  panelsTopLeft: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM3 9h18M9 21V9',
  template: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h8M8 9h2',
  chart: 'M3 3v18h18M8 17v-5M13 17V8M18 17v-9',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  route: 'M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM18 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM6 15V9a4 4 0 0 1 4-4h6M18 9v6a4 4 0 0 1-4 4H8',
  volume: 'M11 5 6 9H2v6h4l5 4zM15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14',
  sitemap: 'M9 3h6v5H9zM3 16h6v5H3zM15 16h6v5h-6zM12 8v4M6 16v-4h12v4',
  shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z',
  sliders: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 4v6M8 14v6',
  external: 'M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6',
  userPlus: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM19 8v6M22 11h-6',
  gavel: 'm14 13-7.5 7.5a2.12 2.12 0 0 1-3-3L11 10M16 16l6-6M8 8l6-6M9 7l8 8M21 11l-8-8',
  reply: 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 6 6v5',
  at: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8',
  forward: 'm15 14 5-5-5-5M20 9H10a6 6 0 0 0-6 6v5',
  link: 'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7',
  archive: 'M3 4h18v4H3zM5 8v12h14V8M10 12h4',
  unread: 'M3 5h18v14H3zM3 7l9 6 9-6',
  poll: 'M3 3h18v18H3zM8 16v-4M12 16V8M16 16v-2',
  shapes: 'M8.3 10a.7.7 0 0 1-.6-1L11.4 3a.7.7 0 0 1 1.2 0l3.7 6a.7.7 0 0 1-.6 1zM3 14h7v7H3zM17.5 21a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z',
} as const;

export type IconName = keyof typeof PATHS;

// Next to text, an icon is centred on the capitals. `middle` would centre it on the small letters, 1.5 to 2px lower.
// A browser without the cap unit falls back to .icon in styles.css.
const beside = (size: number) => `calc((1cap - ${size}px) / 2)`;

export function Icon({ n, size = 16, fill }: { n: IconName; size?: number; fill?: boolean }) {
  const d = PATHS[n];
  if (d) {
    return (
      <svg
        className={`icon icon-${n} ${fill ? 'filled' : ''}`}
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill={fill ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        style={{
          display: 'inline-block',
          verticalAlign: beside(size),
          flexShrink: 0,
        }}
      >
        <path d={d} />
      </svg>
    );
  }
  const faCls = FA_CLASS_MAP[n];
  if (faCls) {
    return (
      <i
        className={`${faCls} icon ${fill ? 'filled' : ''}`}
        style={{
          fontSize: `${size}px`,
          width: `${size}px`,
          height: `${size}px`,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          lineHeight: 1,
          verticalAlign: beside(size),
        }}
        aria-hidden="true"
      />
    );
  }
  return null;
}
