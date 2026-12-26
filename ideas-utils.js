/* Shared safe rich-text utilities for Batu Kunci ideas. */
(function () {
  'use strict';
  const ALLOWED = new Set(['P','BR','STRONG','B','EM','I','U','S','H2','H3','UL','OL','LI','BLOCKQUOTE','A']);
  const DROP = new Set(['SCRIPT','STYLE','IFRAME','OBJECT','EMBED','SVG','MATH','VIDEO','AUDIO']);
  function sanitizeHtml(input) {
    const doc = new DOMParser().parseFromString(String(input || ''), 'text/html');
    const cleanNode = node => {
      [...node.childNodes].forEach(child => {
        if (child.nodeType === Node.TEXT_NODE) return;
        if (child.nodeType !== Node.ELEMENT_NODE) { child.remove(); return; }
        const el = child;
        const tag = el.tagName;
        const savedHref = tag === 'A' ? el.getAttribute('href') || '' : '';
        cleanNode(el);
        if (!ALLOWED.has(tag)) {
          if (DROP.has(tag)) el.remove();
          else el.replaceWith(...el.childNodes);
          return;
        }
        [...el.attributes].forEach(attr => el.removeAttribute(attr.name));
        if (tag === 'A') {
          if (/^(https?:\/\/|mailto:)/i.test(savedHref)) {
            el.setAttribute('href', savedHref);
            el.setAttribute('target', '_blank');
            el.setAttribute('rel', 'noopener noreferrer');
          } else {
            el.replaceWith(...el.childNodes);
          }
        }
      });
    };
    cleanNode(doc.body);
    return doc.body.innerHTML.trim();
  }
  function plainText(input) {
    const doc = new DOMParser().parseFromString(sanitizeHtml(input), 'text/html');
    return (doc.body.textContent || '').replace(/\s+/g, ' ').trim();
  }
  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  }
  function formatDate(value) {
    if (!value) return '';
    const date = value.toDate ? value.toDate() : new Date(value);
    if (!Number.isFinite(date.getTime())) return '';
    return date.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
  }
  window.BKIdeaUtils = { sanitizeHtml, plainText, escapeHtml, formatDate };
})();
