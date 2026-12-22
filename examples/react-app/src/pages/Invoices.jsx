import { useCallback, useEffect, useState } from 'react';
import Modal from '../components/Modal.jsx';
import { fetchInvoices, formatMoney } from '../lib/api.js';
import { isBug } from '../lib/bugs.js';

const FILTERS = ['All', 'Paid', 'Overdue'];

export default function Invoices({ onToast }) {
  const [request, setRequest] = useState({ status: 'loading', invoices: [] });
  const [filter, setFilter] = useState('All');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(null);

  const load = useCallback(() => {
    setRequest({ status: 'loading', invoices: [] });
    fetchInvoices().then(
      (invoices) => setRequest({ status: 'ready', invoices }),
      (error) => setRequest({ status: 'error', invoices: [], message: error.message }),
    );
  }, []);
  useEffect(load, [load]);

  const needle = query.trim().toLowerCase();
  const visible = request.invoices.filter(
    (inv) => (filter === 'All' || inv.status === filter) && `${inv.id} ${inv.customer}`.toLowerCase().includes(needle),
  );

  function sendReminder() {
    onToast(`Reminder sent to ${selected.customer}`);
    setSelected(null);
  }

  return (
    <section className="card stack invoices" data-filter={filter}>
      <h1>Invoices</h1>

      <div className="toolbar" data-testid="toolbar">
        <input type="search" className="input" aria-label="Search invoices" placeholder="Search by number or customer" value={query} onChange={(e) => setQuery(e.target.value)} />
        <div className="chips" role="group" aria-label="Filter by status">
          {FILTERS.map((name) => (
            <button key={name} type="button" className="chip" aria-pressed={filter === name} onClick={() => setFilter(name)}>
              {name}
            </button>
          ))}
        </div>
      </div>

      {request.status === 'loading' && (
        <div className="skeleton" role="status" aria-label="Loading invoices">
          <span /><span /><span />
        </div>
      )}

      {request.status === 'error' && (
        <div className="empty" role="alert">
          <h2>Invoices could not be loaded</h2>
          <p className="muted">{request.message}.</p>
          <button type="button" className="btn" onClick={load}>
            Try again
          </button>
        </div>
      )}

      {request.status === 'ready' && request.invoices.length === 0 && (
        <div className="empty">
          <h2>No invoices yet</h2>
          <p className="muted">Your first invoice appears here after you choose a paid plan.</p>
        </div>
      )}

      {request.status === 'ready' && request.invoices.length > 0 && visible.length === 0 && (
        <div className="empty">
          <h2>No matching invoices</h2>
          <button type="button" className="btn" onClick={() => { setQuery(''); setFilter('All'); }}>
            Clear filters
          </button>
        </div>
      )}

      {visible.length > 0 && (
        <table className="invoice-table" data-testid="invoice-table">
          <thead>
            <tr><th>Invoice</th><th>Customer</th><th>Date</th><th>Status</th><th className="num">Amount</th></tr>
          </thead>
          <tbody>
            {visible.map((inv) => (
              <tr key={inv.id} data-testid={inv.id}>
                <td>
                  <button type="button" className="link" onClick={() => setSelected(inv)}>
                    {inv.id}
                  </button>
                </td>
                <td className="customer" title={inv.customer}>{inv.customer}</td>
                <td className="muted">{inv.date}</td>
                <td><span className={`status status-${inv.status.toLowerCase()}`}>{inv.status}</span></td>
                <td className="num">{formatMoney(inv.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {selected && (
        <Modal title={`Invoice ${selected.id}`} onClose={() => setSelected(null)}>
          <dl className="summary">
            <div><dt>Customer</dt><dd>{selected.customer}</dd></div>
            <div><dt>Issued</dt><dd>{selected.date}</dd></div>
            <div><dt>Status</dt><dd>{selected.status}</dd></div>
            <div className="summary-total"><dt>Amount</dt><dd>{formatMoney(selected.amount)}</dd></div>
          </dl>
          {selected.status === 'Overdue' && !isBug('missing-button') && (
            <footer className="dialog-foot">
              <button type="button" className="btn btn-primary" onClick={sendReminder}>
                Send reminder
              </button>
            </footer>
          )}
        </Modal>
      )}
    </section>
  );
}
