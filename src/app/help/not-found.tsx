import Link from "next/link";
import { RiBookOpenLine, RiArrowLeftLine } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";

/** Friendly not-found for the guides — covers a bad section slug, a bad article
 * slug, and any link to a guide that has since been renamed. Worth having its own
 * rather than the framework default, because AI answers cite guide links and a
 * pasted-around URL will eventually outlive the article it points at. */
export default function HelpNotFound() {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 py-16 text-center">
      <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <RiBookOpenLine className="size-6" />
      </span>
      <div>
        <h1 className="font-heading text-14p5 font-semibold">We couldn&apos;t find that guide</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          It may have been renamed or moved. Everything we have is listed on the main help page.
        </p>
      </div>
      <Button variant="outline" render={<Link href="/help" />}>
        <RiArrowLeftLine className="size-4" /> All guides
      </Button>
    </div>
  );
}
