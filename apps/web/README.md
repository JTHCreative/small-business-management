# Web app

React + TypeScript, built with Vite. This one codebase is also what the
Android, iOS and Windows shells will wrap.

```bash
npm run dev    # from the repo root: emulators + sample data
npm run web    # from the repo root, second terminal: http://127.0.0.1:5173
```

In development the app talks to the local Firebase emulators. The sign-in
screen offers the sample accounts.

## Layout

```
src/auth/       sign-in and the current user
src/business/   which business is open, and the person's role in it
src/theme/      light / dark / match device, saved to the user's profile
src/shell/      sidebar, phone tab bar, top bar, and the assistant's chat panel
src/home/       the customizable dashboard
src/orders/     orders inbox, order detail, new order
src/clients/    client list and history
src/partners/   partners, agreements and what each side owes
src/social/     content calendar and post planner
src/brand/      brand guide and media library
src/legal/      legal documents with expiry reminders
src/money/      totals, sales chart, ledger, entries, categories, CSV export, price-per-product planning
src/inventory/  product list, product detail, new product, stock adjustment
src/data/       every read and write to Firestore; screens never call Firestore directly
src/ui/         small shared pieces: dialog, form field, filters
src/pages/      settings, and placeholders for sections not built yet
src/styles/     app.css; colours and spacing come from design/tokens.css
```

## Adding a dashboard widget

1. Write a component in `src/home/widgets/`.
2. Add an entry to `WIDGETS` in `src/home/registry.tsx` with its id, title,
   default and minimum size, and the lowest role allowed to see it.

`minRole` must match what the Firestore rules let that role read, or the
widget will show an error for people below it.
