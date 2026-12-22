import { isBug } from '../lib/bugs.js';

const USAGE = [
  ['API calls', 62],
  ['Storage', 41],
  ['Seats', 20],
];

const ACTIVITY = [
  ['Marcus Chen exported the November revenue report', '12 min ago'],
  ['Invoice INV-2026-104 for Northwind Traders International Holdings is overdue', '3 h ago'],
  ['Elena Novak changed the workspace time zone to Europe/Prague', 'Yesterday'],
];

export default function Overview({ memberCount, onUpgrade }) {
  const metrics = [
    ['Monthly spend', '$297', isBug('template-leak') ? 'Invoice {{invoice.raw_id}}' : '3 active subscriptions'],
    ['Active seats', memberCount, 'Of 15 included in your plan'],
    ['Paid on time', '98%', 'Over the last 12 months'],
  ];

  return (
    <>
      <section className="card hero" data-testid="hero">
        <div>
          <h1>Workspace overview</h1>
          <p className="muted">Billing health, seats and plan usage for your team.</p>
        </div>
        <button type="button" className="btn" onClick={onUpgrade}>
          Compare plans
        </button>
      </section>

      <section className="metrics" aria-label="Key metrics">
        {metrics.map(([label, value, note]) => (
          <article key={label} className="card metric" data-testid={`metric-${label.toLowerCase().replace(/ /g, '-')}`}>
            <h2>{label}</h2>
            <p className="metric-value">{value}</p>
            <p className="muted">{note}</p>
          </article>
        ))}
      </section>

      <div className="columns">
        <section className="card stack" aria-labelledby="usage-title">
          <h2 id="usage-title">Usage this month</h2>
          {USAGE.map(([label, percent]) => (
            <div key={label} className="usage">
              <span>{label}</span>
              <span>{percent}%</span>
              <progress value={percent} max="100" aria-label={label} />
            </div>
          ))}
        </section>

        <section className="card stack" aria-labelledby="activity-title">
          <h2 id="activity-title">Recent activity</h2>
          <ul className="activity" data-testid="activity">
            {ACTIVITY.map(([text, when]) => (
              <li key={text}>
                <span>{text}</span>
                <time className="muted">{when}</time>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}
