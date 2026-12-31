# LED Install Planner

A desktop-first engineering planner for addressable LED installations. It combines project/run definition, controller patching, electrical sizing, power-injection planning, validation, quoting, wiring diagrams, and field/office exports in one local-first Vite application.

> **Engineering Disclaimer:** *Estimates for planning only. Verify against manufacturer datasheets and local electrical code before installation.*

## MVP Features

- **Project & Run Builder**
  - Multiple projects, clients, site notes, currencies, mains voltage, and breaker size.
  - Multiple LED runs per project with length-or-pixel input, brightness caps, feed position, feed-wire length, injection overrides, controller/port assignment, PSU grouping, notes, duplication, and bulk editing.
  - Imperial and metric input/display; internal engineering lengths are metres.

- **Data Plan**
  - 512-channel or 510-channel universes.
  - Art-Net zero-based or one-based universe display/indexing.
  - Configurable controller start universes and per-controller indexing overrides.
  - Automatic or manual controller-port assignment.
  - Universe/channel patch table, cumulative port pixel ranges, Art-Net Net/Subnet/Universe, and estimated refresh rate/FPS warnings.

- **Power Plan**
  - Per-run watts, amps, feed-wire sizing, voltage drop, fuse sizing, and power-injection positions.
  - Auto voltage-drop, common-rule, and custom-interval injection modes.
  - Mean Well-style LED driver lineup across LRS, HLG, ELG, RSP, and SE series, with IP20/IP67-oriented selection preferences.
  - PSU grouping, mixed-voltage detection, continuous-load percentage, mains AC load, breaker utilization, and circuit count.

- **Controller Plan**
  - Multiple controller instances per project.
  - Editable labels, protocols, IP addresses, universes, and controller models.
  - Cheapest-set controller suggestions and one-click application.
  - Aggregate and per-port pixel loading with FPS indicators.

- **Deterministic Vector SVG Wiring Diagram**
  - Print-compatible SVG using explicit dimensions and SVG attributes.
  - Mains, PSU, fuse, controller, data, run, and injection topology.
  - Drag from the same power or pixel-data output to another strip to add a branch. Select a cable to move or remove just that branch. Power branches share the output's current limit. A data split mirrors the stream and can cause noise or flicker; use separate outputs for independent control. To continue the stream instead, wire the first strip's data out to the next strip's data in.
  - Pan/zoom interactive viewer, print preview, SVG download, and run selection.
  - **Wiring Diagram > Share** previews the editor layout or schematic without project details or controller IP fields. Download or share the same snapshot as a PNG or a single-page PDF. Check visible labels first. Signed-in users can also create a read-only image link and revoke it under **Account > Shared diagrams**.

- **BOM & Quote**
  - Generated LED, PSU, controller, wire, fuse, and accessory lines.
  - Drag a row by its handle or select **Reorder items** for a compact list with move buttons and **Reset order**. With a handle focused, use Up/Down or Home/End. The project saves this order for the internal estimate, parts pull list and BOM CSV without changing wiring or pricing.
  - Quantity/price/link/note overrides, hidden audit lines, custom lines, and resettable overrides.
  - Separate labor billing and cost rates, markup, tax, deposit, live quote totals and estimated gross margin.

- **Exports**
  - **Customer Proposal** PDF: customer scope, lighting areas, installed price, deposit, remaining balance and optional customer signature and date lines. Requires the preparer's business name. New projects start with no deposit. No purchasing details, private notes or labor breakdown.
  - **Internal Estimate** PDF: materials, supplier links, markup, labor billing and costs, gross profit and margin. Also available from **BOM & Quote**.
  - **Installation Package** PDF: crew instructions, checklist, design warnings, vector wiring schematic, patch and power tables, parts pull list, cable schedule and paired cut-out labels. No pricing or purchasing notes.
  - Choose **Export** to preview a document, switch between **Studio**, **Folio** and **Mono**, and review each page before downloading. The browser remembers the last template. **Document details** saves the preparer's name, customer scope and separate crew instructions with the project. Site notes stay out of the PDFs.
  - Edit tax, deposit, markup, labor hours and bill rate in the proposal, estimate or BOM CSV preview. Changes update **BOM & Quote** for the project. The proposal's **Payment terms** also lets you turn off the signature and date lines.
  - Exports carry the planning disclaimer. If the design has unresolved errors, they are also marked **DRAFT - NOT FOR INSTALLATION**. A dialog lists the errors before exporting, sharing or using **Print pages**. Warnings do not add the mark. Backup JSON has neither. With page guides on, the browser's own print command adds the mark without asking.
  - Plan and wiring exports and the plain-text patch list also offer templates or the original layout. Choose **Original** for exact-scale diagram page guides.
  - BOM and patch CSV, WLED planning JSON and backup JSON preview the actual file contents without applying a visual template. BOM and backup files include private data.

- **Always-visible Validation Panel**
  - Errors/warnings with suggested fixes.
  - Jump-to-run/tab behavior for data, power, controller, PSU, wire, fuse, injection, FPS, and mains issues.

## Getting Started

```bash
npm install
git config --local core.hooksPath scripts/git-hooks
npm run dev
```

Open the local URL printed by Vite, normally `http://localhost:5173/`.

Other commands:

```bash
npm test           # run the Vitest suite once
npm run test:watch # watch-mode tests
npm run typecheck  # TypeScript validation without emitting files
npm run build      # production build, including typecheck
npm run preview    # preview the production build
```

The app is local-first by default and stores guest projects, libraries, and UI preferences in browser `localStorage`. Optional Clerk sign-in synchronizes one private workspace per account through the Cloudflare Worker and D1; see [ACCOUNTS.md](ACCOUNTS.md) for setup, privacy, limits and migration.

Pushes to `main` run [Deploy LED workspace](.github/workflows/deploy-lew.yml) for
[lightcodelabs.studio/lew](https://lightcodelabs.studio/lew). Check the **Actions**
tab for the release result. The separate Pages deployment only maintains the
old-domain redirect. See [production setup](docs/LEW_CUTOVER.md) for credentials and manual recovery.

Before the first release with sharing and product counts, apply the two new D1
migrations in the [rollout checklist](docs/LEW_CUTOVER.md#product-counts-and-diagram-links).
Use `npm run usage:report` for the private seven-day report. To exclude your browser
from product counts before testing, open `/lew?analytics=off` once on each device.

## Architecture

```text
functions/api/      Cloudflare Pages Functions (private workspace API)
worker/             Production router, public pages, usage and diagram APIs
migrations/        D1 schema migrations
public/            Static security headers
src/
  analytics/        Product milestones, browser preferences and counter schema
  components/       React UI components, layout, views, modals, SVG diagram
  cloud/            Workspace schema, account UI, and revision-aware cloud sync
  data/             Seed libraries, example project, storage repository
  engine/           Pure calculation/validation engine; no UI imports
  export/           CSV, text/JSON controller exports, PDF generation
  sharing/          Snapshot preview, owner controls and read-only viewer
  store/            Zustand application store and persistence side effects
  types/            TypeScript models and Zod schemas
```

### Pure calculation engine

`src/engine` is intentionally UI-independent. The orchestration pipeline is:

```text
run loads → controller/data plan → power plan → BOM → validation
```

`calculateProjectPlan(project, libraries)` returns a `ProjectPlan` containing:

- `runLoads`
- `dataPlan`
- `powerPlan`
- `controllerPlan`
- `bom`
- `validationIssues`
- `effectiveProject`

If no controller instances are defined, `effectiveProject` contains cheapest suggested controller instances so patch/FPS calculations remain inspectable; validation still warns that suggested controllers are being used.

### Data model and validation

- `src/types/models.ts` defines the TypeScript domain model.
- `src/types/schemas.ts` defines Zod schemas for project/library persistence and JSON import validation.
- Project schema has forward-compatible `schemaVersion`, `userId`, and `orgId` fields.

### Persistence adapter

`src/data/repository.ts` exposes a small `StorageRepository` interface for projects, libraries, and UI preferences. Guest sessions use `LocalStorageRepository` with safe JSON parsing and schema-validation fallbacks. Signed-in sessions use an in-memory repository hydrated from the validated private Cloudflare workspace; all workspace writes go through the revision-aware sync layer, never localStorage. Public snapshots and aggregate product counts are separate from the workspace.

### State management

`src/store/useAppStore.ts` uses Zustand. Mutations update in-memory state and autosave through the repository. Store actions cover projects, runs, controllers, BOM overrides/custom lines, library records, UI preferences, active tabs, and run selection.

### Shared vector diagram

`src/components/diagram/WiringDiagramSvg.tsx` is a deterministic React SVG component. The same component is used by:

1. the interactive pan/zoom wiring-diagram viewer, and
2. PDF generation through `renderToStaticMarkup`, `DOMParser`, and `svg2pdf.js`.

The schematic stays vector in PDFs. Editor layouts and plan views use canvas snapshots. PDF.js renders the generated file locally for preview, and the download uses the same file.

## Engineering Formulas & Assumptions

All electrical outputs are estimates. The engine intentionally exposes unsafe or uncertain conditions as validation errors/warnings instead of silently clamping them away.

### Units

- Internal lengths are metres.
- Imperial display converts with `ft = m × 3.280839895`.
- Wire resistance data is stored as Ω/1000 ft and converted to Ω/m using the same conversion.
- Electrical calculations use nominal DC voltage, not measured or temperature-compensated voltage.

### Run load calculation

For each run, product power is normalized to watts per pixel:

```text
productWattsPerPixel = maxWattsPerUnit / pixelsPerUnit
```

Depending on the run wattage mode, the effective watts/pixel is one of:

1. **Product default** — the normalized product value above.
2. **Preset** — a selectable common full-white estimate.
3. **Custom** — a user-entered measured/estimated value.

Pixel count depends on input mode:

```text
length input: pixels = ceil(lengthMeters × pixelsPerUnit)
pixel input:  pixels = pixelCount
```

The electrical load is:

```text
maxWattsFullWhite = pixels × effectiveWattsPerPixel
watts             = maxWattsFullWhite × brightnessCapPercent / 100
amps              = watts / nominalVoltage
```

Brightness scaling is linear. This is a conservative simplification; actual LED/driver power may not be perfectly linear with PWM brightness.

### Wattage presets

The seeded presets are full-white planning estimates and should be replaced by measurements or datasheet values when available:

| Preset | W/pixel | mA/pixel | Nominal V |
|---|---:|---:|---:|
| WS2812B 5V 5050 RGB | 0.30 | 60 | 5 |
| SK6812 5V RGBW | 0.40 | 80 | 5 |
| WS2811 12V bullet node, resistor | 0.60 | 50 | 12 |
| WS2811 12V bullet node, regulated | 0.30 | 25 | 12 |
| WS2811 12V 3-LED/pixel strip | 0.72 | 60 | 12 |
| WS2815 12V dual-data strip | 0.30 | 25 | 12 |
| UCS2904/TM1814 24V RGBW 6-LED/pixel | 1.44 | 60 | 24 |
| APA102 5V SPI RGB | 0.30 | 60 | 5 |
| 5V seed/pebble pixel | 0.15 | 30 | 5 |
| 12V seed/pebble pixel | 0.24 | 20 | 12 |

### Universe and channel patching

Each run consumes:

```text
channels = pixels × channelsPerPixel
```

RGB products normally use 3 channels/pixel; RGBW products use 4 channels/pixel.

A universe contains the configurable `channelsPerUniverse` value:

- **512** — full DMX universe channel capacity.
- **510** — commonly used so 170 whole 3-channel RGB pixels fit exactly in a universe.

Patch positions use one-based channels within each displayed universe. Ports on the same controller are packed consecutively after the prior ports' actual channel consumption:

```text
absoluteStart =
  (controller.startUniverse + priorPortUniversesUsed) × channelsPerUniverse
  + priorChannelsOnThisPort

startUniverse = floor(absoluteStart / channelsPerUniverse)
startChannel  = (absoluteStart mod channelsPerUniverse) + 1

absoluteEndInclusive = absoluteStart + channels - 1
endUniverse          = floor(absoluteEndInclusive / channelsPerUniverse)
endChannel           = (absoluteEndInclusive mod channelsPerUniverse) + 1
```

When multiple runs share a port, their `pixelStart`/`pixelEnd` values are cumulative on that port. For example, a 100-pixel run followed by a 75-pixel run reports `1–100` and `101–175`.

Art-Net conversion uses a 15-bit wire universe address:

```text
wireUniverse = displayUniverse       (zero-based mode)
wireUniverse = displayUniverse - 1   (one-based mode)

net      = floor(wireUniverse / 256)
subnet   = floor((wireUniverse mod 256) / 16)
universe = wireUniverse mod 16
```

A controller may inherit the project indexing mode or override it individually.

### Frame-rate estimation

For single-wire LEDs, the estimate is:

```text
dataSeconds = pixels × channelsPerPixel × 8 / dataRateHz
maxFps      = 1 / (dataSeconds + 50 µs reset latch)
```

For SPI LEDs, the simplified frame model is:

```text
bits   = 32 start bits + pixels × 32 bits + ceil(pixels / 16) end-frame bits
maxFps = dataRateHz / bits
```

The port uses the slowest data rate among assigned products and treats the port as SPI if any assigned product is SPI. Ports below `minFpsWarning` defaulting to **30 FPS** receive a warning. These are theoretical serial refresh estimates; controller firmware, network protocol, and output implementation can reduce real-world frame rate.

### Port assignment and controller sizing

Manual controller/port assignments are honored when valid. Otherwise the engine uses first-fit automatic assignment without splitting a run across ports. A candidate port must satisfy both:

```text
portPixels + runPixels      <= maxPixelsPerPort
controllerPixels + runPixels <= maxPixelsTotal
```

The cheapest-controller suggestion exhaustively evaluates small combinations of library controller models, up to eight total instances. A combination is valid when:

```text
totalPorts         >= numberOfRuns
totalPixelCapacity >= totalPixels
maxPixelsPerPort   >= largestSingleRunPixels
```

The lowest-cost valid combination wins; ties prefer fewer controller instances.

### Wire resistance and ampacity table

The resistance values are based on NEC Chapter 9 Table 8 uncoated copper DC resistance. The ampacity values are deliberately conservative low-voltage planning guidance, not a complete electrical-code substitution:

| AWG | Ω/1000 ft | Conservative planning ampacity | Approx. mm² |
|---:|---:|---:|---:|
| 22 | 16.14 | 5 A | 0.33 |
| 20 | 10.15 | 7.5 A | 0.52 |
| 18 | 6.385 | 10 A | 0.82 |
| 16 | 4.016 | 13 A | 1.31 |
| 14 | 2.525 | 15 A | 2.08 |
| 12 | 1.588 | 20 A | 3.31 |
| 10 | 0.999 | 30 A | 5.26 |
| 8  | 0.628 | 40 A | 8.37 |

Conversion used internally:

```text
Ω/m = (Ω/1000 ft) / (1000 / 3.280839895)
```

Copper resistance varies with temperature, stranding, insulation, installation method, and manufacturer. Verify final wire selection against applicable code and product data.

### Voltage drop

The configurable total voltage-drop budget is:

```text
5 V systems:       limitVolts = voltageDropLimit5V       default 0.5 V
12/24 V systems:   limitVolts = nominalVoltage × voltageDropLimitPercent / 100
                   default 5% of nominal voltage
```

By default, half of the total budget is reserved for the feed cable:

```text
feedDropBudget = totalBudget × feedDropBudgetRatio
default feedDropBudgetRatio = 0.5
```

For a single feed without additional taps, feed-wire drop uses round-trip resistance:

```text
Vfeed = I × 2 × feedLengthMeters × wireOhmsPerMeter
```

For LED strips, choose **Copper weight** in **LED Spec & Sizing** to override a run, or in the **Library Editor** to set the product default. The planner uses the same loop resistance (positive and return traces together) for voltage drop, automatic injection spacing and connected circuits.

| Strip copper | Loop resistance | Basis |
|---|---:|---|
| 3 oz (default) | 0.325 Ω/m | GS8208 reference |
| 2 oz | 0.4875 Ω/m | Estimated, 1.5× the reference |
| 1 oz | 0.975 Ω/m | Estimated, 3× the reference |

The reference is a single-end-fed 12 V GS8208 strip (60 LEDs/m, 7.3 ft) drawing 2.765 A on full red. Its pads measured 11.6 V at the start and 10.6 V at the end. For a uniform load, `loopOhmsPerMeter = 2 × (startVolts - endVolts) / (amps × lengthMeters)`. The thinner copper estimates assume the same trace width and layout. Actual strips vary; enter a measured **Loop resistance** in the Library Editor to use a custom value. Non-strip products retain their own resistance.

Strip drop is approximated as a distributed load. For `start` or `end` feed positions:

```text
Vstrip = I × stripOhmsPerMeter × runLengthMeters × 0.5
```

For `center` or `both` feed positions:

```text
Vstrip = I × stripOhmsPerMeter × runLengthMeters × 0.125
```

Then:

```text
Vtotal = Vfeed + Vstrip
drop%  = Vtotal / nominalVoltage × 100
```

For connected runs and injection leads, the planner solves the strip and cable resistances together from a common nominal DC source. Loads draw their planned current uniformly along each strip. Each span puts half its load at each terminal for the circuit solve; the voltage profile between terminals is quadratic, so the lowest voltage can be inside a span. A negative jumper current means power flows back toward the preceding strip. The **Both ends** setting models one feed cable tied to both ends; use a separate end tap to model two independent cables. Wire and strip columns describe local drops; the total is the worst loss from the common feed source, not their sum. PSU-to-distro and converter supply cables have separate budgets and are not added to the LED circuit.

### Automatic wire-gauge selection

Starting at the smallest listed conductors, the planner increases failing automatic leads one size at a time and solves the new current distribution after each pass. Each input, jumper, and injection cable is checked at its normal current magnitude:

```text
ampacity >= max(abs(cableAmps), recommendedFuseAmps)
Vfeed <= feedDropBudget
```

If no table entry satisfies both constraints, the engine returns 8 AWG and sets `exceedsMaxGauge` rather than pretending a larger unavailable conductor solved the design. Manual gauge overrides are evaluated and flagged using the same resistance/ampacity checks.

### Power-injection modes

Injection count does **not** include the original feed.

#### `auto_voltage_drop`

The remaining strip-drop budget after feed drop is:

```text
remainingStripBudget = totalVoltageDropBudget - Vfeed
```

Assuming uniformly distributed end-fed strip current, the electrical maximum interval is approximated by:

```text
Lmax = sqrt((2 × remainingStripBudget × nominalVoltage)
            / (wattsPerMeter × stripOhmsPerMeter))
```

The interval is then capped by the product's `maxRunLengthBeforeInjectionMeters`. The initial single-feed estimate sets the spacing. The final voltage checks use the actual connected leads and their shared currents.

#### `common_rule`

The interval is a configurable whole-pixel rule by nominal voltage:

```text
5 V:  default every 50 pixels
12 V: default every 100 pixels
24 V: default every 200 pixels
```

#### `custom_interval`

A run or project may specify either:

- interval in pixels, converted to metres using `pixelsPerMeter`, or
- interval directly in metres.

Injection positions are generated at each whole interval strictly before the end of the run:

```text
positionMeters = intervalMeters, 2×intervalMeters, ... < runLengthMeters
positionPixels = ceil(positionMeters × pixelsPerMeter)
```

### Fuse sizing

The continuous-load fuse target is:

```text
exactRequiredAmps = abs(cableAmps) × fuseMultiplier
default fuseMultiplier = 1.25 (125%)
```

The recommended fuse is the next standard rating from:

```text
1, 2, 3, 5, 7.5, 10, 15, 20, 25, 30, 40, 50 A
```

If the calculated value exceeds the largest standard entry, the exact value is retained. The engine flags the design when:

```text
recommendedFuseAmps > feedWireAmpacity
```

because the fuse must protect the wire rather than merely carry the load.

Sizing assumes the planned feeds are connected and operating normally. Check protection from both directions on jumpers carrying reverse current.

### Power-supply sizing

Runs are grouped either by manual `psuGroupId` or automatically by nominal DC voltage. Mixed-voltage manual groups are reported as errors and are not silently combined.

Candidate supplies must match the group voltage and may be narrowed by:

- a run's preferred PSU override,
- project preferred Mean Well series (`LRS`, `HLG`, `ELG`, `RSP`, `SE`, or custom), or
- project preferred IP rating.

For each candidate:

```text
usableContinuousWatts = ratedWatts × psuMaxLoadFactor
count                 = ceil(groupWatts / usableContinuousWatts)
default psuMaxLoadFactor = 0.8 (80%)
```

The lowest-total-cost candidate wins, with lower wattage/count breaking ties. The displayed load is:

```text
loadPercent = groupWatts / (ratedWatts × count) × 100
```

A group is overloaded when its load exceeds the configured continuous-load factor or no matching supply exists.

### Mains circuit calculation

DC load is converted to approximate AC input power using the configurable PSU efficiency. Direct AC loads (such as show PCs, network switches and gateways) are added in watts without another efficiency adjustment:

```text
acWatts = totalDcWatts / psuEfficiency + directAcWatts
default psuEfficiency = 0.88 (88%; typical editable range is about 85–90%)
```

Mains current and breaker utilization are:

```text
mainsAmps        = acWatts / mainsVoltage
breakerLimitAmps = breakerRatingAmps × breakerMaxLoadFactor
loadPercent      = mainsAmps / breakerRatingAmps × 100
circuitsNeeded   = ceil(mainsAmps / breakerLimitAmps)
```

Defaults:

- mains voltage: 120 V or 240 V, project-configurable
- breaker: 15 A or 20 A, project-configurable
- continuous breaker factor: **80%**

Breaker estimates assume a power factor of 1. Actual current may be higher. Verify device input ratings and inrush current before installation.

### BOM quantity and cost calculations

#### LED products

For per-metre products with a positive reel length:

```text
quantity = ceil(runLengthMeters / reelLengthMeters)
```

For per-metre products without reel packaging:

```text
quantity = ceil(runLengthMeters)
```

For per-unit/discrete products:

```text
quantity = ceil(pixels / pixelsPerUnit)
```

#### Wire

Per run and gauge:

```text
physicalWire = sum(one-way lengths of input, jumper and injection cables of this gauge)
wireWithSlack = physicalWire × (1 + wireSlackFactor)
default wireSlackFactor = 0.1 (+10%)
```

Wire is aggregated by AWG and rounded up to whole feet or metres according to the wire accessory unit.

#### Fuses and accessories

Fuse quantity per rating is:

```text
1 per input or jumper cable + 1 per connected injection cable, grouped by recommended rating
```

Accessories use their configured quantity rule and multiplier, based on totals such as runs, injection points, controllers, PSUs, LED metres, wire length, or manual quantity. Positive accessory quantities are rounded up.

#### Commercial totals

Hidden BOM lines remain visible for audit but are excluded from cost. For each line:

```text
lineTotal = quantity × unitPrice
```

Then:

```text
partsSubtotal   = sum(visible line totals)
markupAmount    = partsSubtotal × markupPercent / 100
laborCost       = laborHours × laborRate
taxableSubtotal = partsSubtotal + markupAmount + laborCost
taxAmount       = taxableSubtotal × taxPercent / 100
grandTotal      = taxableSubtotal + taxAmount
depositAmount   = grandTotal × depositPercent / 100
```

`laborCost` is the legacy name for **billed** labor. Direct labor expense uses `laborHours × laborCostRate` and defaults to the billed labor amount when the cost rate is blank. Estimated gross profit is pre-tax revenue minus material and direct labor expense, before overhead. Gross margin divides that profit by pre-tax revenue and is undefined when revenue is zero. Changing the cost rate does not change the customer price.

Overrides may replace quantity, unit price, supplier link, notes, or hidden state. Custom lines use quantity and unit price supplied by the user.

### Default calculation assumptions

| Assumption | Default |
|---|---:|
| Channels per universe | 512 |
| Art-Net indexing | zero-based |
| Default start universe | 0 |
| PSU maximum continuous load | 80% |
| PSU efficiency | 88% |
| Breaker maximum continuous load | 80% |
| Fuse multiplier | 125% |
| Wire slack | 10% |
| 12/24 V voltage-drop limit | 5% |
| 5 V voltage-drop limit | 0.5 V |
| Feed-drop share of total budget | 50% |
| FPS warning threshold | 30 FPS |
| Injection mode | auto voltage drop |
| 5 V common injection interval | 50 px |
| 12 V common injection interval | 100 px |
| 24 V common injection interval | 200 px |
| Preferred PSU series | any |
| Preferred PSU IP rating | any |

These values are editable in the Power Plan assumptions table unless they are structural project settings such as mains voltage, breaker size, or controller start universes.

## Engineering Limitations

The planner does not replace manufacturer engineering data or electrical design review. In particular, it does not fully model:

- temperature-dependent conductor resistance,
- connector/contact resistance,
- alternate return paths, source imbalance, or transient fault currents,
- LED nonlinear I/V behavior,
- controller firmware refresh limitations,
- network congestion or multicast behavior,
- PSU inrush current or power factor,
- local electrical-code conductor and overcurrent requirements,
- waterproofing, mechanical, thermal, or structural design.

Always verify final designs with datasheets, measurements, applicable electrical code, and qualified personnel.

> **Engineering Disclaimer:** *Estimates for planning only. Verify against manufacturer datasheets and local electrical code before installation.*
