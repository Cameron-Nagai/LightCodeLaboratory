# Audited controller capabilities

This note records the hardware capabilities represented by the planner's controller inventory and the limits that are intentionally not modeled. It is not a substitute for the manufacturer manuals; verify the exact revision before ordering or installation.

## Advatek pixel limits

[Inventory CSV](../advatek-controllers.csv) · [Manufacturer datasheets](https://www.advateklighting.com/en-us/downloads/datasheets) · [Expanded Mode guide](https://www.advateklighting.com/blog/guides/expanded-mode)

| Hardware | Normal RGB / RGBW per run | Expanded RGB / RGBW per run |
| --- | ---: | ---: |
| PixLite 4 Rugged Mk2 | 680 / 512 | 340 / 256 |
| Other catalogued Mk2 controllers and all Mk3 controllers | 1020 / 768 | 510 / 384 |
| R1F-S, R2F-S and the Mk2 receivers, subject to transmitter pairing | 1020 / 768 | 510 / 384 |
| R4D-S | Not supported | 510 / 384 |

The planner uses the lower of the receiver and transmitter limits. Only the transmitter's budget is halved in Expanded Mode; the R4D-S already specifies expanded limits. An output carrying any four-channel strip uses the RGBW limit for the whole data chain. Automatic assignment checks that limit before placing the chain; manual assignments stay wired and show an overload if they exceed it. These are data limits, not the number of pixels the board can power.

The RGBW ratings assume 512-channel universes (128 RGBW pixels each). The Mk2 receiver figures use the [16 Long Range Mk2 transmitter](https://www.advateklighting.com/en-us/products/t16-long-range) budget. Prices for both Mk2 receivers are unknown.

## Advatek direct pixel controllers

Sources: [PixLite product comparison](https://www.advateklighting.com/pixlite-product-comparison), [user manuals](https://www.advateklighting.com/downloads/user-manuals), [expanded-mode guide](https://www.advateklighting.com/blog/guides/expanded-mode), and the linked product pages in the library.

- **PixLite 4 Rugged Mk2** — 4 powered fused pixel outputs, 680 RGB pixels each, 2720 RGB pixels total. Expanded mode is 8 DATA outputs at 340 RGB pixels each; physical power outputs remain 4. The manual rates RGBW at 512 pixels per output in normal mode and 256 in Expanded Mode. Planning uses stock 5A/output and 30A total. Hardware support for 7.5A/output requires correctly sized fuses and wiring and is not used as the default planning limit. 5V/12V only. Product: <https://www.advateklighting.com/products/shop/pixlite-4-rugged-mk2>
- **PixLite 4 Mk2** — 4 powered fused outputs, 1020 px each, 4080 px total. Expanded mode is 8 DATA outputs at 510 px each; physical power outputs remain 4. Stock planning limit 5A/output, 30A total; 7.5A/output is hardware-conditional. 24V input requires additional cooling per the manual. Product: <https://www.advateklighting.com/products/shop/pixlite-4-mk2>
- **PixLite 16 MkII** — 16 powered fused outputs, 1020 px each, 16320 px total. Expanded mode is 32 DATA outputs at 510 px each; physical power outputs remain 16. Stock 4A/output, contiguous 8-output banks limited to 32A, board total 64A. Hardware support for 7.5A/output is fuse/wiring conditional. Product: <https://www.advateklighting.com/products/shop/pixlite-16-mk2>
- **PixLite A4-S Mk3** — 4 powered outputs, 1020 px each, 4080 px total, expanded 8×510 DATA mode. Smart electronic fusing; planning limit 7A/output and 28A total. 5–24V DC input.
- **PixLite E4-S Mk3 / E16-S Mk3** — data-only outputs; pixel power is not routed through the controller. Existing data counts, expanded modes, and 5/12/24V logic-input choices are retained.
- **PixLite 16 Long Range Mk2** — transmitter-only: 8 RJ45 transmitter outputs feeding separate receivers; no direct pixel power. Existing normal/expanded data topology and 5/12/24V logic-input choices are retained. Product: <https://www.advateklighting.com/products/t16-long-range>
- **PixLite 16 Plug and Play Mk2** — AC-powered unit with a factory-selected internal 5V or 12V supply; this is not an adjustable regulator. 16 powered outputs, 1020 px each, 16320 px total; expanded 32×510 DATA mode does not add power outputs. Built-in capacity is 18.75W/output and 300W total at 5V, or 20W/output and 320.4W total at 12V. Product: <https://www.advateklighting.com/products/t16-plug-and-play>

### Price assumptions

- **A4-S Mk3:** US$715 for the [conformal-coated PIXA4S3CC](https://dmxprosales.com/products/advatek-pixlite-a4-s-mk3?variant=42440916762704), versus [US$649 for the standard PIXA4S3](https://dmxprosales.com/products/advatek-pixlite-a4-s-mk3?variant=42440916729936).
- **[4 Rugged Mk2](https://www.advateklighting.com/en-us/products/shop/pixlite-4-rugged-mk2):** US$549 for the conformal-coated PIX4MKIIRUGKITCC kit including the power input cable.
- **[16 Plug and Play Mk2](https://www.advateklighting.com/en-us/products/t16-plug-and-play):** US$1,299. Advatek marks both this model and the Rugged kit as discontinued. These two prices are planning estimates, not current quotes.

## Advatek long-range transmitters

Sources: [T8-S](https://www.advateklighting.com/products/t8-s), [T16X-S Mk3](https://www.advateklighting.com/products/t16x-s-mk3), manuals above.

The T8-S has 8 RJ45 outputs with 4 differential pairs each; the T16X-S has 16 with 2 pairs each. Both have 16 normal or 32 expanded data runs and AC mains logic power (approximately 50 VA). Neither supplies pixel power. Receivers need a local supply.

Advatek's [pairing matrix](https://www.advateklighting.com/en-us/insights/selecting-a-long-range-transmitter-and-receiver-for-your-project) distinguishes full and partial support. The switch is on the **transmitter**. Counts are per connected receiver, not per power connector.

| Transmitter | Expanded Mode | Full support | Partial support |
| --- | --- | --- | --- |
| T8-S Mk3 | OFF | R2F-S: 2 data + clock runs | R1F-S: 2 data-only runs using the expanded wiring layout; no clock |
| T8-S Mk3 | ON | R4D-S: 4 data-only runs | R2F-S: 4 data-only runs sharing 2 connectors; not recommended |
| T16X-S Mk3 | OFF | R1F-S: 1 data + clock run | None |
| T16X-S Mk3 | ON | R1F-S or R2F-S: 2 data-only runs | None |

The [R1F-S](https://cdn.sanity.io/files/3y31615s/production/b42ac26afab3f1b0a64a36a746419e733b081c10.pdf) has **one powered connector, 10 A total**. Both two-run configurations share it. The T8-S partial pairing uses the sender's normal per-run data budget, not the T16X-S expanded budget. T8-S Expanded Mode ON does not support the R1F-S. The datasheet requires output fusing if the supply can deliver more than 10 A.

## Advatek receiver protection

Each physical pixel connector has one local ground: **2** on either Mk2 receiver, **1** on the R1F-S, **2** on the R2F-S and **4** on the R4D-S. The negative pin is pin 4 on the four-pin connectors and pin 3 on the R4D-S. Expanded Mode adds no ground pins. A numbered receiver GND wired to a strip is a signal reference, not a substitute for its power return or a bond through the RJ45 link.

Both **Mk2 Long Range** and **[Mk2 Isolated](https://www.advateklighting.com/en-us/products/pixlite-long-range-isolated-receiver)** receivers accept 5-24 V DC locally, with **2 fused outputs at 7.5 A each, 15 A total**. One RJ45 input carries two standard data + clock runs or four expanded data-only runs (D1/D2 share P1; D3/D4 share P2). Only the isolated model has full galvanic isolation. The [Mk2 manual, sections 4 and 7](https://cdn.sanity.io/files/3y31615s/production/b5aa5a891c6f9aa1e4aeb76c233354ae96385dd6.pdf) recommends 5-12 V and extra cooling above 12 V.

At 5 V the planner counts 0.1 A (0.5 W) once per receiver toward the supply load and the 15 A board limit, not toward either pixel connector. No logic draw is inferred for other voltages.

The R2F-S and R4D-S V20260226 manuals (sections 5.2 and 7.1) specify **6 A maximum per physical output**. This is a hardware limit, not an 80% planning allowance. The factory 7.5 A mini-blade fuse protects against faults; it does not increase the allowable current.

| Receiver and hardware revision | Powered outputs | Maximum total |
| --- | ---: | ---: |
| [R2F-S rev 1.0](https://cdn.sanity.io/files/3y31615s/production/998c559b45c755ce42ab64e039e82d319334248e.pdf) | 2 | 12 A |
| [R4D-S rev 1.3](https://cdn.sanity.io/files/3y31615s/production/3535517b933116f3f9cdde8e9f8a84cd9dc3e66c.pdf) | 4 | 24 A |

The [February 2025 R2F-S datasheet](https://www.ac-et.com/storage/product_images/advatek/r2f_s/pixlite-r2f-s-datasheet_20250225.pdf) and [comparison guide](https://www.advateklighting.com/en-us/insights/pixlite-r4d-s-vs-pixlite-r2f-s) list 7.5 A/output and 15 A total. The planner follows the lower limits in the rev 1.0 manual and [current R2F-S datasheet](https://cdn.sanity.io/files/3y31615s/production/b9059d3661fdbc792848f426a02647cdb4f6c4f4.pdf).

The [R4D-S product table](https://www.advateklighting.com/en-us/products/r4d-s) mentions smart electronic fuses, but the rev 1.3 manual specifies replaceable mini-blade fuses. The [R4D-S datasheet](https://cdn.sanity.io/files/3y31615s/production/3929341facd967159c5defe264ae395687872bc7.pdf) also distinguishes the 7.5 A fuse rating from the 6 A output limit. Confirm the board revision before servicing.

## Falcon controllers

Sources: [F16V5 product](https://pixelcontroller.com/store/featured/88-f16v5.html), [current F16V5 manual](https://docs.google.com/document/d/1qzKcxYHLXlpACrkD7bScG88nFk8FkJ9BkniJ1VAfWSw/edit), [Falcon capability comparison spreadsheet](https://docs.google.com/spreadsheets/d/1LTQzdvSYMrRGI62KTGdh5EmUhVB9uZZMQ4iwWtK7yYk/edit#gid=2005112714), [F16V4](https://pixelcontroller.com/store/diy-controllers/70-f16v4.html), [F48V4-NS](https://pixelcontroller.com/store/discontinued-products/81-f48v4-ns.html), [F48V5](https://pixelcontroller.com/store/diy-controllers/96-f48v5.html), [F4V3](https://pixelcontroller.com/store/content/11-f4v3-pixel-controller), and the [historical original-F48 store page](https://pixelcontroller.com/store/discontinued-products/52-f16v2-beta-board.html) (despite its URL).

- **Falcon F16V5** — 16 local powered fused outputs, 1024 px each, plus 4 SmartReceiver chain RJ45 ports; total budget 32768 px including receivers. Local powered outputs are DATA/CLK; SmartReceiver outputs are clockless. Planning uses 5A/output, 30A per contiguous 8-output bank, and 60A board total. The manual's 32A input-lug absolute maximum is not used as the continuous bank-planning value.
- **Falcon F16V4** — same local power/data planning capabilities and voltage choices as the F16V5 (16 onboard powered fused outputs, 5A/output, 30A per bank, 60A board total, 32768 px total budget), plus a modeled **Board Configuration** matching the hardware setting in Falcon Status > Board Configuration ([F16V4 manual](https://docs.google.com/document/d/1449zGk1HEiQjcu6e98ebWnFBMFKUiXaFzis9QGAnfsk/edit), Table 4-1 / Appendix A; [local expansion board](https://pixelcontroller.com/store/short-range-expansion/74-f16v4-expansion-board.html), [differential expansion board](https://pixelcontroller.com/store/main/73-f16v4differentialexpansion.html)):

  | Mode | Firmware ports | Max px/port | Active SmartReceiver jacks |
  | --- | --- | --- | --- |
  | 0 | 16 local | 1024 | none |
  | 1 | 24 | 1024 | onboard RCVR1–2 |
  | 2 | 32 local (1 local expansion) | 1024 | none |
  | 3 | 40 | 704 | onboard RCVR1–2 |
  | 4 | 32 | 1024 | expansion 1 RJ45 1–4 |
  | 5 | 40 | 704 | onboard RCVR1–2 + expansion 1 RJ45 1–4 |
  | 6 | 48 local (2 local expansions) | 704 | none |
  | 7 | 48 | 704 | expansion 2 RJ45 1–4 |
  | 8 | 48 | 704 | expansion 1 RJ45 1–4 |
  | 9 | 48 | 704 | expansion 1+2 RJ45 1–4 |

  Each physical SmartReceiver RJ45 jack carries four independent numbered firmware ports, and each numbered port's pixel budget is shared by the A–F SmartReceivers on that jack (manual 4.2.9.1.18) — not one budget per whole RJ45. Modes with 40/48 firmware ports cap every port at 704 px; the same 32768 total RGB pixel budget applies in all modes. Physical expansion boards are modeled in the BOM (ribbon cable included with each board), but their pixel power is not: local expansion outputs need a separate DC feed — plan those pixel loads on a PSU or distro. In modes with mirrored onboard jacks (6, 8), RCVR1/2 mirror ports 33–40 and are not independent outputs, so no phantom receivers are offered.
- **Falcon F48V5 / F48V4-NS** — planner uses 48-port mode: 704 px/logical port, 32768 px total, 12 chain sockets, and 4 onboard local powered connectors. Hardware 32-port mode at 1024 px/port exists but is not a PixLite-style expanded mode and is not modeled. v4-NS onboard connectors are printed 45–48A and v5 connectors 1–4A; planner indices remain local 1–4 to preserve wiring. 3-wire/clockless data only.
- **Falcon F4V3** — bare board with 4 local powered outputs, 1024 px each, 4096 px total, 5/12V input, local powered DATA/CLK outputs. An optional differential add-on board can drive 8 remote strings but is neither base hardware nor a software-expanded mode and is not modeled. Actual F4V3 manual: <https://docs.google.com/document/d/1CZ1rDMsKNkaTfZemvHUTL8JH9NVjtndyzC0qlMYAOz4/edit>; the vendor product page accidentally links the F16V3 manual.
- **Original Falcon F48** — receiver-only board. Planner models the basic normal point-to-point receiver layout: 48 logical outputs, vendor-comparison upper bound 1022 px/port, 16384 px total, and 5V DC for controller logic only. Hardware actually uses three configurable 16-port groups sharing a 1024-pixel group-max budget; that group budget and older firmware-specific chaining are not automatically emulated. 3-wire/clockless data only.

## Planner-wide limitations

- Expanded mode doubles DATA outputs at half pixels per output; it never increases the number of physical fused power connectors.
- Products without a separate RGBW rating retain their generic pixel limit. Check the manual for other pixel formats.
- Falcon two-bank hardware can accept independent supplies. The planner currently groups each controller into one shared upstream DC voltage while checking per-bank current; independent bank-feed topology is not simulated.
- Optional Falcon daughterboards on models other than the F16V4, and receiver-chain hardware power injection topologies, are not automatically modeled. The F16V4's expansion boards are the exception: their data topology and BOM lines are modeled per the Board Configuration table above, while their independent DC feeds remain the user's PSU/distro planning responsibility.
- Controller logic current is not estimated in pixel-power load totals.
- AC-powered transmitters are mains loads, not DC supply/distro loads. Obsolete saved DC bindings on AC controllers are ignored by power sizing and reported by validation.
