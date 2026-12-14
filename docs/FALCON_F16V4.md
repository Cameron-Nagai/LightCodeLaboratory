# Falcon F16v4 Board Configuration

The Falcon F16v4 Board Configuration setting matches the firmware's Status > Board Configuration setting (manual Table 4-1 and Appendix A). Local data uses numbered ports on its physical expansion header. Select a mode in Project Setup, Controllers, or the Wiring Diagram inspector.

References: [F16V4 manual](https://docs.google.com/document/d/1449zGk1HEiQjcu6e98ebWnFBMFKUiXaFzis9QGAnfsk/edit) (Table 4-1 / Appendix A), [local expansion board](https://pixelcontroller.com/store/short-range-expansion/74-f16v4-expansion-board.html), [differential expansion board](https://pixelcontroller.com/store/main/73-f16v4differentialexpansion.html).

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

Each physical SmartReceiver RJ45 jack carries four independent numbered firmware ports, and each numbered port's pixel budget is shared by the A–F SmartReceivers on that jack (manual 4.2.9.1.18) — not one budget per whole RJ45. Modes with 40/48 firmware ports cap every port at 704 px; the same 32768 total RGB pixel budget applies in all modes.

Power guidance: physical expansion boards are modeled in the BOM (ribbon cable included with each board), but their pixel power is not — local expansion outputs need a separate DC feed, so plan those pixel loads on a PSU or distro with the existing power workflow. In modes with mirrored onboard jacks (6, 8), RCVR1/2 mirror ports 33–40 and are not independent outputs, so no receiver jacks are offered for them.
