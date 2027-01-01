// What this page's agent can do: ask the rule. It reads nothing from the page.
import { WHOSE_TURN } from "./turn.js";

export const registerActions = (actions) => actions.register(WHOSE_TURN);
