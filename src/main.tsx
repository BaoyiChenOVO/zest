import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

function initViewportBridge() {
  const root = document.documentElement;
  const ua = navigator.userAgent || '';
  const isIos =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (isIos) {
    root.setAttribute('data-platform', 'ios');
  }
  const standalone =
    (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    window.matchMedia?.('(display-mode: standalone)').matches;
  if (standalone) {
    root.setAttribute('data-standalone', 'true');
  }

  const syncViewport = () => {
    const vv = window.visualViewport;
    if (!vv) {
      root.style.setProperty('--vvh', `${window.innerHeight}px`);
      root.style.setProperty('--kb-inset', '0px');
      root.removeAttribute('data-keyboard-open');
      return;
    }
    const vvh = Math.max(240, Math.round(vv.height));
    const kbInset = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
    root.style.setProperty('--vvh', `${vvh}px`);
    root.style.setProperty('--kb-inset', `${kbInset}px`);
    if (kbInset > 80) {
      root.setAttribute('data-keyboard-open', 'true');
    } else {
      root.removeAttribute('data-keyboard-open');
    }
  };

  syncViewport();
  window.visualViewport?.addEventListener('resize', syncViewport);
  window.visualViewport?.addEventListener('scroll', syncViewport);
  window.addEventListener('resize', syncViewport);
  window.addEventListener('orientationchange', () => {
    window.setTimeout(syncViewport, 120);
  });
}

initViewportBridge();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
