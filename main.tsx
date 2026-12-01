import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/inter/latin-700.css';
import './base.css';
// Font size / family tweaks saved from the in-page style editor.
import './user-overrides.css';
import PortfolioTemplate from './components/archive/PortfolioTemplate';

const element = document.getElementById('root');
if (!element) throw new Error('Missing portfolio root');
createRoot(element).render(<StrictMode><PortfolioTemplate /></StrictMode>);

// Dev-only inline editor: click copy in the page to rewrite content.ts.
if (import.meta.env.DEV) {
  void import('./components/archive/EditLayer').then(({ default: EditLayer }) => {
    const layer = document.createElement('div');
    layer.id = 'oa-edit-root';
    document.body.appendChild(layer);
    createRoot(layer).render(<EditLayer />);
  });
}
