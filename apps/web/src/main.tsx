import './styles.css';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { ToLanding } from './components/Chrome.js';

// The landing page is its own static page (index.html); a route to / inside the app leaves for it.
// Every page is its own chunk.
const router = createBrowserRouter([
  { path: '/', element: <ToLanding /> },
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
