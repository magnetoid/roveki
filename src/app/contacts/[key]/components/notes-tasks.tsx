import type { ComponentProps } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { NotesPanel } from "@/components/customers/notes-panel";
import { TasksPanel } from "@/components/customers/tasks-panel";
import type { AssignableUser } from "@/components/customers/owner-assign";

type Notes = ComponentProps<typeof NotesPanel>["notes"];
type Tasks = ComponentProps<typeof TasksPanel>["tasks"];

export function NotesTasks({
  customerKey,
  notes,
  tasks,
  users,
  currentUserId,
  isAdmin,
}: {
  customerKey: string;
  notes: Notes;
  tasks: Tasks;
  users: AssignableUser[];
  currentUserId: number;
  isAdmin: boolean;
}) {
  return (
    <div className="mt-4 grid gap-4 lg:grid-cols-2">
      <Card>
        <CardContent className="pt-6">
          <NotesPanel
            customerKey={customerKey}
            notes={notes}
            currentUserId={currentUserId}
            isAdmin={isAdmin}
          />
        </CardContent>
      </Card>
      <Card>
        <CardContent className="pt-6">
          <TasksPanel
            customerKey={customerKey}
            tasks={tasks}
            users={users}
            currentUserId={currentUserId}
          />
        </CardContent>
      </Card>
    </div>
  );
}
