import { Card, CardContent } from "@/components/ui/card";
import { SamplesPanel } from "@/components/customers/samples-panel";
import { TrainingPanel } from "@/components/customers/training-panel";
import type { listSamples } from "@/lib/crm/samples";
import type { listTraining } from "@/lib/growth/training";

type Samples = Awaited<ReturnType<typeof listSamples>>;
type Training = Awaited<ReturnType<typeof listTraining>>;

export function SamplesTraining({
  customerKey,
  samples,
  training,
  canEdit,
}: {
  customerKey: string;
  samples: Samples;
  training: Training;
  canEdit: boolean;
}) {
  return (
    <div className="mt-4 grid gap-4 lg:grid-cols-2">
      <Card>
        <CardContent className="pt-6">
          <SamplesPanel
            customerKey={customerKey}
            samples={samples.map((x) => ({
              id: x.id,
              product: x.product,
              sentAt: x.sentAt ? x.sentAt.toISOString() : null,
              converted: x.converted,
              note: x.note,
            }))}
            canEdit={canEdit}
          />
        </CardContent>
      </Card>
      <Card>
        <CardContent className="pt-6">
          <TrainingPanel
            customerKey={customerKey}
            training={training.map((x) => ({
              id: x.id,
              course: x.course,
              completedAt: x.completedAt ? x.completedAt.toISOString() : null,
              allowedProducts: x.allowedProducts,
              note: x.note,
            }))}
            canEdit={canEdit}
          />
        </CardContent>
      </Card>
    </div>
  );
}
