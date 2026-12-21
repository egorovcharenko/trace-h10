function fullReview(auth) {
  const button = $("fullButton"),
    note = $("fullStatus"),
    box = $("fullResult"),
    body = $("fullBody");
  let version = 0,
    running = false;
  function render(r) {
    body.replaceChildren();
    box.hidden = !r;
    if (!r) return;
    const date = (t) => new Date(t).toLocaleString();
    $("fullTitle").textContent = "Full analysis · " + date(r.at);
    const node = (tag, text, parent = body) => {
      const el = document.createElement(tag);
      el.textContent = text;
      parent.append(el);
      return el;
    };
    node(
      "p",
      r.uploads.toLocaleString() +
        " uploads · " +
        date(r.first) +
        " – " +
        date(r.last) +
        " · " +
        Math.floor(r.assessed / 60).toLocaleString() +
        " min assessed",
    );
    if (!r.beats) {
      node(
        "p",
        "No beats assessed. Check signal quality and recording length.",
      );
      return;
    }
    node(
      "p",
      r.beats.toLocaleString() +
        " beats · " +
        r.early +
        " early · " +
        r.shapeOnly +
        " shape only · " +
        r.pairs +
        " pairs · " +
        r.runs +
        " sequences",
    );
    node(
      "p",
      "Across all flags · " +
        r.ves +
        " VES · " +
        r.sves +
        " SVES · " +
        r.unknown +
        " unclassified",
    );
    node(
      "small",
      "OpenHolter review flags only. Pairs and sequences group existing flags. Gaps, recording edges and noise can affect counts.",
    );
    if (!r.links.length) return;
    node(
      "h3",
      "Recent flagged strips · " +
        r.links.length +
        " of " +
        (r.early + r.shapeOnly),
    );
    const links = node("div", "");
    links.className = "monthLinks";
    for (const [at, id, kind, detail] of r.links) {
      const b = node("button", date(at) + " · " + kind, links);
      b.onclick = run(() =>
        choose({ at, kind, detail, row: { id }, archive: true }, true),
      );
    }
  }
  async function request(path) {
    const headers = { Authorization: "Bearer " + (await auth.token()) };
    const res = await fetch("/api/data?view=full", {
      method: path ? "POST" : "GET",
      cache: "no-store",
      headers,
    });
    if (!res.ok) throw Error();
    if (!path) return res.json();
    const { ticket } = await res.json();
    if (!ticket) throw Error();
    const response = await fetch("/api/full", {
      method: "POST",
      cache: "no-store",
      headers: { Authorization: "Bearer " + ticket },
    });
    if (!response.ok) throw Error();
    return response.json();
  }
  button.onclick = async () => {
    if (!signed || running) return;
    const id = ++version;
    running = button.disabled = true;
    note.textContent =
      "Analyzing stored ECG… Keep this tab open or resume later.";
    let done = 0;
    try {
      while (signed && id === version) {
        const data = await request(true);
        if (id !== version || !signed) return;
        if (data.state === "running") {
          if (!(data.done > done)) throw Error();
          done = data.done;
          note.textContent =
            data.done +
            " of " +
            data.total +
            " uploads reviewed. Keep this tab open or resume later.";
          continue;
        }
        if (data.state === "busy")
          note.textContent = "Analysis already running. Check again shortly.";
        else if (data.state === "changed")
          note.textContent =
            "A recording changed. Run again to use the updated data.";
        else if (data.state === "empty")
          note.textContent = "No stored recordings to analyze.";
        else if (data.state === "complete") {
          render(data.report);
          box.open = true;
          box.scrollIntoView({ block: "start" });
          note.textContent = data.reused
            ? "No changes since the last full analysis."
            : "Analysis complete. Live review continues separately.";
        } else throw Error();
        break;
      }
    } catch {
      if (id === version)
        note.textContent =
          "Couldn’t finish. Run again to resume. Previous results are safe.";
    } finally {
      if (id === version) running = button.disabled = false;
    }
  };
  return async (active) => {
    const id = ++version;
    running = button.disabled = false;
    note.textContent = "";
    render(null);
    box.open = false;
    if (!active) return;
    try {
      const { report } = await request(false);
      if (version === id && signed) render(report);
    } catch {
      if (version === id)
        note.textContent = "Couldn’t load the last full analysis.";
    }
  };
}
