import '@fontsource/instrument-sans/latin-400.css';
import '@fontsource/instrument-sans/latin-500.css';
import '@fontsource/instrument-sans/latin-600.css';
import '@fontsource/jetbrains-mono/latin-400.css';
import '@fontsource/jetbrains-mono/latin-500.css';
import './styles.css';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { Landing } from './pages/Landing.js';

// The landing page loads first and alone; every other page is its own chunk.
const router = createBrowserRouter([
  { path: '/', element: <Landing /> },
  {
    path: '/scan/:id',
    lazy: async () => ({ Component: (await import('./pages/ScanPage.js')).ScanPage }),
  },
  {
    path: '/r/:id',
    lazy: async () => ({ Component: (await import('./pages/ReportPage.js')).ReportPage }),
  },
  {
    path: '/methodology',
    lazy: async () => ({ Component: (await import('./pages/Methodology.js')).Methodology }),
  },
  {
    path: '/scanner',
    lazy: async () => ({ Component: (await import('./pages/Scanner.js')).Scanner }),
  },
  {
    path: '/privacy',
    lazy: async () => ({ Component: (await import('./pages/PrivacyPage.js')).PrivacyPage }),
  },
  { path: '*', lazy: async () => ({ Component: (await import('./pages/NotFound.js')).NotFound }) },
]);

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 60_000, refetchOnWindowFocus: false } },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
