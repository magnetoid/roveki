import Link from "next/link";
import { RiArrowLeftLine } from "@/lib/icons/remix-shim";
import { requirePageUser } from "@/lib/session";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ChangePassword } from "@/components/users/change-password";
import { TwoFactor } from "@/components/users/two-factor";
import { SignOutEverywhere } from "@/components/users/sign-out-everywhere";
import { InstallAppCard } from "@/components/pwa/install-app-card";
import { CallingNumber } from "@/components/users/calling-number";
import { getUserById } from "@/lib/auth/users";
import { getUserPreferences } from "@/lib/crm/preferences";
import { getMfaPolicy } from "@/lib/settings";

export const dynamic = "force-dynamic";

export default async function AccountPage() {
  const user = await requirePageUser();
  if (!user) return null;
  const [full, mfaPolicy, prefs] = await Promise.all([
    getUserById(user.id),
    getMfaPolicy(),
    getUserPreferences(user.id),
  ]);

  return (
    <div>
      <Link
        href="/"
        className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <RiArrowLeftLine className="size-4" /> Back
      </Link>
      <PageHeader title="Your account" description={`Your profile, password and two-factor security — signed in as ${user.email}.`} />

      <div className="grid max-w-2xl gap-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Profile</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Name</span>
              <span>{user.name || "—"}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Email</span>
              <span>{user.email}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Role</span>
              <Badge variant="outline" className="capitalize">{user.role}</Badge>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Calling number</CardTitle>
            <CardDescription>
              Your own phone for click-to-call. When you start a call this number rings first, then we connect the
              client. Saved to your account, so it follows you across devices.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <CallingNumber initialPhone={prefs.operatorPhone ?? ""} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Change password</CardTitle>
            <CardDescription>Changing your password signs out every other session.</CardDescription>
          </CardHeader>
          <CardContent>
            <ChangePassword />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Two-factor authentication</CardTitle>
            <CardDescription>A time-based code from your authenticator app, required at sign-in.</CardDescription>
          </CardHeader>
          <CardContent>
            <TwoFactor enabled={Boolean(full?.mfaEnabled)} policy={mfaPolicy} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Sessions</CardTitle>
          </CardHeader>
          <CardContent>
            <SignOutEverywhere />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Install as app</CardTitle>
            <CardDescription>
              Install the CRM to your device — it opens in its own window, launches from your home screen or dock, and
              supports notifications and offline pages.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <InstallAppCard />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
