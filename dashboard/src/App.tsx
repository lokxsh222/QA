import { Router } from 'wouter';
import { APP_BASE } from '@/core-ui/utils/appBase';
import { RootLayout } from '@/core-ui/layout/RootLayout';
import { AuthGate } from '@/core-ui/auth/AuthGate';

function App() {
  return (
    <Router base={APP_BASE || undefined}>
      <AuthGate>
        <RootLayout />
      </AuthGate>
    </Router>
  );
}

export default App;
