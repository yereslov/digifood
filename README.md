# formdaily

A mobile-first calorie journal with Food, Track, and Stats tabs. Daily expenditure, water, and morning weight are entered manually. Everything is stored in this browser's `localStorage`; there is no account, backend, or external data service. A JSON backup can be exported to a file or copied to the clipboard, then restored from a file or clipboard.

## Run locally

```bash
npm install
npm run dev
```

For a production build, run `npm run build`. Next.js writes the static site to `out/`, ready to host on any static web server. The app includes a web manifest and a service worker for installability and offline access after the first visit.

The first visit seeds the journal with example foods and a few days of sample entries. Use **Settings & backup → Reset data** to restore that sample journal.
