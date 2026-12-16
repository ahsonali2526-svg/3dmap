// Before anything that builds a zod schema: see the comment in the file.
import './lib/zod-csp';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import './i18n';
import { App } from './app/app';
import { initSentry, reportReactError } from './lib/sentry';

// Error reporting is optional and loads separately; the app never waits for it.
void initSentry();

const container = document.getElementById('root');
if (container === null) throw new Error('index.html is missing <div id="root">');

createRoot(container, {
  onUncaughtError: reportReactError,
  onCaughtError: reportReactError,
}).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
