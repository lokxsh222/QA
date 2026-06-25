import React from 'react';
import ReactDOM from 'react-dom/client';
import { Router } from 'wouter';
import { ThemeProvider } from 'next-themes';
import { TooltipProvider } from '@/components/ui/tooltip';
import { RootLayout } from './RootLayout';
import './index.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
      <TooltipProvider delayDuration={200}>
        <Router base={import.meta.env.BASE_URL}>
          <RootLayout />
        </Router>
      </TooltipProvider>
    </ThemeProvider>
  </React.StrictMode>
);
