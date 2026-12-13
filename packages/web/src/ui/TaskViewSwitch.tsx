import { Segmented } from "./Segmented.tsx";

export type TaskView = "conversation" | "flow" | "links";

/** Conversation, Flow or Links: what a Task's page shows under its overview. */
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
      options={["conversation", "flow", "links"]}
      labels={{ conversation: "Conversation", flow: "Flow", links: "Links" }}
      value={view}
      onChange={onChange}
    />
  );
}
