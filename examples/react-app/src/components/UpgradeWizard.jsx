import { useState } from 'react';
import { formatMoney } from '../lib/api.js';
import { isBug } from '../lib/bugs.js';
import Field from './Field.jsx';
import Modal from './Modal.jsx';

const PLANS = [
  { name: 'Pro Plan', monthly: 49, seats: 'Up to 15 seats' },
  { name: 'Enterprise Plan', monthly: 199, seats: 'Unlimited seats and SSO' },
];
const STEPS = ['Plan', 'Billing', 'Review', 'Done'];
const PROMO_RATE = 0.2;

export default function UpgradeWizard({ onClose, onUpgraded }) {
  const [step, setStep] = useState(0);
  const [plan, setPlan] = useState(PLANS[0]);
  const [company, setCompany] = useState('Acme Labs');
  const [email, setEmail] = useState('billing@acme.dev');
  const [promo, setPromo] = useState('');
  const [isPromoApplied, setPromoApplied] = useState(false);
  const [errors, setErrors] = useState({});

  const discount = isPromoApplied ? plan.monthly * PROMO_RATE : 0;
  const total = plan.monthly - discount;

  function applyPromo() {
    if (isBug('broken-wizard')) return;
    const isValid = promo.trim().toUpperCase() === 'SAVE20';
    setPromoApplied(isValid);
    setErrors({ ...errors, promo: isValid ? '' : 'This promo code is not valid' });
  }

  function reviewOrder() {
    const next = {
      company: company.trim() ? '' : 'Company name is required',
      email: email.includes('@') ? '' : 'Enter a valid email address',
    };
    setErrors(next);
    if (!next.company && !next.email) setStep(2);
  }

  function confirm() {
    onUpgraded(plan.name);
    setStep(3);
  }

  return (
    <Modal title="Upgrade workspace plan" onClose={onClose}>
      <ol className="stepper" aria-label="Progress">
        {STEPS.map((label, i) => (
          <li key={label} aria-current={i === step ? 'step' : undefined}>
            {label}
          </li>
        ))}
      </ol>

      {step === 0 && (
        <>
          <div className="plan-options">
            {PLANS.map((p) => (
              <button key={p.name} type="button" className="plan-option" aria-pressed={p === plan} onClick={() => setPlan(p)}>
                <strong>{p.name}</strong>
                <span>{formatMoney(p.monthly)} per month</span>
                <span className="muted">{p.seats}</span>
              </button>
            ))}
          </div>
          <footer className="dialog-foot">
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" onClick={() => setStep(1)}>
              Continue to billing
            </button>
          </footer>
        </>
      )}

      {step === 1 && (
        <>
          <Field label="Company name" value={company} error={errors.company} onChange={(e) => setCompany(e.target.value)} />
          <Field label="Billing email" type="email" value={email} error={errors.email} onChange={(e) => setEmail(e.target.value)} />
          <div className="field-with-action">
            <Field
              label="Promo code"
              value={promo}
              error={errors.promo}
              onChange={(e) => setPromo(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && applyPromo()}
            />
            <button type="button" className="btn" onClick={applyPromo}>
              Apply promo
            </button>
          </div>
          {isPromoApplied && (
            <p className="banner banner-success" role="status">
              20% discount applied
            </p>
          )}
          <footer className="dialog-foot">
            <button type="button" className="btn" onClick={() => setStep(0)}>
              Back
            </button>
            <button type="button" className="btn btn-primary" onClick={reviewOrder}>
              Review order
            </button>
          </footer>
        </>
      )}

      {step === 2 && (
        <>
          <dl className="summary">
            <div><dt>Plan</dt><dd>{plan.name}</dd></div>
            <div><dt>Company</dt><dd>{company}</dd></div>
            <div><dt>Billing email</dt><dd>{email}</dd></div>
            {isPromoApplied && <div><dt>Promo SAVE20</dt><dd>−{formatMoney(discount)}</dd></div>}
            <div className="summary-total"><dt>Total due today</dt><dd>{formatMoney(total)}</dd></div>
          </dl>
          <footer className="dialog-foot">
            <button type="button" className="btn" onClick={() => setStep(1)}>
              Back
            </button>
            <button type="button" className="btn btn-primary" onClick={confirm}>
              Confirm upgrade
            </button>
          </footer>
        </>
      )}

      {step === 3 && (
        <>
          <p className="banner banner-success" role="status">
            You are now on the {plan.name}
          </p>
          <p className="muted">A receipt for {formatMoney(total)} is on its way to {email}.</p>
          <footer className="dialog-foot">
            <button type="button" className="btn btn-primary" onClick={onClose}>
              Return to workspace
            </button>
          </footer>
        </>
      )}
    </Modal>
  );
}
