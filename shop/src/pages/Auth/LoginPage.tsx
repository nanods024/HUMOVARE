import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle } from 'lucide-react';
import { getErrorMessage } from '@/api';
import { useAuth } from '@/hooks/useAuth';
import { useSeo } from '@/hooks/useSeo';
import { toast } from '@/store/toastStore';
import { AuthShell } from './AuthShell';
import { GoogleSignInButton } from '@/components/auth/GoogleSignInButton';

/**
 * Customer sign-in. Google is the only way in: there are no HUMOVARE
 * passwords to create, forget or reset. Signing in for the first time creates
 * the account, and an account first made with a password is linked to the
 * same Gmail address automatically.
 */
export function LoginPage() {
  useSeo({ title: 'Sign in', description: 'Sign in to your HUMOVARE account with Google.', noindex: true });

  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { loginWithGoogle, isAuthenticated } = useAuth();
  const [error, setError] = useState<string | null>(null);

  // Never leave an already-signed-in shopper staring at a sign-in screen.
  const redirectTo = searchParams.get('redirect') || '/account';

  useEffect(() => {
    if (isAuthenticated) navigate(redirectTo, { replace: true });
  }, [isAuthenticated, navigate, redirectTo]);

  const onGoogle = async (credential: string) => {
    setError(null);
    try {
      const session = await loginWithGoogle(credential);
      const firstName = session.user.name.split(' ')[0];
      toast.success(session.created ? `Welcome to HUMOVARE, ${firstName}` : `Welcome back, ${firstName}`);
      navigate(redirectTo, { replace: true });
    } catch (failure) {
      setError(getErrorMessage(failure, 'Google sign-in failed. Please try again.'));
    }
  };

  return (
    <AuthShell
      title="Sign in"
      subtitle="Use your Google account to track orders, request returns, keep a wishlist and check out faster. New here? The same button creates your account."
    >
      <div className="auth-stagger space-y-5">
        {error && (
          <p role="alert" className="flex animate-fade-in items-start gap-2.5 border-l-2 border-danger bg-danger/5 px-4 py-3 text-sm text-danger">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            {error}
          </p>
        )}

        <GoogleSignInButton
          onCredential={onGoogle}
          text="continue_with"
          label="Continue with Google"
          className="rounded-xl border-line transition-all duration-300 hover:-translate-y-0.5 hover:border-ink-muted hover:shadow-lg"
          fallback={
            <p role="alert" className="flex items-start gap-2.5 border-l-2 border-danger bg-danger/5 px-4 py-3 text-sm text-danger">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              Google sign-in could not load. Check your connection, allow pop-ups and third-party sign-in for this site, then refresh.
            </p>
          }
        />

        <p className="text-xs leading-relaxed text-ink-subtle">
          Already shopped with us using an email and password? Continue with Google using the same Gmail address
          — your orders, addresses and wishlist are kept.
        </p>
      </div>
    </AuthShell>
  );
}

export default LoginPage;
