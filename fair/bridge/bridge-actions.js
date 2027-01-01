// What any other site's agent may ask here. It is a pure rule over what the caller sends:
// nothing is stored, and no person's calendar is anywhere near it.
import { WHOSE_TURN } from "../turn.js";

export const registerActions = (actions) => actions.register({ ...WHOSE_TURN, availability: "bridge", callerOrigins: ["*"] });
