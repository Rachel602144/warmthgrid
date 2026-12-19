'use client';

import '@aws-amplify/ui-react/styles.css';
import { Authenticator } from '@aws-amplify/ui-react';
import { Amplify } from 'aws-amplify';
import Link from 'next/link';
import { config, isConfigured } from '@/lib/config';
import { Logo } from '@/components/ui/Logo';
import { ToastProvider } from '@/components/ui/kit';
import { Shell } from './Shell';

if (isConfigured) {
  Amplify.configure({
    Auth: {
      Cognito: {
        userPoolId: config.userPoolId,
        userPoolClientId: config.userPoolClientId,
        loginWith: { email: true },
        signUpVerificationMethod: 'code',
        userAttributes: { name: { required: true }, email: { required: true } },
        passwordFormat: { minLength: 8, requireLowercase: true, requireNumbers: true, requireUppercase: false, requireSpecialCharacters: false },
      },
    },
  });
}

const formFields = {
  signUp: {
    name: { label: 'Your name', placeholder: 'Shown to your coordinator and other volunteers', order: 1, isRequired: true },
    email: { order: 2 },
    password: { order: 3 },
    confirm_password: { order: 4 },
  },
};

export default function AppRoot() {
  if (!isConfigured) return <SetupNeeded />;
  return (
    <ToastProvider>
      <Authenticator
        formFields={formFields}
        components={{
          Header: () => (
            <div className="flex flex-col items-center gap-2 pb-6 pt-12">
              <Link href="/"><Logo /></Link>
              <p className="text-sm text-ink-soft">Sign in to join the blanket drive</p>
            </div>
          ),
        }}
      >
        {({ signOut }) => <Shell signOut={() => signOut?.()} />}
      </Authenticator>
    </ToastProvider>
  );
}

function SetupNeeded() {
  return (
    <div className="mx-auto max-w-xl px-5 py-20">
      <Logo />
      <h1 className="mt-6 text-2xl font-semibold">Almost there</h1>
      <p className="mt-2 text-ink-soft">
        This build has no backend configured. Set these environment variables (from the <code className="font-mono">sam deploy</code> outputs) and rebuild:
      </p>
      <pre className="mt-4 overflow-x-auto rounded-xl bg-ink p-4 font-mono text-xs text-white">
{`NEXT_PUBLIC_API_URL
NEXT_PUBLIC_USER_POOL_ID
NEXT_PUBLIC_USER_POOL_CLIENT_ID
NEXT_PUBLIC_AWS_REGION`}
      </pre>
    </div>
  );
}
