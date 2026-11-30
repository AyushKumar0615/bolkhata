# Bolkhata — design system

Identity: **a premium voice-first financial assistant for India's
neighbourhood businesses.**

Every decision below follows from one picture: a shopkeeper, one hand free,
phone at arm's length, in daylight, with a customer waiting.

## Colour

Three families, each with one job. They never swap roles.

| Role | Token | Value | Used for |
|---|---|---|---|
| Brand | `--forest-700/900` | `#0E4736` → `#06251C` | app chrome, sidebar, hero panel, primary buttons |
| Money in | `--emerald-500/600` | `#169B72` / `#10815E` | repayments, confirm actions, positive deltas |
| Money owed | `--clay-500/600` | `#C04A2A` / `#A93C1F` | credit given, outstanding balances |
| Ageing | `--amber-500` | `#B8820F` | 15–30 day warnings, demo markers |
| Surface | `--ivory-0/50/100` | `#FFFFFF` → `#F8F4EA` | cards, page background |
| Text | `--char-900/700/600` | `#131815` → `#5A655D` | ink, secondary, tertiary |

Surfaces are warm ivory rather than white because the product replaces a
paper notebook and should feel closer to paper than to a spreadsheet.

Debt is terracotta, not pure red: red reads as *error*, and owing money is
normal business, not a failure.

**Contrast.** Body text (`--char-700` on `--ivory-50`) is 9.4:1. Secondary
(`--char-600`) is 6.1:1. Money colours on their tinted backgrounds clear 4.5:1.
Colour never carries meaning alone — every credit/repayment pair also differs
by arrow direction, sign, and label.

## Typography

- **UI:** Plus Jakarta Sans, 400–800. Geometric, high x-height, reads well small.
- **Display:** Instrument Serif, for greetings and the lock screen only. One
  serif accent gives the product a voice without turning it into an editorial.
- **Indic:** Noto Sans Devanagari, loaded alongside.
- **Figures:** always `font-variant-numeric: tabular-nums` with `-0.015em`
  tracking, so amounts line up in columns and digits do not jitter while a
  number animates.

Scale: 44 (hero) · 27 (greeting) · 22 (stat) · 17 (section) · 16 (body) ·
13 (secondary) · 11 (eyebrow, uppercase, `.09em` tracking).

## Space, radius, elevation

4px base: `4 · 8 · 12 · 16 · 20 · 24 · 32 · 44`.

Radii are restrained — `10 / 14 / 18 / 24`, full only for pills and the mic.
Cards are soft, not pill-shaped.

Three shadow levels, all tinted with the brand's green-black
(`rgba(6,37,28,…)`) rather than pure black, so elevation reads warm.

## Motion

| Token | Duration | Used for |
|---|---|---|
| `--t-fast` | 130ms | presses, hovers, focus |
| `--t-base` | 220ms | sheets, page transitions, tab indicator |
| `--t-slow` | 420ms | bar heights, amount count-ups |

Easing is `cubic-bezier(.22,.78,.3,1)` — quick out, gentle settle.

Everything collapses to `0.01ms` under `prefers-reduced-motion`, including
the amount count-up, which checks the media query directly rather than relying
on CSS alone.

**The waveform is real.** It is driven by an `AnalyserNode` on a live
`getUserMedia` stream, not a looping animation. Flat bars tell the owner the
mic is not hearing them; a decorative animation would imply it is. If the
browser refuses a second audio stream, the UI falls back to a muted idle
animation and says so.

## Components

Touch targets are 48px minimum (`--tap`), 44px for secondary controls inside
sheets. Body text never drops below 16px; the smallest type in the product is
an 11px uppercase eyebrow, used only as a label above larger text.

- **Hero** — the outstanding balance, the one number that matters most. Deep
  forest gradient with faint ledger rule lines.
- **Stat tiles** — 2×2 on phones, 1×4 on tablets up. Each is a button that
  navigates to the screen that explains it.
- **Rows** — 64px minimum, avatar + name + context + amount. Names truncate
  with ellipsis; amounts never do.
- **Sheets** — bottom sheets on phones, centred dialogs ≥1024px. Escape closes,
  focus moves inside, body scroll locks.
- **Confirmation** — shows the resulting balance, not just the amount.
  "₹250 credit" means little; "Ramesh ji will owe ₹400" is what the owner
  checks against memory.

## Layout

| Breakpoint | Shell | Navigation |
|---|---|---|
| < 400px | 100% | bottom bar, language switcher hidden (it lives in Settings) |
| 400–479 | 100% | bottom bar with raised centre mic |
| 480–719 | 520px, floating card | bottom bar |
| 720–1023 | 680px | bottom bar, 2-column dashboard, 1×4 stats |
| ≥ 1024 | 1100px | sidebar, 2-column dashboard, centred dialogs |

The microphone sits in the centre of the bottom bar because it is what the
owner reaches for most, and the centre is where a thumb lands.

## What was deliberately avoided

- Generic admin-dashboard chrome
- Gradients beyond the hero and the mic
- Emoji as interface (one 🙏 appears inside reminder message *content*,
  because that is how shopkeepers actually write to customers)
- Borders where spacing does the job
- Oversized headings
- Any colour outside the three families above


---

## v4 additions

**Tap targets.** Three controls were under the 44px floor and are now at it:
`.lang` (32px), `.btn-sm` (38px) and `.chip` (36px). `.lang` changed height
only, so the four segments occupy the same horizontal space and the header does
not reflow. These were found by measuring computed styles through the cascade in
`tests/responsive.test.js`, not by eye — which is also how `.section-link`'s
19px target was caught in 3.0.

**Horizontal overflow.** `body` now carries `overflow-x: hidden`. The flex
children already set `min-width: 0` so a long customer name wraps rather than
pushes; this is the backstop that stops one missed rule from sliding the whole
page sideways on a 360px phone.

**Loading state for lazy screens.** `.screen-loading` is deliberately blank with
a `60vh` minimum rather than a spinner. On a fast connection the chunk arrives
within a frame or two, and a spinner that appears and vanishes that quickly
reads as a glitch; the minimum height stops the bottom nav jumping up to meet an
empty main.

**The Sync screen.** Follows the same rule as the WhatsApp reminders: it states
what is true and refuses to imply more. The first element on the screen is
always where the khata actually is. The enable button stays disabled until the
server itself reports a durable store, and the copy says why — *"warna hum aapse
jhooth kahenge ki khata safe hai."* Queue figures are counted from rows, never
estimated. Conflicts are listed, never silently resolved.
