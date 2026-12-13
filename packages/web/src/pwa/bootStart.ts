// Side-effect entry for `main.tsx`: starts the startup timing before any other module of the app runs.
import { startBootTiming } from "./bootTiming.ts";

startBootTiming();
