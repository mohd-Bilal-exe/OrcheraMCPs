# Orchera Design Language

> A source-derived design reference for the landing page, dashboard, onboarding, project creation, editor canvas, and canvas notes.
>
> **Core idea:** a precision backend workstation presented with editorial confidence. Orchera combines an acid-lime signal color, near-black industrial surfaces, oversized typographic statements, and compact machine-like telemetry.

## 1. Brand Character

Orchera should feel:

- **Technical, not corporate.** Labels resemble system output, commands, routes, versions, and deployment states.
- **Fast and alive.** Pulsing indicators, animated graph edges, scanlines, and quick positional feedback suggest active infrastructure.
- **Brutalist but controlled.** Product UI uses square geometry, visible borders, hard offset shadows, and dense data without becoming visually noisy.
- **Editorial at the top, operational underneath.** Marketing pages use expressive scale, script accents, blur, and large rounded cards. Authenticated surfaces become tighter, flatter, and more utilitarian.
- **Dark by default.** Light is reserved for content hierarchy; lime is reserved for action, focus, health, and identity.

The visual metaphor is a **live orchestration console**: the interface is not decoration around the product—the interface looks like the system itself.

## 2. Design Principles

1. **Signal over decoration.** Lime, glow, and animation must communicate focus, status, connection, or action.
2. **One dominant action per region.** A full lime fill is the strongest visual weight and should not be repeated casually.
3. **Metadata looks machine-readable.** Use monospace, uppercase, wide tracking, brackets, underscores, and terse phrases for system labels.
4. **Content remains human-readable.** Use the sans face for names, headings, explanations, and primary controls.
5. **Depth comes from contrast and offset, not soft elevation.** Product screens favor black hard shadows; soft ambient shadows belong mainly to marketing overlays.
6. **Structure stays visible.** Fine grids, dotted blueprints, node connections, borders, dividers, and corner marks reinforce system architecture.
7. **Density follows context.** Marketing is spacious and cinematic; building, configuring, and monitoring are compact and precise.

## 3. Color System

### 3.1 Core palette

| Role                      |                          Token / value | Usage                                                                     |
| ------------------------- | -------------------------------------: | ------------------------------------------------------------------------- |
| Product background        |          `--color-background: #171717` | Base dark field and shared application background intent                  |
| Deep background           |                  `#0a0a0a`, `zinc-950` | Onboarding, menus, form panes, high-contrast zones                        |
| Primary product surface   |                              `#141414` | Dashboard cards, search, project lists, hero badges                       |
| Raised/decorative surface | `#1a1a1a` / `--color-surface: #1a1c31` | Supporting cards and hard-shadow color                                    |
| Secondary surface         |           `--color-surface-2: #21243d` | Higher or selected surface where a cool cast is useful                    |
| Primary border            |                           `white / 5%` | Quiet structural separation on dark UI                                    |
| Strong border             |                       `white / 10–20%` | Selected, resizable, elevated, or interactive boundaries                  |
| Brand accent              |              `--color-accent: #bfff00` | Primary CTA, focus, healthy/active status, graph lines, selected identity |
| Accent highlight          |        `--color-accent-light: #d4ff4d` | Logo and brighter accent detail                                           |
| Primary text              |               `#ededed`, `white / 90%` | Headings and high-emphasis content                                        |
| Secondary text            |       `white / 50–60%`, `zinc-400/500` | Descriptions and supporting content                                       |
| Tertiary text             |                         `zinc-600/700` | Labels, IDs, inactive controls, placeholders                              |
| CTA alternative           |                 `--color-cta: #ff6b35` | Reserved warm callout; not currently a dominant product color             |

The document theme is forced to dark in the root layout. The later OKLCH theme variables also map `background`, `foreground`, cards, popovers, borders, inputs, and rings. New work should use semantic tokens rather than introducing another near-black value.

### 3.2 Accent behavior

Lime is the product's **system signal**, not a general decoration.

Use it for:

- The one primary CTA in a region.
- Focused input borders and underline growth.
- Selected tabs, routes, status chips, and active steps.
- Healthy status dots and live indicators.
- Graph edges, canvas grid hints, and node identity.
- A single word or phrase inside a large heading.
- Hover borders on actionable cards.

Preferred strengths:

- `accent / 5%`: quiet tinted background.
- `accent / 10–20%`: selected surface, border, or chip.
- `accent / 30–50%`: visible outline, scanline, or connection.
- Solid accent: primary action or the most important state.

Avoid large decorative lime areas behind long text. Text placed on solid lime must be black.

### 3.3 Semantic colors

| Meaning                      | Color family    | Typical use                                          |
| ---------------------------- | --------------- | ---------------------------------------------------- |
| Success / stable / connected | Emerald or lime | Stable routes, successful execution, healthy handles |
| Warning / beta / latency     | Amber           | Beta versions, warnings, conditional paths           |
| Destructive / error          | Rose or red     | Delete, purge, execution errors                      |
| Information / storage        | Cyan or sky     | Data/storage nodes, informational states             |
| AI / special processing      | Purple          | AI-oriented nodes and special processing             |
| Transformation               | Orange          | Formatting, transition, active version callouts      |

These colors identify node categories and system states. They should not compete with lime as the brand action color.

### 3.4 Note colors

Notes intentionally depart from the neutral node system. They behave like translucent annotations placed over the canvas.

| Note    | Body                | Header              | Border              | Text          |
| ------- | ------------------- | ------------------- | ------------------- | ------------- |
| Yellow  | `yellow-400 / 15%`  | `yellow-400 / 20%`  | `yellow-400 / 30%`  | `yellow-200`  |
| Sky     | `sky-400 / 15%`     | `sky-400 / 20%`     | `sky-400 / 30%`     | `sky-200`     |
| Rose    | `rose-400 / 15%`    | `rose-400 / 20%`    | `rose-400 / 30%`    | `rose-200`    |
| Emerald | `emerald-400 / 15%` | `emerald-400 / 20%` | `emerald-400 / 30%` | `emerald-200` |

## 4. Studio node interaction

Use compact node labels and a short, non-sensitive configuration summary. Render required and primary typed ports, plus the ports an author exposes, connects or binds to fixed values. Provide an expand control for optional ports. Preserve terminal and branch ports where required for graph meaning.

Open the right-side inspector from the node with a visible action and keyboard access. Group settings, value bindings and exposure. Preview typed handles and show validation beside the affected field, keep the canvas steady while editing, and return focus to the node when the inspector closes. Apply changes as one undoable edit. Highlight invalid ports and disconnected nodes on the canvas with corresponding graph diagnostics.

## What changed

Use a keyboard-accessible inspector for settings, bindings and port exposure. Keep connected ports visible and show a warning before removing their connections. Offer compatible nodes when an author drags from an output to the blank canvas. See [ADR-019](docs/decisions/ADR-019-shared-graph-authoring-and-json.md).
