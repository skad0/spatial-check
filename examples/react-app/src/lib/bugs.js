// `?bug=<mode>` turns on one realistic regression, so you can watch each check catch it.
// Layout regressions live in bugs.css, keyed on <html data-bug="...">; the rest ask `isBug()`.

export const BUG_MODE = new URLSearchParams(window.location.search).get('bug') || '';

if (BUG_MODE) document.documentElement.dataset.bug = BUG_MODE;

export const isBug = (mode) => BUG_MODE === mode;
