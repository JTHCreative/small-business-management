type Props = { title: string; step: number; summary: string; items: string[] };

/** Stand-in for a section that has a place in the navigation but no screens yet. */
export function Placeholder({ title, step, summary, items }: Props) {
  return (
    <section className="page">
      <h1>{title}</h1>
      <p className="lede">{summary}</p>
      <div className="card placeholder">
        <p className="eyebrow">Planned for build step {step}</p>
        <ul>
          {items.map((i) => <li key={i}>{i}</li>)}
        </ul>
      </div>
    </section>
  );
}

export const SECTIONS: (Props & { path: string })[] = [
  { path: "orders", title: "Orders", step: 3, summary: "One inbox for every sales channel.",
    items: ["Orders from Square, Etsy and in-person sales in one list", "Status and fulfilment tracking", "Refunds and notes"] },
  { path: "inventory", title: "Inventory", step: 3, summary: "What you have, where it is, and what's running low.",
    items: ["Products and variants", "Stock by location", "Reorder alerts"] },
  { path: "money", title: "Money", step: 5, summary: "Income, costs and what's left over.",
    items: ["Income, expenses and platform fees", "Profit per product", "Exports for tax time"] },
  { path: "clients", title: "Clients", step: 9, summary: "The people who buy from you.",
    items: ["Customer list with purchase history", "Notes and tags", "Wholesale contacts"] },
  { path: "partners", title: "Partners", step: 9, summary: "Sponsorships and partnerships, and what each side owes.",
    items: ["Partner directory", "Agreements with terms and dates", "Deliverables and deadlines"] },
  { path: "social", title: "Social", step: 8, summary: "Plan what goes out and when.",
    items: ["Content calendar", "Drafts and scheduled posts", "Performance once Meta is connected"] },
  { path: "brand", title: "Brand & Media", step: 9, summary: "Your logos, photos and brand rules in one place.",
    items: ["Logo and photo library", "Colours and fonts", "Templates"] },
  { path: "legal", title: "Legal", step: 9, summary: "Contracts, licences and permits, with renewal reminders.",
    items: ["Document library", "Effective and expiry dates", "Reminders before renewals"] },
  { path: "connections", title: "Connections", step: 4, summary: "Link the platforms you already use.",
    items: ["Square, starting in step 4", "Etsy, in step 7", "Meta, in step 8", "Sync status and errors"] },
];
