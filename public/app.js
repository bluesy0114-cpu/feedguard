(function () {
  "use strict";

  var scanForm = document.getElementById("scan-form");
  var input = document.getElementById("store-input");
  var button = document.getElementById("scan-btn");
  var results = document.getElementById("results");
  var card = document.getElementById("result-card");
  var leadForm = document.getElementById("lead-form");
  var leadMsg = document.getElementById("lead-msg");
  var lastStore = "";

  var LOADING_STEPS = [
    "Reading the store feed…",
    "Opening product pages…",
    "Comparing prices and stock…"
  ];

  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function money(amount, currency) {
    if (amount == null) return "—";
    var n = Number(amount);
    if (!isFinite(n)) return "—";
    var formatted = n.toFixed(2);
    return currency ? currency + " " + formatted : formatted;
  }

  function shortUrl(url) {
    try {
      var u = new URL(url);
      return (u.hostname.replace(/^www\./, "") + u.pathname).replace(/\/$/, "");
    } catch (e) {
      return url || "";
    }
  }

  function statusPill(status) {
    var labels = { ok: "Clean", mismatch: "Issue found", broken: "Dead link", unverified: "Not verified" };
    return '<span class="pill ' + status + '">' + labels[status] + "</span>";
  }

  function renderLoading() {
    results.classList.add("is-open");
    card.innerHTML =
      '<div class="state"><span class="spinner" aria-hidden="true"></span><span id="loading-text">' +
      esc(LOADING_STEPS[0]) + "</span></div>";
    var i = 1;
    window.__fgTimer = setInterval(function () {
      var el = document.getElementById("loading-text");
      if (el && LOADING_STEPS[i]) { el.textContent = LOADING_STEPS[i]; i++; }
    }, 5000);
  }

  function stopLoading() {
    if (window.__fgTimer) { clearInterval(window.__fgTimer); window.__fgTimer = null; }
  }

  function renderError(message, hint) {
    results.classList.add("is-open");
    card.innerHTML =
      '<div class="error-box"><strong>Scan could not finish.</strong><div>' + esc(message) + "</div>" +
      (hint ? '<div class="hint">' + esc(hint) + "</div>" : "") +
      "</div>";
  }

  function renderResults(data) {
    var counts = data.counts || {};
    var issueCount = (counts.mismatch || 0) + (counts.broken || 0);
    var score = Number(data.score) || 0;
    var color = score >= 90 ? "var(--good)" : score >= 70 ? "var(--warn)" : "var(--bad)";

    var rowsHtml = (data.rows || []).map(function (row) {
      var findings = row.issues.length
        ? row.issues.map(function (issue) {
            return '<div class="finding"><b>' + esc(issue.label) + "</b> — " + esc(issue.detail) + "</div>";
          }).join("")
        : '<div class="finding">Feed and page agree on price and stock.</div>';

      var feedMoney = money(row.feedPrice, row.feedCurrency || row.pageCurrency);
      var pageMoney = row.httpStatus && row.httpStatus >= 400 ? '<span class="price">HTTP ' + esc(row.httpStatus) + "</span>" : '<span class="price">' + esc(money(row.pagePrice, row.pageCurrency)) + "</span>";

      return (
        "<tr>" +
        '<td data-label="Product"><div class="p-name">' + esc(row.title) + '</div><div class="p-url">' + esc(shortUrl(row.url)) + "</div></td>" +
        '<td data-label="Feed"><span class="price">' + esc(feedMoney) + "</span></td>" +
        '<td data-label="Live page">' + pageMoney + "</td>" +
        '<td data-label="Result">' + statusPill(row.status) + findings + "</td>" +
        "</tr>"
      );
    }).join("");

    var source = data.source || {};
    var checkedLabel = source.sampled && source.totalProducts && source.sampled < source.totalProducts
      ? "Sampled " + source.sampled + " of " + source.totalProducts + " products"
      : "Checked " + (counts.checked || 0) + " products";

    var headline = issueCount === 0
      ? "No feed errors in this sample."
      : issueCount + (issueCount === 1 ? " product needs attention." : " products need attention.");

    var timeUtc = new Date(data.scannedAt).toISOString().slice(11, 16) + " UTC";
    results.classList.add("is-open");
    card.innerHTML =
      '<div class="result-head">' +
        '<div><div class="result-store">' + esc(source.store || "") + '</div><div class="result-sub">' +
          '<span class="sub-a">' + esc(checkedLabel) + '</span><span class="sub-dot"> · </span><span class="sub-b">' + esc((source.kind || "").toUpperCase()) + ' · <span class="nw">' + esc(timeUtc) + "</span></span></div></div>" +
        '<div class="score"><div><div class="score-num" style="color:' + color + '">' + score + '<span style="font-size:13px;color:var(--muted-2);font-weight:500">/100</span></div>' +
        '<div class="score-label">Feed health</div></div>' +
        '<div class="score-bar"><span style="width:' + score + "%;background:" + color + '"></span></div></div>' +
      "</div>" +
      "<table><thead><tr><th>Product</th><th>Feed</th><th>Live page</th><th>Result</th></tr></thead><tbody>" +
      rowsHtml +
      "</tbody></table>" +
      '<div class="result-foot"><p><strong style="color:var(--text)">' + esc(headline) + "</strong> " +
        "The paid plan checks every product daily and emails you when one breaks.</p>" +
        '<a class="btn" href="#early">Get early access</a></div>';
  }

  if (scanForm) {
    scanForm.addEventListener("submit", function (event) {
      event.preventDefault();
      var value = input.value.trim();
      if (!value) {
        input.focus();
        renderError("Enter a store domain or a feed URL.", "Example: yourstore.com or https://yourstore.com/feed.xml");
        return;
      }
      button.disabled = true;
      button.textContent = "Scanning…";
      renderLoading();

      fetch("/api/scan", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ input: value })
      })
        .then(function (res) {
          return res.json().then(function (body) { return { ok: res.ok, body: body }; });
        })
        .then(function (payload) {
          stopLoading();
          if (!payload.ok || !payload.body.ok) {
            var error = (payload.body && payload.body.error) || {};
            renderError(error.message || "The scan did not complete.", error.hint || "");
            return;
          }
          lastStore = payload.body.source ? payload.body.source.store : value;
          renderResults(payload.body);
          results.scrollIntoView({ behavior: "smooth", block: "start" });
        })
        .catch(function () {
          stopLoading();
          renderError("The scan did not complete.", "Check the address and try again in a moment.");
        })
        .finally(function () {
          button.disabled = false;
          button.textContent = "Run free scan";
        });
    });

    document.querySelectorAll(".chip[data-example]").forEach(function (chip) {
      chip.addEventListener("click", function () {
        input.value = chip.getAttribute("data-example");
        scanForm.requestSubmit();
      });
    });
  }

  if (leadForm) {
    leadForm.addEventListener("submit", function (event) {
      event.preventDefault();
      var email = document.getElementById("lead-email").value.trim();
      leadMsg.className = "lead-msg";
      leadMsg.textContent = "Saving…";
      fetch("/api/lead", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: email, store: lastStore, source: "landing" })
      })
        .then(function (res) { return res.json().then(function (body) { return { ok: res.ok, body: body }; }); })
        .then(function (payload) {
          if (payload.ok && payload.body.ok) {
            leadMsg.className = "lead-msg ok";
            leadMsg.textContent = "You are on the list. We will send your invite at " + email + ".";
            leadForm.reset();
          } else {
            leadMsg.className = "lead-msg err";
            leadMsg.textContent = (payload.body && payload.body.error && payload.body.error.message) || "That did not save. Try again.";
          }
        })
        .catch(function () {
          leadMsg.className = "lead-msg err";
          leadMsg.textContent = "That did not save. Try again in a moment.";
        });
    });
  }
})();
