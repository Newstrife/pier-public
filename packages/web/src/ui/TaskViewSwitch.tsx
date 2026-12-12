import { Segmented } from "./Segmented.tsx";

export type TaskView = "conversation" | "flow";

/** Conversation or Flow: what a Task's page shows under its overview. */
export function TaskViewSwitch({
  view,
  onChange,
  taskRef,
}: {
  readonly view: TaskView;
  readonly onChange: (view: TaskView) => void;
  readonly taskRef: string;
}) {
  return (
    <Segmented
      label={`What to show of ${taskRef}`}
      options={["conversation", "flow"]}
      labels={{ conversation: "Conversation", flow: "Flow" }}
      value={view}
      onChange={onChange}
    />
  );
}
