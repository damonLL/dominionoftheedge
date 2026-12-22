import { lazy, Suspense, type ComponentProps } from "react";

// Fetch the chapter source excerpts only when someone opens the expanded log.
const Expanded = lazy(async () => ({ default: (await import("./UnderTheHood")).UnderTheHood }));

export function SignalLog(props: ComponentProps<typeof Expanded>) {
  return (
    <Suspense fallback={<div role="status" className="toast toast--fixed">Loading Signal log...</div>}>
      <Expanded {...props} />
    </Suspense>
  );
}
