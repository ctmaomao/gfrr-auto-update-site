// The compiled edition remains readable offline. Age its labels even when the publisher stops.
const cycleDocument = globalThis.document;
const today = new Date().toISOString().slice(0, 10);
const edition = cycleDocument.querySelector('[data-review-by]');
if (edition && today > edition.dataset.reviewBy) {
  cycleDocument.getElementById('edition-age').hidden = false;
  cycleDocument.getElementById('edition-label').textContent = '历史判读';
}
for (const label of cycleDocument.querySelectorAll('[data-expires]')) {
  if (today > label.dataset.expires) {
    label.textContent = '历史观察 · 超出时效';
    label.classList.add('cycle-stale');
  }
}
