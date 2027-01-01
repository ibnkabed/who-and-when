// The front door: start a circle, or join one from an invitation.
const $ = (selector) => document.querySelector(selector);
const post = async (path, body) => (await fetch(`/start/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();
// The invitation stays after the #, so it reaches no server log on the way in.
const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
const invite = new URLSearchParams(location.hash.slice(1)).get("invite");

function handle(form, send) {
  form.onsubmit = async (event) => {
    event.preventDefault();
    const go = form.querySelector(".go");
    const wrong = form.querySelector(".wrong");
    go.disabled = true;
    wrong.textContent = "";
    try {
      const reply = await send(new FormData(form));
      if (reply.ok) { location.replace(reply.link); return; }
      wrong.textContent = reply.reason;
    } catch { wrong.textContent = "I couldn't reach the server. Please try again."; }
    go.disabled = false;
  };
}

if (location.pathname === "/join") {
  const found = await post("invitation", { invite }).catch(() => ({ reason: "I couldn't reach the server. Please try again." }));
  if (found.ok) {
    $("#join h2").textContent = `${found.from} invited you to ${found.circle}`;
    $("#join .with").textContent = `Already there: ${found.people.join(", ")}.`;
    $("#join [name=name]").value = found.name;
    handle($("#join form"), (data) => post("join", { invite, name: data.get("name") }));
    $("#join").hidden = false;
  } else {
    $("#closed").textContent = found.reason;
    $("#closed").hidden = false;
  }
} else {
  for (let i = 1; i <= 4; i++) $(".names").append(Object.assign(document.createElement("input"), { name: "person", maxLength: 24, autocomplete: "off", required: i === 1, ariaLabel: `Person ${i}`, placeholder: i === 1 ? "Name" : "Another name, if you like" }));
  handle($("#create form"), (data) => post("create", { name: data.get("name"), circle: data.get("circle"), people: data.getAll("person"), timeZone }));
  $("#create").hidden = false;
  $("#stories").hidden = false;
  // The section was hidden while the browser looked for it.
  if (location.hash === "#create") $("#create").scrollIntoView();
}
window.addEventListener("hashchange", () => location.reload());
