export const DATABASE_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>SQLite data · BTCUSD</title>
  <style>
    :root { color-scheme: dark; font-family: Inter, system-ui, sans-serif; }
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; background: #080d14; color: #eef6ff; }
    main { width: min(1500px, calc(100% - 32px)); margin: 0 auto; padding: 32px 0; }
    header, .toolbar, .pagination { display: flex; align-items: center; flex-wrap: wrap; gap: 14px; }
    header { justify-content: space-between; margin-bottom: 24px; }
    .eyebrow { color: #87a4c2; letter-spacing: .14em; font-size: 12px; text-transform: uppercase; }
    h1 { margin: 6px 0 0; font-size: clamp(24px, 5vw, 34px); }
    nav { display: flex; flex-wrap: wrap; gap: 14px; margin-top: 12px; }
    a { color: #85c7ff; text-decoration: none; }
    a:hover { text-decoration: underline; }
    section, .notice { padding: 18px; border: 1px solid #ffffff20; border-radius: 12px; background: #101b2a; }
    .notice { margin-bottom: 18px; color: #f5d38b; line-height: 1.5; }
    label { display: block; margin-bottom: 8px; color: #a9bdd3; }
    input, select, button { min-height: 40px; padding: 8px 12px; border: 1px solid #ffffff2a; border-radius: 8px; background: #0b1420; color: #eef6ff; font: inherit; }
    input { width: 100%; margin-bottom: 12px; }
    button { cursor: pointer; background: #18324d; }
    button:hover { background: #244666; }
    button.danger { border-color: #ff777755; color: #ff9a9a; }
    button:disabled { cursor: not-allowed; opacity: .5; }
    .toolbar { margin-bottom: 14px; }
    .toolbar label { margin: 0; }
    .toolbar select { min-width: 230px; }
    .toolbar #logout { margin-left: auto; }
    .muted, #status { color: #a9bdd3; }
    #error { min-height: 1.5em; margin: 10px 0; color: #ff9a9a; }
    .table-wrap { overflow: auto; max-height: 70vh; border: 1px solid #ffffff20; border-radius: 8px; }
    table { width: 100%; border-collapse: collapse; }
    th, td { min-width: 110px; max-width: 360px; padding: 9px 10px; border-bottom: 1px solid #ffffff14; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
    th { position: sticky; top: 0; background: #142337; color: #a9bdd3; font-size: 11px; text-transform: uppercase; }
    td pre { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; font: inherit; }
    th:last-child, td:last-child { min-width: 90px; }
    .pagination { justify-content: flex-end; margin-top: 12px; }
    @media (max-width: 600px) { main { width: calc(100% - 20px); padding-top: 20px; } section { padding: 12px; } .toolbar #logout { margin-left: 0; } }
  </style>
</head>
<body>
  <main>
    <header>
      <div>
        <div class="eyebrow">BTCUSD · Durable Object SQLite</div>
        <h1>Database records</h1>
        <nav><a href="/">Live price</a><a href="/candles">24-hour candles</a></nav>
      </div>
    </header>
    <div class="notice">
      Deleting a record permanently removes its audit history and cannot be undone. Order-attempt rows are retained because they prevent duplicate order submissions.
    </div>
    <section id="browser">
      <div class="toolbar">
        <label for="table-select">Table</label>
        <select id="table-select"></select>
        <button id="refresh" type="button">Refresh</button>
        <button id="logout" type="button">Lock</button>
      </div>
      <div id="status" role="status" aria-live="polite"></div>
      <div id="error" role="alert"></div>
      <div class="table-wrap">
        <table><thead id="table-head"></thead><tbody id="table-body"></tbody></table>
      </div>
      <div class="pagination">
        <button id="previous" type="button">Previous</button>
        <span id="page-label" class="muted"></span>
        <button id="next" type="button">Next</button>
      </div>
    </section>
  </main>
  <script>
    let offset = 0;
    let currentTable = "";
    let currentPrimaryKey = "";
    let currentTableDeletable = true;
    const pageSize = 50;
    const error = document.querySelector("#error");
    const status = document.querySelector("#status");
    const tableSelect = document.querySelector("#table-select");
    const smcTimestampColumns = new Set([
      "signal_time",
      "sweep_time",
      "mss_time",
      "fvg_time",
      "created_at"
    ]);
    const smcDateFormatter = new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23"
    });

    async function api(path, options = {}) {
      const response = await fetch(path, {
        ...options,
        cache: "no-store",
        credentials: "same-origin"
      });
      let result;
      try {
        result = await response.json();
      } catch {
        throw new Error("The server returned an invalid response");
      }
      if (response.status === 401) {
        location.replace("/login");
        throw new Error("Your admin session expired. Please sign in again.");
      }
      if (!response.ok) throw new Error(result.error || "Database request failed");
      return result;
    }

    async function loadTables() {
      const result = await api("/api/admin/tables");
      const previousTable = currentTable;
      tableSelect.replaceChildren();
      for (const table of result.tables) {
        const option = document.createElement("option");
        option.value = table.name;
        option.textContent = table.label + " (" + table.count + ")";
        tableSelect.append(option);
      }
      currentTable = result.tables.some(table => table.name === previousTable)
        ? previousTable
        : result.tables[0]?.name || "";
      tableSelect.value = currentTable;
      return result.tables;
    }

    function displayValue(value, column) {
      if (value === null) return "NULL";
      if (typeof value === "object") return JSON.stringify(value);
      if (
        currentTable === "smc_test_signals" &&
        smcTimestampColumns.has(column) &&
        typeof value === "number" &&
        Number.isFinite(value)
      ) {
        const milliseconds = column === "created_at" ? value : value * 1000;
        return smcDateFormatter.format(new Date(milliseconds)) + " IST";
      }
      return String(value);
    }

    async function loadTable() {
      if (!currentTable) return;
      error.textContent = "";
      const query = new URLSearchParams({
        name: currentTable,
        limit: String(pageSize),
        offset: String(offset)
      });
      const result = await api("/api/admin/table?" + query);
      if (offset > 0 && offset >= result.count) {
        offset = result.count === 0 ? 0 : Math.floor((result.count - 1) / pageSize) * pageSize;
        return loadTable();
      }
      currentPrimaryKey = result.primaryKey;
      currentTableDeletable = result.deletable !== false;
      const head = document.querySelector("#table-head");
      const body = document.querySelector("#table-body");
      head.replaceChildren();
      body.replaceChildren();
      const heading = document.createElement("tr");
      for (const column of [
        ...result.columns,
        ...(currentTableDeletable ? ["Actions"] : [])
      ]) {
        const cell = document.createElement("th");
        cell.textContent = column;
        heading.append(cell);
      }
      head.append(heading);

      for (const rowData of result.rows) {
        const row = document.createElement("tr");
        for (const column of result.columns) {
          const cell = document.createElement("td");
          const value = document.createElement("pre");
          value.textContent = displayValue(rowData[column], column);
          cell.append(value);
          row.append(cell);
        }
        if (currentTableDeletable) {
          const actionCell = document.createElement("td");
          const action = document.createElement("button");
          const isRuntime = currentTable === "paper_runtime" || currentTable === "paper_strategy_runtime";
          action.type = "button";
          action.className = "danger";
          action.textContent = isRuntime ? "Reset" : "Delete";
          action.addEventListener("click", () => removeRow(rowData, isRuntime));
          actionCell.append(action);
          row.append(actionCell);
        }
        body.append(row);
      }

      const first = result.count === 0 ? 0 : offset + 1;
      const last = Math.min(offset + result.rows.length, result.count);
      status.textContent = result.count + " rows · " + currentTable;
      document.querySelector("#page-label").textContent =
        first + "–" + last + " of " + result.count;
      document.querySelector("#previous").disabled = offset === 0;
      document.querySelector("#next").disabled = offset + pageSize >= result.count;
    }

    async function removeRow(row, isRuntime) {
      const rowKey = row[currentPrimaryKey];
      const action = isRuntime ? "reset" : "permanently delete";
      if (!window.confirm("Are you sure you want to " + action + " this " + currentTable + " row?\\n\\n" + currentPrimaryKey + ": " + displayValue(rowKey))) return;
      try {
        await api("/api/admin/row", {
          method: "DELETE",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ table: currentTable, id: rowKey })
        });
        await loadTables();
        await loadTable();
      } catch (requestError) {
        error.textContent = requestError.message;
      }
    }

    document.querySelector("#table-select").addEventListener("change", async () => {
      currentTable = tableSelect.value;
      offset = 0;
      try {
        await loadTable();
      } catch (requestError) {
        error.textContent = requestError.message;
      }
    });
    document.querySelector("#refresh").addEventListener("click", async () => {
      try {
        await loadTables();
        await loadTable();
      } catch (requestError) {
        error.textContent = requestError.message;
      }
    });
    document.querySelector("#previous").addEventListener("click", async () => {
      offset = Math.max(0, offset - pageSize);
      await loadTable().catch(requestError => { error.textContent = requestError.message; });
    });
    document.querySelector("#next").addEventListener("click", async () => {
      offset += pageSize;
      await loadTable().catch(requestError => { error.textContent = requestError.message; });
    });
    document.querySelector("#logout").addEventListener("click", async () => {
      await fetch("/api/admin/logout", {
        method: "POST",
        cache: "no-store",
        credentials: "same-origin"
      });
      location.replace("/login");
    });

    loadTables()
      .then(loadTable)
      .catch(requestError => { error.textContent = requestError.message; });
  </script>
</body>
</html>`;
