// src/components/tremor/histogram.tsx
export function Histogram({
  data,
  color = "var(--chart-1)",
}: {
  data: { label: string; count: number }[];
  color?: string;
}) {
  if (data.length === 0) return <p className="text-sm text-muted-foreground">No data.</p>;
  const max = Math.max(...data.map((d) => d.count), 1);
  return (
    <div>
      <div className="flex h-40 items-end gap-1">
        {data.map((d) => (
          <div key={d.label} className="group relative flex h-full flex-1 items-end" title={`${d.label}: ${d.count}`}>
            <div className="w-full rounded-t" style={{ height: `${Math.max(2, (d.count / max) * 100)}%`, background: color, opacity: 0.85 }} />
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-1">
        {data.map((d) => (
          <div key={d.label} className="flex-1 truncate text-center text-[10px] text-muted-foreground">{d.label}</div>
        ))}
      </div>
    </div>
  );
}
