# Audited controller capabilities

This note records the hardware capabilities represented by the planner's controller inventory and the limits that are intentionally not modeled. It is not a substitute for the manufacturer manuals; verify the exact revision before ordering or installation.

## Advatek direct pixel controllers

Sources: [PixLite product comparison](https://www.advateklighting.com/pixlite-product-comparison), [user manuals](https://www.advateklighting.com/downloads/user-manuals), [expanded-mode guide](https://www.advateklighting.com/blog/guides/expanded-mode), and the linked product pages in the library.

- **PixLite 4 Rugged Mk2** — 4 powered fused pixel outputs, 680 RGB pixels each, 2720 RGB pixels total. Expanded mode is 8 DATA outputs at 340 RGB pixels each; physical power outputs remain 4. The manual rates RGBW at 512 pixels per output in normal mode and 256 in Expanded Mode. Planning uses stock 5A/output and 30A total. Hardware support for 7.5A/output requires correctly sized fuses and wiring and is not used as the default planning limit. 5V/12V only. Product: <https://www.advateklighting.com/products/shop/pixlite-4-rugged-mk2>
- **PixLite 4 Mk2** — 4 powered fused outputs, 1020 px each, 4080 px total. Expanded mode is 8 DATA outputs at 510 px each; physical power outputs remain 4. Stock planning limit 5A/output, 30A total; 7.5A/output is hardware-conditional. 24V input requires additional cooling per the manual. Product: <https://www.advateklighting.com/products/shop/pixlite-4-mk2>
- **PixLite 16 MkII** — 16 powered fused outputs, 1020 px each, 16320 px total. Expanded mode is 32 DATA outputs at 510 px each; physical power outputs remain 16. Stock 4A/output, contiguous 8-output banks limited to 32A, board total 64A. Hardware support for 7.5A/output is fuse/wiring conditional. Product: <https://www.advateklighting.com/products/shop/pixlite-16-mk2>
- **PixLite A4-S Mk3** — 4 powered outputs, 1020 px each, 4080 px total, expanded 8×510 DATA mode. Smart electronic fusing; planning limit 7A/output and 28A total. 5–24V DC input.
- **PixLite E4-S Mk3 / E16-S Mk3** — data-only outputs; pixel power is not routed through the controller. Existing data counts, expanded modes, and 5/12/24V logic-input choices are retained.
- **PixLite 16 Long Range Mk2** — transmitter-only: 8 RJ45 transmitter outputs feeding separate receivers; no direct pixel power. Existing normal/expanded data topology and 5/12/24V logic-input choices are retained. Product: <https://www.advateklighting.com/products/t16-long-range>
- **PixLite 16 Plug and Play Mk2** — AC-powered unit with a factory-selected internal 5V or 12V supply; this is not an adjustable regulator. 16 powered outputs, 1020 px each, 16320 px total; expanded 32×510 DATA mode does not add power outputs. Built-in capacity is 18.75W/output and 300W total at 5V, or 20W/output and 320.4W total at 12V. Product: <https://www.advateklighting.com/products/t16-plug-and-play>

## Advatek long-range transmitters

Sources: [T8-S](https://www.advateklighting.com/products/t8-s), [T16X-S Mk3](https://www.advateklighting.com/products/t16x-s-mk3), manuals above.

- **PixLite T8-S Mk3** — AC mains transmitter logic, approximately 50VA; no DC pixel-power input and no routed pixel power. Existing data topology, receiver compatibility, expanded mode, and 4-pair RJ45 wiring are retained.
- **PixLite T16X-S Mk3** — AC mains transmitter logic, approximately 50VA; no routed pixel power. Existing data topology, receiver compatibility, expanded mode, and 2-pair RJ45 wiring are retained.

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
- The planner uses nominal RGB pixel limits. Check the manual for lower limits on RGBW and other pixel formats.
- Falcon two-bank hardware can accept independent supplies. The planner currently groups each controller into one shared upstream DC voltage while checking per-bank current; independent bank-feed topology is not simulated.
- Optional Falcon daughterboards on models other than the F16V4, and receiver-chain hardware power injection topologies, are not automatically modeled. The F16V4's expansion boards are the exception: their data topology and BOM lines are modeled per the Board Configuration table above, while their independent DC feeds remain the user's PSU/distro planning responsibility.
- Controller logic current is not estimated in pixel-power load totals.
- AC-powered transmitters are mains loads, not DC supply/distro loads. Obsolete saved DC bindings on AC controllers are ignored by power sizing and reported by validation.
