// Cascade layer order first, before any module (App, AstryxRoot) pulls in Astryx CSS that would declare its own order.
import './layers.css';
import './astryx-themes.ts';
// The components' own stylesheets, although most components are downloaded later (loads.ts): the files below win ties
// against them only by coming after them. A new component stylesheet goes here too.
import './robot.css';
import './signin.css';
import './boot.css';
import './dnd.css';
import './apple.css';
import './home.css';
import './components/pipelines/pipelines.css';
import './whiteboard.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { AstryxRoot } from './astryxRoot.tsx';
import { DialogHost } from './views.tsx';
import { registerServiceWorker } from './pushClient.ts';

registerServiceWorker();
// The browser's own bar takes the colour of the theme that is painted, which need not follow the system setting.
const paintBar = () => {
  const color = getComputedStyle(document.documentElement).getPropertyValue('--chrome').trim();
  if (color) document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((m) => { m.content = color; });
};
new MutationObserver(paintBar).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import './styles.css';
import './apple-shell.css';
import './pages.css';
import './db.css';
import './collab.css';
import './apple-public.css';
import './apple-app.css';
import './site.css';
import './notebook-app.css';
import './sidebar.css';

paintBar();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <AstryxRoot>
        <App />
        <DialogHost />
      </AstryxRoot>
    </ErrorBoundary>
  </StrictMode>,
);
