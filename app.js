(function () {
  "use strict";

  var HTML_ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

  function esc(value) {
    if (value === null || value === undefined) return "";
    return String(value).replace(/[&<>"']/g, function (ch) { return HTML_ESCAPES[ch]; });
  }

  function isNum(value) {
    return typeof value === "number" && isFinite(value);
  }

  function fmtFull(value) {
    if (!isNum(value)) return "—";
    var rounded = Math.round(Math.abs(value));
    var grouped = String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return (value < 0 ? "-$" : "$") + grouped;
  }

  function fmtMoney(value) {
    if (!isNum(value)) return { text: "—", title: "" };
    var abs = Math.abs(value);
    var text;
    if (abs >= 1e9) {
      text = "$" + (value / 1e9).toFixed(2) + "B";
    } else if (abs >= 1e8) {
      text = "$" + (value / 1e6).toFixed(1) + "M";
    } else if (abs >= 1e6) {
      var millions = value / 1e6;
      text = "$" + (Math.abs(millions - Math.round(millions)) < 1e-9 ? String(Math.round(millions)) : millions.toFixed(2)) + "M";
    } else if (abs >= 1e3) {
      text = "$" + (value / 1e3).toFixed(1) + "K";
    } else {
      text = fmtFull(value);
    }
    return { text: text, title: fmtFull(value) };
  }

  function money(value) {
    var view = fmtMoney(value);
    return '<span title="' + esc(view.title) + '">' + esc(view.text) + "</span>";
  }

  function fmtPct(value) {
    if (!isNum(value)) return "n/a";
    return (value > 0 ? "+" : "") + value.toFixed(2) + "%";
  }

  function fmtMult(value) {
    return isNum(value) ? value.toFixed(3) + "×" : "—";
  }

  function fmtAge(row) {
    if (!row || row.listed_at === null || row.listed_at === undefined) return "unknown";
    return isNum(row.age_days) ? row.age_days + "d" : "unknown";
  }

  function pctCell(value) {
    if (!isNum(value)) return '<span class="muted">n/a</span>';
    return '<span class="' + (value < 0 ? "neg" : "pos") + '">' + esc(fmtPct(value)) + "</span>";
  }

  function chainsCell(chains) {
    if (!Array.isArray(chains) || chains.length === 0) return '<span class="muted">—</span>';
    var shown = chains.slice(0, 2).join(", ");
    var rest = chains.length > 2 ? " +" + (chains.length - 2) : "";
    return '<span title="' + esc(chains.join(", ")) + '">' + esc(shown) + rest + "</span>";
  }

  var SORT_VALUE = {
    implied: function (row) { return row.implied_value_usd; },
    tvl: function (row) { return row.tvl_usd; },
    change: function (row) { return row.change_7d; },
    age: function (row) { return row.age_days; }
  };

  function tieBreak(a, b) {
    if (a.slug < b.slug) return -1;
    if (a.slug > b.slug) return 1;
    return 0;
  }

  function sortRows(rows, key) {
    var read = SORT_VALUE[key] || SORT_VALUE.implied;
    return rows.slice().sort(function (a, b) {
      var av = read(a);
      var bv = read(b);
      var an = isNum(av);
      var bn = isNum(bv);
      if (!an && !bn) return tieBreak(a, b);
      if (!an) return 1;
      if (!bn) return -1;
      if (av !== bv) return bv - av;
      return tieBreak(a, b);
    });
  }

  function filterRows(rows, opts) {
    var options = opts || {};
    var query = String(options.q || "").trim().toLowerCase();
    var category = options.cat || "";
    var minTvl = Number(options.minTvl) || 0;
    return rows.filter(function (row) {
      if (category && row.category !== category) return false;
      if (minTvl > 0 && !(isNum(row.tvl_usd) && row.tvl_usd >= minTvl)) return false;
      if (query) {
        var haystack = (String(row.name || "") + " " + String(row.slug || "")).toLowerCase();
        if (haystack.indexOf(query) === -1) return false;
      }
      return true;
    });
  }

  function decomposition(row) {
    var m = row.model || {};
    var terms = [
      { key: "TVL", value: row.tvl_usd },
      { key: "multiple", value: m.multiple },
      { key: "growth", value: m.growth_multiplier },
      { key: "maturity", value: m.maturity_multiplier },
      { key: "likelihood", value: m.likelihood },
      { key: "breadth", value: m.breadth_multiplier },
      { key: "risk", value: m.risk_multiplier }
    ];
    var product = terms.reduce(function (acc, term) {
      return acc * (isNum(term.value) ? term.value : 1);
    }, 1);
    return { terms: terms, product: product, rounded: Math.max(1, Math.round(product)) };
  }

  function buildHeader(R) {
    var sourceName = String(R.source || "DefiLlama").trim().split(/\s+/)[0] || "DefiLlama";
    return '<header class="hero">' +
      '<p class="eyebrow">Pre-token intelligence · phase 1</p>' +
      "<h1>Token Radar</h1>" +
      '<p class="lede">Pre-token protocols ranked by implied launch value, computed from one frozen DefiLlama snapshot. The same function scores every row; no protocol is special-cased.</p>' +
      '<ul class="meta">' +
      "<li><b>Snapshot</b> " + esc(R.as_of) + "</li>" +
      "<li><b>Source</b> " + esc(sourceName) + "</li>" +
      "<li><b>Scanned</b> " + esc(R.total_protocols) + " protocols</li>" +
      "<li><b>Floor</b> " + money(R.floor_usd) + "</li>" +
      "<li><b>Model</b> " + esc(R.model_version) + "</li>" +
      "<li><b>Board</b> " + esc(R.board_size) + " ranked</li>" +
      "<li><b>Watchlist</b> " + esc(R.watchlist_covered) + "/" + esc(R.watchlist_size) + " covered</li>" +
      "</ul></header>";
  }

  function categoriesOf(R) {
    var seen = {};
    (R.rows || []).forEach(function (row) { if (row.category) seen[row.category] = true; });
    return Object.keys(seen).sort();
  }

  function buildControls(R) {
    var options = categoriesOf(R).map(function (cat) {
      return '<option value="' + esc(cat) + '">' + esc(cat) + "</option>";
    }).join("");
    return '<section class="controls" aria-label="Board controls">' +
      '<label>Search<input id="f-q" type="search" placeholder="name or slug" autocomplete="off"></label>' +
      '<label>Category<select id="f-cat"><option value="">All categories</option>' + options + "</select></label>" +
      '<label>Minimum TVL<select id="f-min">' +
      '<option value="0">Any TVL</option>' +
      '<option value="1000000000">$1B and up</option>' +
      '<option value="500000000">$500M and up</option>' +
      '<option value="100000000">$100M and up</option>' +
      '<option value="50000000">$50M and up</option>' +
      "</select></label>" +
      '<label>Sort by<select id="f-sort">' +
      '<option value="implied">Implied value</option>' +
      '<option value="tvl">TVL</option>' +
      '<option value="change">7-day change</option>' +
      '<option value="age">Age</option>' +
      "</select></label>" +
      '<button id="f-reset" type="button">Reset</button>' +
      "</section>";
  }

  function buildTabs(R, active) {
    var tabs = [
      ["ranked", "Ranked board", R.board_size],
      ["live", "Live tokens", R.live_size],
      ["aside", "Set aside", R.set_aside_size]
    ];
    return '<nav class="tabs" role="tablist" aria-label="Sections">' +
      tabs.map(function (tab) {
        var on = active === tab[0];
        return '<button type="button" role="tab" class="tab' + (on ? " is-active" : "") +
          '" data-tab="' + tab[0] + '" aria-selected="' + on + '">' + tab[1] +
          ' <span class="count">' + esc(tab[2]) + "</span></button>";
      }).join("") + "</nav>";
  }

  function boardHead() {
    return "<thead><tr>" +
      '<th class="rank" scope="col">Rank</th>' +
      '<th scope="col">Protocol</th>' +
      '<th scope="col">Category</th>' +
      '<th scope="col">Chains</th>' +
      '<th class="num" scope="col">TVL</th>' +
      '<th class="num" scope="col">7d</th>' +
      '<th class="num" scope="col">Age</th>' +
      '<th class="num" scope="col">Multiple</th>' +
      '<th class="num" scope="col">Implied value</th>' +
      '<th class="num" scope="col">Peer range</th>' +
      "</tr></thead>";
  }

  function peerRangeText(row) {
    var m = row.model || {};
    if (!isNum(m.peer_low_usd) || !isNum(m.peer_high_usd)) return "—";
    return fmtMoney(m.peer_low_usd).text + "–" + fmtMoney(m.peer_high_usd).text;
  }

  function buildRow(row) {
    var m = row.model || {};
    var badge = row.watchlist ? '<span class="badge" title="On the 40-slug watchlist">watchlist</span>' : "";
    var peerLabel = m.peer_range_source === "global" ? "Global p25–p75 (thin category)" : "Category p25–p75";
    return '<tr class="board-row" data-slug="' + esc(row.slug) + '" tabindex="0">' +
      '<td class="rank">' + esc(row.rank) + "</td>" +
      '<td class="proto"><span class="name">' + esc(row.name) + '</span><span class="slug">' + esc(row.slug) + badge + "</span></td>" +
      "<td>" + esc(row.category || "—") + "</td>" +
      '<td class="chains">' + chainsCell(row.chains) + "</td>" +
      '<td class="num">' + money(row.tvl_usd) + "</td>" +
      '<td class="num">' + pctCell(row.change_7d) + "</td>" +
      '<td class="num">' + esc(fmtAge(row)) + "</td>" +
      '<td class="num">' + fmtMult(m.multiple) + '<span class="peers">n=' + esc(m.multiple_peers_n) + "</span></td>" +
      '<td class="num strong">' + money(row.implied_value_usd) + "</td>" +
      '<td class="num muted"><span title="' + esc(peerLabel) + '">' + esc(peerRangeText(row)) + "</span></td>" +
      "</tr>";
  }

  function buildBoard(rows) {
    if (!rows.length) {
      return '<p class="empty-state">No protocols match these controls. Try clearing the search or category.</p>';
    }
    return '<div class="table-wrap"><table class="board"><caption class="sr-only">Ranked pre-token board</caption>' +
      boardHead() + "<tbody>" + rows.map(buildRow).join("") + "</tbody></table></div>";
  }

  function growthProvenance(row, constants) {
    var c = constants || {};
    var low = isNum(c.growth_clamp_min_pct) ? c.growth_clamp_min_pct : -30;
    var high = isNum(c.growth_clamp_max_pct) ? c.growth_clamp_max_pct : 60;
    var weight = isNum(c.growth_weight) ? c.growth_weight : 0.5;
    if (!isNum(row.change_7d)) return "7-day change is n/a, so growth is neutral at 1.000×.";
    var clamped = Math.max(low, Math.min(high, row.change_7d));
    return "7-day change " + fmtPct(row.change_7d) + ", clamped to " +
      (clamped >= 0 ? "+" : "") + clamped.toFixed(2) + "%, times weight " + weight + ".";
  }

  function maturityProvenance(row, constants) {
    var c = constants || {};
    var cap = isNum(c.maturity_cap_days) ? c.maturity_cap_days : 1095;
    var unknown = isNum(c.unknown_age_days) ? c.unknown_age_days : 365;
    if (row.listed_at === null || row.listed_at === undefined) return "Listing date unknown, so age is assumed to be " + unknown + " days.";
    var age = isNum(row.age_days) ? row.age_days : unknown;
    return "Listed " + row.listed_at + " (" + age + " days), capped at " + cap + " days.";
  }

  function likelihoodProvenance(constants) {
    var c = constants || {};
    var floor = isNum(c.likelihood_floor) ? c.likelihood_floor : 0.6;
    var span = isNum(c.likelihood_span) ? c.likelihood_span : 0.4;
    var full = isNum(c.likelihood_full_share) ? c.likelihood_full_share : 0.35;
    var phantoms = isNum(c.phantom_peers) ? c.phantom_peers : 5;
    return "Category token-bearing share, shrunk with " + phantoms + " phantom peer" + (phantoms === 1 ? "" : "s") +
      ", rescaled to [" + floor.toFixed(1) + ", " + (floor + span).toFixed(1) + "] at the " + full.toFixed(4) + " full-share threshold.";
  }

  function buildDetail(row, R) {
    var m = row.model || {};
    var constants = (R.model && R.model.constants) || {};
    var globalMedian = R.calibration_global && isNum(R.calibration_global.median_multiple) ? R.calibration_global.median_multiple : 0.1689;
    var d = decomposition(row);
    var peersN = isNum(m.multiple_peers_n) ? m.multiple_peers_n : 0;
    var formula = '<div class="formula">' +
      '<span class="term">' + esc(fmtMoney(row.tvl_usd).text) + "</span>" +
      d.terms.slice(1).map(function (term) {
        return '<span class="op">×</span><span class="term">' + (isNum(term.value) ? term.value.toFixed(4) : "—") + "</span>";
      }).join("") +
      '<span class="op">=</span><span class="total">' + esc(fmtMoney(d.rounded).text) + "</span>" +
      "</div>";

    var rawMedian = isNum(m.multiple_raw_median) ? m.multiple_raw_median.toFixed(4) + "×" : "—";
    var riskNote = (m.risk_reasons && m.risk_reasons.length) ? m.risk_reasons.join("; ") : "No risk rule applied.";
    var factors = [
      ["TVL", fmtMoney(row.tvl_usd).text, "Snapshot TVL for this protocol (" + fmtFull(row.tvl_usd) + ")."],
      ["Category multiple", fmtMult(m.multiple), "Category '" + (row.category || "none") + "' shrunk toward global " + globalMedian.toFixed(4) + "; n=" + peersN + " live peer" + (peersN === 1 ? "" : "s") + ", raw median " + rawMedian + "."],
      ["Growth", fmtMult(m.growth_multiplier), growthProvenance(row, constants)],
      ["Maturity", fmtMult(m.maturity_multiplier), maturityProvenance(row, constants)],
      ["Likelihood", isNum(m.likelihood) ? m.likelihood.toFixed(4) : "—", likelihoodProvenance(constants)],
      ["Breadth", fmtMult(m.breadth_multiplier), (Array.isArray(row.chains) ? row.chains.length : 0) + " chain(s), capped at 10; single-chain discount built in."],
      ["Risk", fmtMult(m.risk_multiplier), riskNote]
    ];
    var factorRows = factors.map(function (factor) {
      return '<tr><td class="fac">' + esc(factor[0]) + '</td><td class="val">' + esc(factor[1]) + '</td><td class="note">' + esc(factor[2]) + "</td></tr>";
    }).join("");

    var flag = "";
    if (peersN < 3) {
      flag = '<p class="flag">Thin evidence: this multiple rests on n=' + peersN + " live peer" +
        (peersN === 1 ? "" : "s") + ". The peer range falls back to global p25/p75 instead of a category range.</p>";
    }

    var peerSource = m.peer_range_source === "global" ? "global p25/p75" : "category p25/p75";
    var range = '<p class="range-line"><b>Peer range</b> ' + esc(fmtFull(m.peer_low_usd)) + " – " +
      esc(fmtFull(m.peer_high_usd)) + " (" + esc(peerSource) + "). Low and high apply the peers' p25 and p75 market-cap/TVL to this protocol's TVL.</p>";

    var farm = "";
    if (Array.isArray(row.farm_steps) && row.farm_steps.length) {
      farm = "<h3>Farm plan</h3><ol class=\"farm\">" + row.farm_steps.map(function (step) {
        return "<li>" + esc(step) + "</li>";
      }).join("") + "</ol>";
    }

    return '<section class="detail-inner" aria-label="Protocol detail">' +
      '<div class="detail-head"><div><h2>' + esc(row.name) + "</h2>" +
      '<p class="detail-sub">Rank #' + esc(row.rank) + " · " + esc(row.category || "no category") + " · " + esc(row.slug) +
      (row.watchlist ? " · watchlist" : "") + '</p></div>' +
      '<button type="button" class="detail-close" data-close="1">Close</button></div>' +
      formula +
      '<table class="decomp"><thead><tr><th>Factor</th><th>Value</th><th>Provenance</th></tr></thead><tbody>' +
      factorRows + "</tbody></table>" + flag + range + farm + "</section>";
  }

  function buildLive(R) {
    var rows = Array.isArray(R.live) ? R.live : [];
    if (!rows.length) return '<p class="empty-state">No live tokens in the snapshot.</p>';
    var body = rows.map(function (row) {
      var mcapTvl = isNum(row.mcap_tvl) ? row.mcap_tvl.toFixed(2) + "×" : "n/a";
      return "<tr>" +
        '<td class="proto"><span class="name">' + esc(row.name) + '</span><span class="slug">' + esc(row.slug) + "</span></td>" +
        "<td>" + esc(row.category || "—") + "</td>" +
        '<td class="num">' + money(row.tvl_usd) + "</td>" +
        '<td class="num">' + money(row.mcap_usd) + "</td>" +
        '<td class="num">' + esc(mcapTvl) + "</td>" +
        '<td class="num">' + pctCell(row.change_7d) + "</td>" +
        "</tr>";
    }).join("");
    return '<p class="live-note">Already trades — market value, not a model claim.</p>' +
      '<div class="table-wrap"><table class="plain"><caption class="sr-only">Live tokens</caption>' +
      '<thead><tr><th>Name</th><th>Category</th><th class="num">TVL</th><th class="num">Market cap</th><th class="num">Mcap/TVL</th><th class="num">7d</th></tr></thead>' +
      "<tbody>" + body + "</tbody></table></div>";
  }

  function buildSetAside(R) {
    var rows = Array.isArray(R.set_aside) ? R.set_aside : [];
    if (!rows.length) return '<p class="empty-state">Nothing set aside.</p>';
    var body = rows.map(function (row) {
      return "<tr>" +
        '<td class="proto"><span class="name">' + esc(row.name) + '</span><span class="slug">' + esc(row.slug) + "</span></td>" +
        "<td>" + esc(row.category || "—") + "</td>" +
        "<td>" + esc(row.reason || "—") + "</td></tr>";
    }).join("");
    return '<p class="tab-note">These protocols are excluded from the ranked board, with the reason stated. Nothing is hidden.</p>' +
      '<div class="table-wrap"><table class="plain"><caption class="sr-only">Set aside</caption>' +
      '<thead><tr><th>Name</th><th>Category</th><th>Reason</th></tr></thead><tbody>' + body + "</tbody></table></div>";
  }

  function buildFooter(R) {
    return '<footer class="foot">' +
      "<p>Implied values are this entry's own claims, computed from the sealed snapshot. Not investment advice. Snapshot frozen " + esc(R.as_of) + ".</p>" +
      '<p><span class="ver">' + esc(R.model_version) + "</span> · " + esc(R.total_protocols) + " protocols scanned · " +
      esc(R.board_size) + " ranked · " + esc(R.live_size) + " live · " + esc(R.set_aside_size) + " set aside · watchlist " +
      esc(R.watchlist_covered) + "/" + esc(R.watchlist_size) + " covered.</p></footer>";
  }

  function mount() {
    var R = window.RADAR;
    var head = document.getElementById("app-header");
    var root = document.getElementById("app");
    if (!head || !root) return;
    if (!R || !Array.isArray(R.rows)) {
      root.innerHTML = '<p class="empty-state">No radar data found. Expected window.RADAR from ../data.js.</p>';
      return;
    }

    head.innerHTML = buildHeader(R);
    root.innerHTML = buildControls(R) +
      '<div id="tabbar"></div>' +
      '<section id="panel" class="panel" aria-live="polite"></section>' +
      '<section id="detail" class="detail" aria-live="polite"></section>' +
      buildFooter(R);

    var state = { tab: "ranked", q: "", cat: "", minTvl: 0, sort: "implied", open: null };
    var tabbar = root.querySelector("#tabbar");
    var panel = root.querySelector("#panel");
    var detail = root.querySelector("#detail");
    var controls = root.querySelector(".controls");
    var qInput = root.querySelector("#f-q");
    var catInput = root.querySelector("#f-cat");
    var minInput = root.querySelector("#f-min");
    var sortInput = root.querySelector("#f-sort");
    var resetBtn = root.querySelector("#f-reset");

    function drawTabs() { tabbar.innerHTML = buildTabs(R, state.tab); }
    function drawPanel() {
      controls.hidden = state.tab !== "ranked";
      if (state.tab === "live") { panel.innerHTML = buildLive(R); return; }
      if (state.tab === "aside") { panel.innerHTML = buildSetAside(R); return; }
      var sorted = sortRows(filterRows(R.rows, state), state.sort);
      panel.innerHTML = buildBoard(sorted);
      var openRows = panel.querySelectorAll("tr.board-row");
      for (var i = 0; i < openRows.length; i += 1) {
        if (openRows[i].getAttribute("data-slug") === state.open) openRows[i].classList.add("is-open");
      }
    }
    function drawDetail() {
      if (state.tab !== "ranked" || !state.open) { detail.innerHTML = ""; return; }
      var row = R.rows.filter(function (item) { return item.slug === state.open; })[0];
      detail.innerHTML = row ? buildDetail(row, R) : "";
    }
    function draw() { drawTabs(); drawPanel(); drawDetail(); }

    tabbar.addEventListener("click", function (event) {
      var button = event.target.closest("button[data-tab]");
      if (!button) return;
      state.tab = button.getAttribute("data-tab");
      state.open = null;
      draw();
      panel.scrollIntoView({ behavior: "smooth", block: "start" });
    });

    panel.addEventListener("click", function (event) {
      var row = event.target.closest("tr.board-row");
      if (!row) return;
      state.open = row.getAttribute("data-slug");
      drawPanel();
      drawDetail();
      detail.scrollIntoView({ behavior: "smooth", block: "start" });
    });

    panel.addEventListener("keydown", function (event) {
      if (event.key !== "Enter" && event.key !== " ") return;
      var row = event.target.closest("tr.board-row");
      if (!row) return;
      event.preventDefault();
      state.open = row.getAttribute("data-slug");
      drawPanel();
      drawDetail();
    });

    detail.addEventListener("click", function (event) {
      if (event.target.closest("button[data-close]")) {
        state.open = null;
        drawPanel();
        drawDetail();
      }
    });

    qInput.addEventListener("input", function () { state.q = qInput.value; state.open = null; drawPanel(); drawDetail(); });
    catInput.addEventListener("change", function () { state.cat = catInput.value; state.open = null; drawPanel(); drawDetail(); });
    minInput.addEventListener("change", function () { state.minTvl = Number(minInput.value) || 0; state.open = null; drawPanel(); drawDetail(); });
    sortInput.addEventListener("change", function () { state.sort = sortInput.value; drawPanel(); });
    resetBtn.addEventListener("click", function () {
      state.q = ""; state.cat = ""; state.minTvl = 0; state.sort = "implied"; state.open = null;
      qInput.value = ""; catInput.value = ""; minInput.value = "0"; sortInput.value = "implied";
      draw();
    });

    draw();
  }

  var api = {
    esc: esc, isNum: isNum, fmtFull: fmtFull, fmtMoney: fmtMoney, fmtPct: fmtPct, fmtMult: fmtMult,
    fmtAge: fmtAge, sortRows: sortRows, filterRows: filterRows, decomposition: decomposition,
    buildHeader: buildHeader, buildControls: buildControls, buildTabs: buildTabs, buildBoard: buildBoard,
    buildRow: buildRow, buildDetail: buildDetail, buildLive: buildLive, buildSetAside: buildSetAside,
    buildFooter: buildFooter, mount: mount
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined" && typeof document !== "undefined" && window.RADAR) {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount);
    else mount();
  }
})();
