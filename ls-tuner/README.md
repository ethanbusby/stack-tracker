# LS Tuner

Companion to HP Tuners VCM Suite for a 2004 Yukon 6.0 swap and a stock 2011 Suburban. It does not connect to the PCM or flash anything.

- **Base tune:** starting values and checklist.
- **Live watch:** reads gauges from a shared VCM Scanner window and warns about knock, lean fueling, heat and injector duty.
- **Log & corrections:** turns a CSV log into VE or MAF changes to paste into VCM Editor.
- **Rounds:** compares each log with the last.

Open `index.html` in Chrome or Edge, or run `node build.js` to pack everything into one `ls-tuner.html`.

Tests: `node --test test/core.test.js` and `node test/e2e.js` (needs Playwright).

The log importer and screen reader have only been tested with simulated data. Check results against your own gauges.
