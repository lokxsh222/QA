import { useEffect, useState } from 'react';
import { Loader2, CheckCircle, XCircle } from 'lucide-react';

/** Get the expected origin for postMessage - must match opener's origin */
function getExpectedOrigin(): string {
  return window.location.origin;
}

/**
 * OAuth callback page rendered in the popup window after Atlassian/Jira OAuth completes.
 * 
 * Security design:
 * - Does NOT send token in postMessage (avoids XSS exposure)
 * - BFF should set httpOnly session cookie instead
 * - Only signals success/failure to opener
 * - Uses explicit origin for postMessage (never '*')
 */
export default function JiraOAuthCallbackPage() {
  const [status, setStatus] = useState<'processing' | 'success' | 'error'>('processing');
  const [message, setMessage] = useState('Processing authentication...');

  useEffect(() => {
    const handleCallback = () => {
      try {
        const params = new URLSearchParams(window.location.search);
        
        // Check for error in URL first
        const error = params.get('error') || params.get('error_description');
        if (error) {
          throw new Error(error);
        }

        // Check for success indicator - BFF should pass ?success=true or similar
        // The actual auth is via httpOnly session cookie set by BFF
        const success = params.get('success') === 'true' || params.has('token') || params.has('code');
        
        if (success || !error) {
          // SECURITY: Only signal success - don't send token in postMessage
          // BFF should have set httpOnly session cookie
          if (window.opener) {
            try {
              window.opener.postMessage(
                { type: 'jira-auth-success' },
                getExpectedOrigin() // Explicit origin, never '*'
              );
            } catch (postErr) {
              console.error('Failed to postMessage to opener:', postErr);
            }
          }

          setStatus('success');
          setMessage('Authentication successful! This window will close shortly...');

          // Close popup after a brief delay
          setTimeout(() => {
            window.close();
          }, 1500);
        } else {
          // No success indicator and no error - might be misconfigured redirect
          setStatus('error');
          setMessage('Authentication status unclear. Please try again.');
        }
      } catch (err) {
        console.error('OAuth callback error:', err);
        setStatus('error');
        setMessage(err instanceof Error ? err.message : 'Authentication failed. Please try again.');

        // Notify opener of failure
        if (window.opener) {
          try {
            window.opener.postMessage(
              { type: 'jira-auth-error', error: err instanceof Error ? err.message : 'Unknown error' },
              getExpectedOrigin()
            );
          } catch (postErr) {
            console.error('Failed to postMessage error to opener:', postErr);
          }
        }
      }
    };

    handleCallback();
  }, []);

  return (
    <div className="min-h-screen bg-[#0b0b0d] text-[#fafafa] flex items-center justify-center p-6">
      <div className="text-center space-y-4">
        {status === 'processing' && (
          <Loader2 className="h-12 w-12 mx-auto text-[#d9a773] animate-spin" />
        )}
        {status === 'success' && (
          <CheckCircle className="h-12 w-12 mx-auto text-green-500" />
        )}
        {status === 'error' && (
          <XCircle className="h-12 w-12 mx-auto text-red-500" />
        )}
        <p className="text-lg font-medium">{message}</p>
        {status === 'error' && (
          <button
            onClick={() => window.close()}
            className="mt-4 px-4 py-2 bg-[#d9a773] text-[#1a1a1a] rounded-lg font-medium hover:bg-[#edc895] transition"
          >
            Close Window
          </button>
        )}
      </div>
    </div>
  );
}
