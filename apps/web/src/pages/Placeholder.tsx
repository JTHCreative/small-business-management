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
  { path: "connections", title: "Connections", step: 4, summary: "Link the platforms you already use.",
    items: ["Square, starting in step 4", "Etsy, in step 7", "Meta, in step 8", "Sync status and errors"] },
];
