// Lowers this process — and every worker it starts — through the repository's one implementation, tools/low-priority.mjs.
// CI is exempt (the tool decides that).
//
//   node --import ./scripts/lower-priority.mjs --test --test-concurrency=8
import { lowerOwnPriority } from "../../tools/low-priority.mjs";

lowerOwnPriority();
