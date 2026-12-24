import AppShell from './components/AppShell';
// CopilotKit v2 styles are Tailwind v4 output; a virtual module (see
// vite.config.ts) hands them over as a string, bypassing our Tailwind v3
// PostCSS pipeline — injected as a <style> tag here.
// @ts-expect-error virtual module provided by copilotkitRawStyles() plugin
import cpkStyles from 'virtual:copilotkit-v2-styles';

if (!document.querySelector('style[data-copilotkit="v2-styles"]')) {
  const cpkStyleEl = document.createElement('style');
  cpkStyleEl.dataset.copilotkit = 'v2-styles';
  cpkStyleEl.textContent = cpkStyles;
  document.head.appendChild(cpkStyleEl);
}

export default AppShell;
