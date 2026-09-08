import { cn } from "@/lib/utils";

/** Tremor-style circular progress ring (0–100). `children` renders centered. */
export function ProgressCircle({
  value,
  radius = 36,
  strokeWidth = 8,
  colorClass = "text-blue-500",
  children,
  className,
}: {
  value: number;
  radius?: number;
  strokeWidth?: number;
  colorClass?: string;
  children?: React.ReactNode;
  className?: string;
}) {
  const v = Math.max(0, Math.min(100, value));
  const r = radius - strokeWidth / 2;
  const circumference = 2 * Math.PI * r;
  const offset = circumference - (v / 100) * circumference;
  const size = radius * 2;
  return (
    <div
      className={cn("relative inline-flex items-center justify-center", className)}
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={radius}
          cy={radius}
          r={r}
          fill="transparent"
          strokeWidth={strokeWidth}
          className="stroke-muted"
        />
        <circle
          cx={radius}
          cy={radius}
          r={r}
          fill="transparent"
          strokeWidth={strokeWidth}
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          strokeLinecap="round"
          stroke="currentColor"
          className={cn("transition-[stroke-dashoffset] duration-500", colorClass)}
        />
      </svg>
      <div className="absolute inset-0 flex items-center justify-center">{children}</div>
    </div>
  );
}
