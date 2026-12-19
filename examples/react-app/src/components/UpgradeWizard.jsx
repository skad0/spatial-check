import React, { useEffect, useState } from 'react';

const PLANS = {
  pro: { id: 'pro', name: 'Pro Plan', monthly: 49, seats: 'Up to 15 seats' },
  enterprise: { id: 'enterprise', name: 'Enterprise Plan', monthly: 199, seats: 'Unlimited seats + SSO' },
};

export default function UpgradeWizard({ bugMode, onClose, onComplete }) {
  const [step, setStep] = useState(1); // 1=Plan, 2=Billing, 3=Review, 4=Success
  const [selectedPlan, setSelectedPlan] = useState('pro');
  const [company, setCompany] = useState('Acme Labs');
  const [email, setEmail] = useState('billing@acme.dev');
  const [promoInput, setPromoInput] = useState('');
  const [promoApplied, setPromoApplied] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const plan = PLANS[selectedPlan];
  const subtotal = plan.monthly;
  const discount = promoApplied ? Math.round(subtotal * 0.2 * 100) / 100 : 0;
  const total = Math.round((subtotal - discount) * 100) / 100;

  function handleApplyPromo() {
    if (bugMode === 'broken-wizard') {
      // Simulated regression: promo button fails to apply SAVE20
      return;
    }
    if (promoInput.trim().toUpperCase() === 'SAVE20') {
      setPromoApplied(true);
      setErrorMsg('');
    } else {
      setPromoApplied(false);
      setErrorMsg('Invalid promo code');
    }
  }

  function handleToReview() {
    if (!company.trim()) {
      setErrorMsg('Company name is required');
      return;
    }
    if (!email.includes('@')) {
      setErrorMsg('Invalid email address');
      return;
    }
    setErrorMsg('');
    setStep(3);
  }

  function handleConfirm() {
    setStep(4);
    onComplete({ planName: plan.name, total, promoApplied });
  }

  return (
    <div
      className="backdrop"
      data-testid="upgrade-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card" role="dialog" aria-modal="true" aria-label="Upgrade workspace plan">
        <div className="dialog-head">
          <h2>Upgrade workspace plan</h2>
          <button type="button" className="btn" onClick={onClose} aria-label="Close wizard">
            Close
          </button>
        </div>

        <div className="stepper" aria-label="Upgrade steps">
          <span className={`step-pill ${step === 1 ? 'active' : ''}`}>1. Plan</span>
          <span className={`step-pill ${step === 2 ? 'active' : ''}`}>2. Billing</span>
          <span className={`step-pill ${step === 3 ? 'active' : ''}`}>3. Review</span>
          <span className={`step-pill ${step === 4 ? 'active' : ''}`}>4. Done</span>
        </div>

        {errorMsg ? (
          <div className="banner banner-error" role="alert">
            {errorMsg}
          </div>
        ) : null}

        {step === 1 && (
          <>
            <p className="muted">Choose a plan for your team workspace.</p>
            <div className="plan-options">
              {Object.values(PLANS).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="plan-option"
                  aria-pressed={selectedPlan === p.id}
                  onClick={() => setSelectedPlan(p.id)}
                >
                  <strong>{p.name}</strong>
                  <span>${p.monthly}/mo</span>
                  <span className="muted">{p.seats}</span>
                </button>
              ))}
            </div>
            <div className="dialog-footer">
              <button type="button" className="btn" onClick={onClose}>
                Cancel
              </button>
              <button type="button" className="btn btn-primary" onClick={() => setStep(2)}>
                Continue to Billing
              </button>
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <div className="field">
              <label htmlFor="wizard-company">Company name</label>
              <input
                id="wizard-company"
                className="input"
                type="text"
                value={company}
                onChange={(e) => setCompany(e.target.value)}
              />
            </div>

            <div className="field">
              <label htmlFor="wizard-email">Billing email</label>
              <input
                id="wizard-email"
                className="input"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>

            <div className="field">
              <label htmlFor="wizard-promo">Promo code</label>
              <div className="inline-row">
                <input
                  id="wizard-promo"
                  className="input"
                  type="text"
                  placeholder="Enter SAVE20"
                  value={promoInput}
                  onChange={(e) => setPromoInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleApplyPromo();
                  }}
                />
                <button type="button" className="btn" onClick={handleApplyPromo}>
                  Apply promo
                </button>
              </div>
            </div>

            {promoApplied ? (
              <div className="banner banner-success">20% discount applied (-${discount.toFixed(2)})</div>
            ) : null}

            <div className="dialog-footer">
              <button type="button" className="btn" onClick={() => setStep(1)}>
                Back
              </button>
              <button type="button" className="btn btn-primary" onClick={handleToReview}>
                Review Order
              </button>
            </div>
          </>
        )}

        {step === 3 && (
          <>
            <p className="muted">Review your subscription summary before confirming.</p>
            <div className="summary-box" data-testid="order-summary">
              <div className="summary-line">
                <span>Selected plan</span>
                <strong>{plan.name}</strong>
              </div>
              <div className="summary-line">
                <span>Company</span>
                <span>{company}</span>
              </div>
              <div className="summary-line">
                <span>Billing email</span>
                <span>{email}</span>
              </div>
              {promoApplied ? (
                <div className="summary-line">
                  <span>Promo (SAVE20)</span>
                  <span>-${discount.toFixed(2)}</span>
                </div>
              ) : null}
              <div className="summary-line">
                <strong>Total due today</strong>
                <strong>${total.toFixed(2)}/mo</strong>
              </div>
            </div>

            <div className="dialog-footer">
              <button type="button" className="btn" onClick={() => setStep(2)}>
                Back
              </button>
              <button type="button" className="btn btn-primary" onClick={handleConfirm}>
                Confirm Upgrade
              </button>
            </div>
          </>
        )}

        {step === 4 && (
          <>
            <div className="banner banner-success">Subscription upgraded to {plan.name}</div>
            <div className="summary-box">
              <div className="summary-line">
                <span>Receipt email</span>
                <span>{email}</span>
              </div>
              <div className="summary-line">
                <span>Monthly total</span>
                <strong>${total.toFixed(2)}/mo</strong>
              </div>
            </div>
            <div className="dialog-footer">
              <button type="button" className="btn btn-primary" onClick={onClose}>
                Return to Workspace
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
