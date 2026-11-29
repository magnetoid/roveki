/** Static offline fallback, pre-cached by the service worker. Public route
 * (no data, no session) so the SW can cache it at install time. */
export const dynamic = "force-static";

export default function OfflinePage() {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 p-8 text-center">
      <span className="flex size-14 items-center justify-center rounded-2xl bg-slate-900 text-2xl font-medium text-teal-400">
        D°
      </span>
      <h1 className="text-14p5 font-semibold">You&apos;re offline</h1>
      <p className="max-w-sm text-sm text-muted-foreground">
        Roveki CRM needs a connection for live customer data. Check your network and try again — this page will get out
        of your way as soon as you&apos;re back online.
      </p>
    </div>
  );
}
