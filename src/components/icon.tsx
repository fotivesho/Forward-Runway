import {
  ArrowLeftRight, Banknote, Bus, CalendarDays, CalendarRange, Car, ChartLine, CircleDot, Coffee, CreditCard, Dumbbell, Flag, Gift, Hammer, HeartPulse,
  Hourglass, House, Landmark, Laptop, LifeBuoy, Lock, PartyPopper, PiggyBank, Plane, Receipt, Repeat, Salad, Scissors, Settings, Shield, ShoppingBag,
  ShoppingCart, Smartphone, Sparkles, Tag, Target, Tent, Ticket, TrendingUp, TriangleAlert, Triangle, UtensilsCrossed, Wallet, Wrench, Zap,
  type LucideIcon,
} from "lucide-react";
import { CustomGlyph } from "./custom-glyph";

/** Icon + color for a category, a kind of thing, or one of the emoji the app used to show. */
const MAP: Record<string, [LucideIcon, string]> = {
  // Categories
  Dining: [UtensilsCrossed, "#e58a3c"],
  Groceries: [ShoppingCart, "#3f8f5a"],
  Coffee: [Coffee, "#8e5b29"],
  Shopping: [ShoppingBag, "#d9708f"],
  Transport: [Bus, "#4f8fc9"],
  Entertainment: [Ticket, "#8a6fd1"],
  Gifts: [Gift, "#e0607a"],
  "Personal care": [Scissors, "#b86fb5"],
  Health: [HeartPulse, "#d65f5f"],
  Travel: [Plane, "#3aa0b8"],
  Celebrations: [PartyPopper, "#d9a441"],
  Home: [House, "#c8653a"],
  Housing: [House, "#c8653a"],
  Car: [Car, "#6d7f99"],
  Utilities: [Zap, "#d9a441"],
  Subscriptions: [Repeat, "#a58be0"],
  Insurance: [Shield, "#6d7f99"],
  Fitness: [Dumbbell, "#7fae45"],
  Debt: [Landmark, "#8a5a48"],
  Savings: [PiggyBank, "#6fa3d6"],
  Salary: [Banknote, "#2e7346"],
  Income: [Banknote, "#2e7346"],
  "Card payment": [CreditCard, "#8f9c8c"],
  Transfer: [ArrowLeftRight, "#8f9c8c"],
  Fees: [Receipt, "#8a5a48"],
  Services: [Wrench, "#6d7f99"],
  // Kinds
  plan: [CalendarDays, "#4f8fc9"],
  income: [Banknote, "#2e7346"],
  spend: [Receipt, "#e58a3c"],
  bill: [Receipt, "#e58a3c"],
  save: [LifeBuoy, "#6fa3d6"],
  bank: [Landmark, "#2e7346"],
  card: [CreditCard, "#6fa3d6"],
  cash: [Wallet, "#2e7346"],
  lock: [Lock, "#6fa3d6"],
  goal: [Target, "#e0607a"],
  // The emoji they replace
  "💰": [Banknote, "#2e7346"],
  "💵": [Wallet, "#2e7346"],
  "🏦": [Landmark, "#2e7346"],
  "💳": [CreditCard, "#6fa3d6"],
  "🔁": [Repeat, "#a58be0"],
  "🎯": [Target, "#e0607a"],
  "🛟": [LifeBuoy, "#6fa3d6"],
  "🔒": [Lock, "#6fa3d6"],
  "📅": [CalendarDays, "#4f8fc9"],
  "🎟️": [Ticket, "#8a6fd1"],
  "⚠": [TriangleAlert, "#d9a441"],
  "↔️": [ArrowLeftRight, "#8f9c8c"],
  "🧾": [Receipt, "#e58a3c"],
  "⚙": [Settings, "#8f9c8c"],
  "🍽️": [UtensilsCrossed, "#e58a3c"],
  "🏕️": [Tent, "#3f8f5a"],
  "💻": [Laptop, "#a58be0"],
  "🐷": [PiggyBank, "#6fa3d6"],
  "🏠": [House, "#c8653a"],
  "🧰": [Hammer, "#6d7f99"],
  "🏁": [Flag, "#2e7346"],
  "✂️": [Scissors, "#4f8fc9"],
  "🥗": [Salad, "#3f8f5a"],
  "🏷️": [Tag, "#8f9c8c"],
  "📱": [Smartphone, "#a58be0"],
  "🔧": [Wrench, "#6d7f99"],
  "🛒": [ShoppingCart, "#3f8f5a"],
  "☕": [Coffee, "#8e5b29"],
  "🛍️": [ShoppingBag, "#d9708f"],
  "🚌": [Bus, "#4f8fc9"],
  "🎁": [Gift, "#e0607a"],
  "💇": [Scissors, "#b86fb5"],
  "💊": [HeartPulse, "#d65f5f"],
  "✈️": [Plane, "#3aa0b8"],
  "🎉": [PartyPopper, "#d9a441"],
  "🚗": [Car, "#6d7f99"],
  "⚡": [Zap, "#d9a441"],
  "🏋️": [Dumbbell, "#7fae45"],
  "💸": [Sparkles, "#d9a441"],
  "📆": [CalendarRange, "#4f8fc9"],
  "📈": [TrendingUp, "#e58a3c"],
  "🔺": [Triangle, "#d65f5f"],
  "⏳": [Hourglass, "#3f8f5a"],
  "📊": [ChartLine, "#4f8fc9"],
};

const SIZE = { xs: ["h-5 w-5 rounded-md", 12], sm: ["h-7 w-7 rounded-lg", 15], md: ["h-9 w-9 rounded-xl", 18], lg: ["h-11 w-11 rounded-2xl", 22] } as const;

/** Symbols you can pick for a category of your own. */
export const PICKABLE: Record<string, LucideIcon> = {
  tag: Tag, sparkles: Sparkles, gift: Gift, heart: HeartPulse, home: House, car: Car, plane: Plane, coffee: Coffee,
  bag: ShoppingBag, cart: ShoppingCart, fitness: Dumbbell, laptop: Laptop, phone: Smartphone, ticket: Ticket, party: PartyPopper,
  tools: Wrench, tent: Tent, piggy: PiggyBank, bolt: Zap, bus: Bus, scissors: Scissors, salad: Salad, flag: Flag, target: Target,
};
export const PICKABLE_COLORS = ["#3f8f5a", "#4f8fc9", "#a58be0", "#8a6fd1", "#d9708f", "#e0607a", "#e58a3c", "#d9a441", "#c8653a", "#8f9c8c"];

/** A category's icon and color: built in, or one you made (passed in). */
/** Common bank and app category names, shown with the closest built-in look (when you haven't picked one). */
export const LOOK_ALIASES: Record<string, string> = {
  "restaurants": "Dining",
  "food and drink": "Dining",
  "food & drink": "Dining",
  "bars": "Dining",
  "takeout": "Dining",
  "coffee shops": "Coffee",
  "rent": "Home",
  "mortgage": "Home",
  "gas": "Car",
  "fuel": "Car",
  "parking": "Car",
  "medical": "Health",
  "pharmacy": "Health",
  "gym": "Fitness",
  "streaming": "Subscriptions",
  "phone": "Utilities",
  "internet": "Utilities",
  "rideshare": "Transport",
  "taxi": "Transport",
  "clothing": "Shopping",
  "hotels": "Travel",
  "flights": "Travel",
};

export function styleFor(name: string | null | undefined, custom?: { icon?: string | null; color?: string | null } | null): [LucideIcon, string] | null {
  const builtIn = MAP[name ?? ""] ?? MAP[(name ?? "").replace(/️/g, "")] ?? MAP[`${name}️`];
  if (builtIn) return builtIn;
  if (custom?.icon || custom?.color) return [PICKABLE[custom.icon ?? ""] ?? Tag, solidColor(custom.color ?? "#8f9c8c")];
  const alias = LOOK_ALIASES[(name ?? "").trim().toLowerCase()];
  return alias ? (MAP[alias] ?? null) : null;
}

/** Colours picked before the solid palette map to their new shade. */
const OLD_TO_NEW: Record<string, string> = {
  "#f59e6b": "#e58a3c", "#7dd3a0": "#3f8f5a", "#d4a373": "#8e5b29", "#f28bb5": "#d9708f", "#6cb8f0": "#4f8fc9",
  "#b49cf7": "#8a6fd1", "#f37a8c": "#e0607a", "#e58ce6": "#b86fb5", "#f87171": "#d65f5f", "#5fb8e8": "#3aa0b8",
  "#f5c94f": "#d9a441", "#5ec8b8": "#c8653a", "#8fa8c8": "#6d7f99", "#8f9cf7": "#a58be0", "#a3d977": "#7fae45",
  "#c49a8a": "#8a5a48", "#e9c46a": "#6fa3d6", "#7ad3a0": "#2e7346", "#9aa7b4": "#8f9c8c",
};
export const solidColor = (c: string) => OLD_TO_NEW[c.toLowerCase()] ?? c;

/** Dark ink on light tiles (gold, sand), white on the rest. */
export function inkOn(hex: string) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return "#fff";
  const n = parseInt(m[1] ?? "", 16);
  const lin = (v: number) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
  const l = 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return l > 0.36 ? "#3b2a07" : "#fff";
}

/** A solid coloured rounded square with a line icon, in the same palette as Autopilot. */
export function Glyph({ name, size = "sm", bare = false, className = "" }: { name: string | null | undefined; size?: keyof typeof SIZE; bare?: boolean; className?: string }) {
  const known = name && LOOK_ALIASES[name.trim().toLowerCase()] ? null : styleFor(name);
  // Not a built-in: it may be one of your own categories, whose look lives on the client.
  if (!known && name) return <CustomGlyph name={name} size={size} bare={bare} className={className} />;
  return <GlyphView style={known ?? [CircleDot, "#8f9c8c"]} size={size} bare={bare} className={className} />;
}

export function GlyphView({ style, size = "sm", bare = false, className = "" }: { style: [LucideIcon, string]; size?: keyof typeof SIZE; bare?: boolean; className?: string }) {
  const [Icon, color] = style;
  const [box, px] = SIZE[size];
  if (bare) return <Icon aria-hidden size={px} color={color} strokeWidth={2.2} className={`inline-block shrink-0 align-[-2px] ${className}`} />;
  return (
    <span aria-hidden className={`inline-flex shrink-0 items-center justify-center align-middle ${box} ${className}`} style={{ background: color, color: inkOn(color) }}>
      <Icon size={px} strokeWidth={2.2} />
    </span>
  );
}

/** Renders a string icon (emoji or name) as a Glyph; anything else as is. */
export function asGlyph(icon: React.ReactNode, size: keyof typeof SIZE = "sm") {
  return typeof icon === "string" ? <Glyph name={icon} size={size} /> : icon;
}
