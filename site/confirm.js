// The one confirmation before a request goes out, for the buttons and the agent alike.
const day = (local) => new Date(`${local}:00`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
const hour = (local) => new Date(`${local}:00`).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
const short = (local) => new Date(`${local}:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
export const say = { day, hour, short, span: (slot) => `${day(slot.start)}, ${hour(slot.start)} to ${hour(slot.end)}` };

/** A small dialog. It resolves with what `build` passes to close(), or false on Escape. */
export function sheet(title, build) {
  const dialog = document.createElement("dialog");
  return new Promise((resolve) => {
    const close = (result) => { dialog.remove(); resolve(result); };
    const heading = Object.assign(document.createElement("h2"), { textContent: title, tabIndex: -1, autofocus: true });
    dialog.append(heading, ...build(close));
    dialog.addEventListener("cancel", (event) => { event.preventDefault(); close(false); });
    document.body.append(dialog);
    dialog.showModal();
  });
}

/** The question the owner is looking at in the dialog: exactly that one is sent. */
export const shown = { askId: null };

export function confirmRequest(ask, option = 1) {
  const choice = ask.options?.[option - 1];
  if (!choice) throw new Error("There is nothing to send for that yet.");
  shown.askId = ask.askId;
  const names = choice.people.join(" and ");
  return sheet(names ? `Ask ${names}?` : "Take this one yourself?", (close) => [
    Object.assign(document.createElement("p"), { className: "big", textContent: ask.label }),
    Object.assign(document.createElement("p"), { textContent: say.span(choice) }),
    Object.assign(document.createElement("p"), { className: "note", textContent: names ? "They decide on their own page. Nothing moves in anyone's calendar before they say yes." : "It goes on your calendar, and everyone's turns are updated." }),
    Object.assign(document.createElement("button"), { className: "go", textContent: names ? "Send the request" : "I've got it", onclick: () => close(true) }),
    Object.assign(document.createElement("button"), { textContent: "Not now", onclick: () => close(false) }),
  ]);
}
