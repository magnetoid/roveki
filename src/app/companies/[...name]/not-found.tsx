import Link from "next/link";
import { RiBuilding2Line, RiArrowLeftLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";

/** Friendly not-found for a company page — shown when no contact has that company
 * set (instead of the bare framework 404 that reads as a blank page). */
export default function CompanyNotFound() {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 py-16 text-center">
      <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <RiBuilding2Line className="size-6" />
      </span>
      <div>
        <h1 className="font-heading text-14p5 font-semibold">Company not found</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          We couldn&apos;t find a company by that name — it may have been renamed, or none of its contacts have a
          company set.
        </p>
      </div>
      <Button variant="outline" render={<Link href="/companies" />}>
        <RiArrowLeftLine className="size-4" /> All companies
      </Button>
    </div>
  );
}
