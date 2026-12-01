"use client";

import { useEffect, useMemo, useState, type ReactNode, startTransition } from "react";
import { ArrowUpDownIcon, GripVerticalIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface Widget {
  id: string;
  content: ReactNode;
}

function orderWidgets(widgets: Widget[], savedOrder: string[] | null): Widget[] {
  if (!savedOrder || savedOrder.length !== widgets.length) return widgets;
  const position = new Map(savedOrder.map((id, index) => [id, index] as const));
  return [...widgets].sort((a, b) => (position.get(a.id) ?? 999) - (position.get(b.id) ?? 999));
}

export function DraggableWidgetList({ children }: { children: ReactNode[] }) {
  const defaultWidgets = useMemo(
    () =>
      // Widgets left out (null/false) are skipped, not left as empty slots.
      children.filter(Boolean).map((child, index) => ({
        id: `widget-${index}`,
        content: child,
      })),
    [children],
  );
  const [savedOrder, setSavedOrder] = useState<string[] | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const widgets = useMemo(() => orderWidgets(defaultWidgets, savedOrder), [defaultWidgets, savedOrder]);

  useEffect(() => {
    const saved = localStorage.getItem("dashboard-widget-order");
    if (saved) {
      try {
        const parsedOrder = JSON.parse(saved);
        if (Array.isArray(parsedOrder)) {
          startTransition(() => {
            setSavedOrder(parsedOrder.filter((value): value is string => typeof value === "string"));
          });
        }
      } catch {
        localStorage.removeItem("dashboard-widget-order");
      }
    }
  }, []);

  const handleDragStart = (e: React.DragEvent, id: string) => {
    e.dataTransfer.setData("text/plain", id);
    setDraggingId(id);
  };

  const handleDrop = (e: React.DragEvent, targetId: string) => {
    e.preventDefault();
    const sourceId = e.dataTransfer.getData("text/plain");
    if (sourceId === targetId) return;
    const sourceIndex = widgets.findIndex((w) => w.id === sourceId);
    const targetIndex = widgets.findIndex((w) => w.id === targetId);
    if (sourceIndex === -1 || targetIndex === -1) return;
    const next = [...widgets];
    const [removed] = next.splice(sourceIndex, 1);
    next.splice(targetIndex, 0, removed);
    const nextOrder = next.map((widget) => widget.id);
    localStorage.setItem("dashboard-widget-order", JSON.stringify(nextOrder));
    setSavedOrder(nextOrder);
    setDraggingId(null);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
  };

  function moveWidget(id: string, direction: -1 | 1) {
    const index = widgets.findIndex((widget) => widget.id === id);
    const nextIndex = index + direction;
    if (index === -1 || nextIndex < 0 || nextIndex >= widgets.length) return;
    const next = [...widgets];
    const [removed] = next.splice(index, 1);
    next.splice(nextIndex, 0, removed);
    const nextOrder = next.map((widget) => widget.id);
    localStorage.setItem("dashboard-widget-order", JSON.stringify(nextOrder));
    setSavedOrder(nextOrder);
  }

  return (
    <div className="animate-rise grid gap-4 lg:grid-cols-2">
      {widgets.map((widget, index) => (
        <div
          key={widget.id}
          draggable
          onDragStart={(e) => handleDragStart(e, widget.id)}
          onDrop={(e) => handleDrop(e, widget.id)}
          onDragOver={handleDragOver}
          onDragEnd={() => setDraggingId(null)}
          className={cn(
            // Define the card spacing var so any CardHeader/CardContent child
            // (e.g. the calendar widget) gets real horizontal padding here.
            "card-hover relative group rounded-xl border bg-card shadow-sm [--card-spacing:--spacing(4)]",
            draggingId === widget.id && "scale-[0.99] opacity-80 shadow-lg ring-1 ring-primary/20",
          )}
        >
          <div className="absolute right-3 top-3 z-10 flex items-center gap-1 rounded-md bg-background/90 p-1 opacity-0 shadow-sm ring-1 ring-border/60 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100">
            <Button
              size="icon-xs"
              variant="ghost"
              onClick={() => moveWidget(widget.id, -1)}
              aria-label="Move widget up"
              disabled={index === 0}
            >
              <ArrowUpDownIcon className="size-3.5 rotate-180 text-muted-foreground" />
            </Button>
            <span className="cursor-move rounded p-1" aria-hidden="true">
              <GripVerticalIcon className="size-4 text-muted-foreground" />
            </span>
            <Button
              size="icon-xs"
              variant="ghost"
              onClick={() => moveWidget(widget.id, 1)}
              aria-label="Move widget down"
              disabled={index === widgets.length - 1}
            >
              <ArrowUpDownIcon className="size-3.5 text-muted-foreground" />
            </Button>
          </div>
          {widget.content}
        </div>
      ))}
    </div>
  );
}
