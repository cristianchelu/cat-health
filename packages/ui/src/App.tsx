import { QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { Outlet, useMatches } from 'react-router';
import Sidebar from './components/layout/Sidebar';
import ConnectionGate from './components/layout/ConnectionGate';
import MobileNav from './components/navigation/MobileNav';
import { PetProvider } from './contexts/PetProvider';
import RegionalPreferencesProvider from './contexts/RegionalPreferencesProvider';
import { ToastProvider } from './components/ui/Toast';
import { TooltipProvider } from './components/ui/Tooltip';
import { PageMainActionFabSlot } from './components/ui/PageMainAction';
import { watchConnection } from './lib/connection';
import { createQueryClient } from './lib/queryClient';
import { matchShowsPetSelector } from './router/routeHandle';

import './App.css';

const queryClient = createQueryClient();
watchConnection();

if (import.meta.env.DEV) {
  window.__TANSTACK_QUERY_CLIENT__ = queryClient;
}

function App() {
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const showPetSelector = useMatches().some(matchShowsPetSelector);

  return (
    <QueryClientProvider client={queryClient}>
      <ConnectionGate>
        <PetProvider>
          <RegionalPreferencesProvider>
            <TooltipProvider delayDuration={300}>
              <ToastProvider>
                <div id="app">
                  <Sidebar
                    isCollapsed={isSidebarCollapsed}
                    onToggle={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
                    showPetSelector={showPetSelector}
                  />
                  <main>
                    <div id="content">
                      <Outlet />
                    </div>
                  </main>
                  {/* Sits between the scroll area and the nav on purpose — that
                  seam is what the mobile FAB anchors to. */}
                  <PageMainActionFabSlot />
                  <MobileNav />
                </div>
              </ToastProvider>
            </TooltipProvider>
          </RegionalPreferencesProvider>
        </PetProvider>
      </ConnectionGate>
    </QueryClientProvider>
  );
}

export default App;
