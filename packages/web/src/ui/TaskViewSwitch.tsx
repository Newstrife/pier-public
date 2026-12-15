import { Segmented } from "./Segmented.tsx";

/** `links` is the Map (T-679), which took in the Flow and the Links: the name stays the one its address uses. */
export type TaskView = "conversation" | "links";

/** Conversation or Map: what a Task's page shows under its overview. */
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
      options={["conversation", "links"]}
      labels={{ conversation: "Conversation", links: "Map" }}
      value={view}
      onChange={onChange}
    />
  );
}
