export interface GroupColor {
  name: string;
  activeBg: string;
  activeBorder: string;
  cachedBg: string;
  cachedBorder: string;
  dot: string;
  badgeText: string;
  hex: string;
}

export const CONVERSATION_COLORS: GroupColor[] = [
  {
    name: 'cyan',
    activeBg: 'bg-cyan-400',
    activeBorder: 'border-cyan-200',
    cachedBg: 'bg-cyan-500/30',
    cachedBorder: 'border-cyan-500/50',
    dot: 'bg-cyan-400',
    badgeText: 'text-cyan-300',
    hex: '#22d3ee',
  },
  {
    name: 'emerald',
    activeBg: 'bg-emerald-400',
    activeBorder: 'border-emerald-200',
    cachedBg: 'bg-emerald-500/30',
    cachedBorder: 'border-emerald-500/50',
    dot: 'bg-emerald-400',
    badgeText: 'text-emerald-300',
    hex: '#34d399',
  },
  {
    name: 'violet',
    activeBg: 'bg-violet-400',
    activeBorder: 'border-violet-200',
    cachedBg: 'bg-violet-500/30',
    cachedBorder: 'border-violet-500/50',
    dot: 'bg-violet-400',
    badgeText: 'text-violet-300',
    hex: '#a78bfa',
  },
  {
    name: 'amber',
    activeBg: 'bg-amber-400',
    activeBorder: 'border-amber-200',
    cachedBg: 'bg-amber-500/30',
    cachedBorder: 'border-amber-500/50',
    dot: 'bg-amber-400',
    badgeText: 'text-amber-300',
    hex: '#fbbf24',
  },
  {
    name: 'rose',
    activeBg: 'bg-rose-400',
    activeBorder: 'border-rose-200',
    cachedBg: 'bg-rose-500/30',
    cachedBorder: 'border-rose-500/50',
    dot: 'bg-rose-400',
    badgeText: 'text-rose-300',
    hex: '#fb7185',
  },
  {
    name: 'sky',
    activeBg: 'bg-sky-400',
    activeBorder: 'border-sky-200',
    cachedBg: 'bg-sky-500/30',
    cachedBorder: 'border-sky-500/50',
    dot: 'bg-sky-400',
    badgeText: 'text-sky-300',
    hex: '#38bdf8',
  },
  {
    name: 'lime',
    activeBg: 'bg-lime-400',
    activeBorder: 'border-lime-200',
    cachedBg: 'bg-lime-500/30',
    cachedBorder: 'border-lime-500/50',
    dot: 'bg-lime-400',
    badgeText: 'text-lime-300',
    hex: '#a3e635',
  },
  {
    name: 'fuchsia',
    activeBg: 'bg-fuchsia-400',
    activeBorder: 'border-fuchsia-200',
    cachedBg: 'bg-fuchsia-500/30',
    cachedBorder: 'border-fuchsia-500/50',
    dot: 'bg-fuchsia-400',
    badgeText: 'text-fuchsia-300',
    hex: '#e879f9',
  },
];

export function getGroupColor(colorIndex: number): GroupColor {
  if (colorIndex < 0) return CONVERSATION_COLORS[0];
  return CONVERSATION_COLORS[colorIndex % CONVERSATION_COLORS.length];
}
