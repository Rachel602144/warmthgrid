'use client';

import dynamic from 'next/dynamic';

// Auth and data are browser-only, so the app shell renders on the client.
const AppRoot = dynamic(() => import('@/components/app/AppRoot'), {
  ssr: false,
  loading: () => (
    <div className="flex min-h-screen items-center justify-center text-sm text-mute" role="status">
      Loading WarmthGrid…
    </div>
  ),
});

export default function AppPage() {
  return <AppRoot />;
}
