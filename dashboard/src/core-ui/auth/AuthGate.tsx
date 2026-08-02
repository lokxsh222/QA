import React from 'react';
import { LoginPage } from '@/core-ui/pages/LoginPageWrapper';
import { SignUpPage } from '@/core-ui/pages/SignUpPageWrapper';
import { ConnectJiraPage } from '@/core-ui/pages/ConnectJiraPageWrapper';
import { useAuthStore } from '@/core-api/redux/authStore';
import { getStoredJiraAccessToken } from '@/core-api/api/axiosInstance';
import { readJiraGatePassed, setJiraGatePassed, setJiraSkipped } from '@/core-ui/utils/jiraConnectGate';

export function AuthGate({ children }: { children: React.ReactNode }) {
  const isLoggedIn = useAuthStore((s) => s.isLoggedIn);
  const logout = useAuthStore((s) => s.logout);
  const loadSession = useAuthStore((s) => s.loadSession);
  const [verified, setVerified] = React.useState(false);
  const [gatePassed, setGatePassedState] = React.useState(readJiraGatePassed);
  const [sessionRefreshing, setSessionRefreshing] = React.useState(false);
  const [authScreen, setAuthScreen] = React.useState<'signin' | 'signup'>('signin');
  const [signInEmail, setSignInEmail] = React.useState<string | undefined>();
  const [accountJustCreated, setAccountJustCreated] = React.useState(false);

  React.useEffect(() => {
    if (isLoggedIn) {
      setGatePassedState(readJiraGatePassed());
    }
  }, [isLoggedIn]);

  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const token = params.get('token');
    const oauth = params.get('oauth');

    if (token || oauth === 'error' || oauth === 'linked') {
      if (oauth === 'linked') {
        window.history.replaceState({}, '', window.location.pathname);
        setJiraGatePassed(true);
        setJiraSkipped(false);
        setGatePassedState(true);
        useAuthStore.setState({ jiraSkipped: false });
        setSessionRefreshing(true);
        void loadSession().finally(() => setSessionRefreshing(false));
      } else if (oauth === 'error') {
        window.history.replaceState({}, '', window.location.pathname);
        setGatePassedState(readJiraGatePassed());
      }
      setVerified(true);
      return;
    }

    loadSession()
      .then((ok) => {
        if (!ok && !getStoredJiraAccessToken()) logout();
      })
      .catch(() => {
        logout();
      })
      .finally(() => setVerified(true));

    const fallback = window.setTimeout(() => setVerified(true), 8_000);
    return () => window.clearTimeout(fallback);
  }, [loadSession, logout]);

  if (!verified || sessionRefreshing) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background text-muted-foreground text-sm">
        Loading session…
      </div>
    );
  }

  if (!isLoggedIn) {
    if (authScreen === 'signup') {
      return (
        <SignUpPage
          onLogInClick={() => {
            setAccountJustCreated(false);
            setAuthScreen('signin');
          }}
          onAccountCreated={(email) => {
            setSignInEmail(email);
            setAccountJustCreated(true);
            setAuthScreen('signin');
          }}
        />
      );
    }
    return (
      <LoginPage
        initialEmail={signInEmail}
        accountCreated={accountJustCreated}
        onSignUpClick={() => {
          setAccountJustCreated(false);
          setAuthScreen('signup');
        }}
      />
    );
  }

  if (!gatePassed) {
    return (
      <ConnectJiraPage
        onPassGate={() => {
          setJiraGatePassed(true);
          setGatePassedState(true);
        }}
      />
    );
  }

  return <>{children}</>;
}
