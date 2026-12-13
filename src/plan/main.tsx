/**
 * The workspace plan page (docs/workspace-plan.md): a second entry of the
 * build, beside the editor's, opened as `plan.html?workspace=<id>`.
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import '../index.css';
import '../App.css';
import { PlanApp } from './PlanApp.tsx';
import { getStoreUrl } from '../domain/storage/storeConfig.ts';
import { resolveStoreMode } from '../collab/trusted/storeMode.ts';

void resolveStoreMode(getStoreUrl()).then(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <PlanApp />
    </StrictMode>,
  );
});
