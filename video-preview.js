/* Batu Kunci — muted inline autoplay helper.
 * Autoplay is attempted only while media is near the viewport. Browsers may still block it.
 */
(function () {
  'use strict';
  const mounted = new WeakSet();
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  function withAutoplay(src) {
    try {
      const url = new URL(src, window.location.href);
      if (/drive\.google\.com$/i.test(url.hostname)) {
        url.searchParams.set('autoplay', '1');
        url.searchParams.set('mute', '1');
      }
      return url.toString();
    } catch (_) { return src; }
  }

  function mount(root = document) {
    if (!root) return;
    const nodes = [];
    if (root.matches?.('video[data-video-autoplay],iframe[data-video-preview]')) nodes.push(root);
    nodes.push(...(root.querySelectorAll?.('video[data-video-autoplay],iframe[data-video-preview]') || []));

    nodes.forEach(media => {
      if (mounted.has(media)) return;
      mounted.add(media);
      if (media.tagName === 'VIDEO') {
        media.muted = true;
        media.defaultMuted = true;
        media.autoplay = true;
        media.loop = true;
        media.playsInline = true;
        media.setAttribute('muted', '');
        media.setAttribute('autoplay', '');
        media.setAttribute('loop', '');
        media.setAttribute('playsinline', '');
        media.setAttribute('webkit-playsinline', '');
        const play = () => {
          if (reducedMotion) return;
          const attempt = media.play();
          if (attempt && typeof attempt.catch === 'function') attempt.catch(() => {});
        };
        const pause = () => { try { media.pause(); } catch (_) {} };
        if ('IntersectionObserver' in window) {
          const observer = new IntersectionObserver(entries => entries.forEach(entry => {
            if (entry.isIntersecting && entry.intersectionRatio >= .2) play();
            else pause();
          }), { threshold: [.0, .2, .55], rootMargin: '80px 0px' });
          observer.observe(media);
        } else {
          play();
        }
        media.addEventListener('loadedmetadata', () => {
          if (media.videoWidth > 0 && media.videoHeight > 0) media.style.aspectRatio = `${media.videoWidth} / ${media.videoHeight}`;
          if (media.muted) play();
        }, { once: true });
      } else {
        media.setAttribute('allow', 'autoplay; fullscreen; picture-in-picture');
        media.setAttribute('allowfullscreen', '');
        const src = media.dataset.src;
        if (!src) return;
        const load = () => {
          if (media.dataset.loaded === '1') return;
          media.src = withAutoplay(src);
          media.dataset.loaded = '1';
        };
        if ('IntersectionObserver' in window) {
          const observer = new IntersectionObserver(entries => entries.forEach(entry => {
            if (entry.isIntersecting) { load(); observer.disconnect(); }
          }), { rootMargin: '180px 0px' });
          observer.observe(media);
        } else load();
      }
    });
  }

  window.BKVideoPreview = { mount };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => mount(document), { once: true });
  else mount(document);
  const observer = new MutationObserver(records => {
    records.forEach(record => record.addedNodes.forEach(node => { if (node.nodeType === 1) mount(node); }));
  });
  if (document.documentElement) observer.observe(document.documentElement, { childList: true, subtree: true });
})();
