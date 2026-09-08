import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ClinicPanel } from "@/components/customers/clinic-panel";
import type { ClinicMate, ProfileContact } from "@/lib/crm/customer-profile";

export function ClinicCard({
  clinicMates,
  contact,
  currency,
}: {
  clinicMates: ClinicMate[];
  contact: ProfileContact | null;
  currency: string;
}) {
  return clinicMates.length > 0 ? (
    <Card className="mt-4">
      <CardHeader>
        <CardTitle className="text-base">Clinic / account</CardTitle>
      </CardHeader>
      <CardContent>
        <ClinicPanel company={contact?.company ?? null} mates={clinicMates} currency={currency} />
      </CardContent>
    </Card>
  ) : null;
}
