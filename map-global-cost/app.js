const DATA_PATH = "./data/Cost_of_Living_Index_by_Country_2024.csv";

const COL = {
  COUNTRY: "Country",
  RANK: "Rank",
  COL: "Cost of Living Index",
  RENT: "Rent Index",
  COL_RENT: "Cost of Living Plus Rent Index",
  GROCERY: "Groceries Index",
  REST: "Restaurant Price Index",
  PPP: "Local Purchasing Power Index",
};

const METRIC_OPTIONS = [
  { id: "col", key: COL.COL, label: "Cost of Living", docName: "Cost of Living" },
  { id: "rent", key: COL.RENT, label: "Rent", docName: "Rent" },
  { id: "grocery", key: COL.GROCERY, label: "Groceries", docName: "Groceries" },
  { id: "rest", key: COL.REST, label: "Restaurant prices", docName: "Restaurant Prices" },
  {
    id: "affordability",
    key: null,
    label: "Affordability Score",
    docName: "Affordability Score",
    computed: true,
  },
];

const COUNTRY_NAME_FIXES = {
  "Hong Kong (China)": "Hong Kong",
  "Kosovo (Disputed Territory)": "Kosovo",
  "Trinidad And Tobago": "Trinidad and Tobago",
  "Bosnia And Herzegovina": "Bosnia and Herzegovina",
  "Czech Republic": "Czechia",
};

const BIN_LABELS = ["Very Low", "Low", "Medium", "High", "Very High"];

const COST_COLORSCALE = [
  [0, "#e8f4fc"],
  [0.2, "#e8f4fc"],
  [0.2, "#93c5fd"],
  [0.4, "#93c5fd"],
  [0.4, "#3b82f6"],
  [0.6, "#3b82f6"],
  [0.6, "#fb923c"],
  [0.8, "#fb923c"],
  [0.8, "#c2410c"],
  [1, "#c2410c"],
];

const AFFORD_COLORSCALE = [
  [0, "#b91c1c"],
  [0.2, "#b91c1c"],
  [0.2, "#f97316"],
  [0.4, "#f97316"],
  [0.4, "#eab308"],
  [0.6, "#eab308"],
  [0.6, "#22c55e"],
  [0.8, "#22c55e"],
  [0.8, "#14532d"],
  [1, "#14532d"],
];

const REQUIRED_KEYS = [
  COL.COL,
  COL.RENT,
  COL.COL_RENT,
  COL.GROCERY,
  COL.REST,
  COL.PPP,
];

const metricSelect = document.getElementById("metric-select");
const mapSubtitle = document.getElementById("map-subtitle");
const remoteCallout = document.getElementById("remote-callout");
const top10Block = document.getElementById("top10-block");
const top10List = document.getElementById("top10-list");
const legendBar = document.getElementById("legend-bar");
const legendLabels = document.getElementById("legend-labels");
const legendCaption = document.getElementById("legend-caption");
const hoverPlaceholder = document.getElementById("hover-placeholder");
const hoverDetail = document.getElementById("hover-detail");
const detailPanel = document.getElementById("detail-panel");
const detailClose = document.getElementById("detail-close");
const detailTitle = document.getElementById("detail-title");
const detailSummary = document.getElementById("detail-summary");
const detailBars = document.getElementById("detail-bars");
const mapEl = document.getElementById("map");

let cleanedRows = [];
let globalMeans = {};
let currentMetricId = "col";
let mapBuilt = false;

function parseCsv(text) {
  const lines = text.trim().split(/\r?\n/);
  const headers = lines[0].split(",");
  return lines.slice(1).map((line) => {
    const values = line.split(",");
    const row = {};
    headers.forEach((header, i) => {
      row[header] = values[i];
    });
    return row;
  });
}

function toNumber(value) {
  const n = Number.parseFloat(value);
  return Number.isFinite(n) ? n : null;
}

function normalizeCountry(country) {
  return COUNTRY_NAME_FIXES[country] || country;
}

function isRowComplete(row) {
  for (const key of REQUIRED_KEYS) {
    const v = toNumber(row[key]);
    if (v === null || v <= 0) {
      return false;
    }
  }
  return true;
}

function affordabilityValue(row) {
  const ppp = toNumber(row[COL.PPP]);
  const colRent = toNumber(row[COL.COL_RENT]);
  if (ppp === null || colRent === null || colRent === 0) {
    return null;
  }
  return ppp / colRent;
}

function metricValueForRow(row, metricId) {
  const opt = METRIC_OPTIONS.find((m) => m.id === metricId);
  if (!opt) {
    return null;
  }
  if (opt.computed) {
    return affordabilityValue(row);
  }
  return toNumber(row[opt.key]);
}

function computeGlobalMeans(rows) {
  const sums = {};
  const counts = {};
  for (const key of REQUIRED_KEYS) {
    sums[key] = 0;
    counts[key] = 0;
  }
  for (const row of rows) {
    for (const key of REQUIRED_KEYS) {
      const v = toNumber(row[key]);
      if (v !== null) {
        sums[key] += v;
        counts[key] += 1;
      }
    }
  }
  const means = {};
  for (const key of REQUIRED_KEYS) {
    means[key] = counts[key] ? sums[key] / counts[key] : 0;
  }
  return means;
}

function quantileBins(values) {
  const n = values.length;
  if (n === 0) {
    return { bins: [], binRanges: [] };
  }
  const indexed = values.map((v, i) => ({ v, i }));
  indexed.sort((a, b) => a.v - b.v);
  const bins = new Array(n);
  indexed.forEach((item, rank) => {
    const bin = Math.min(4, Math.floor((rank / n) * 5));
    bins[item.i] = bin;
  });
  const binRanges = [[], [], [], [], []];
  for (let i = 0; i < n; i++) {
    binRanges[bins[i]].push(values[i]);
  }
  const rangeStrings = binRanges.map((arr) => {
    if (!arr.length) {
      return "—";
    }
    const lo = Math.min(...arr);
    const hi = Math.max(...arr);
    return `${lo.toFixed(1)} – ${hi.toFixed(1)}`;
  });
  return { bins, binRanges: rangeStrings };
}

function affordCategory(score) {
  if (score > 1) {
    return { cls: "afford-comfortable", text: "Comfortable (score > 1.0)" };
  }
  if (score >= 0.7) {
    return { cls: "afford-moderate", text: "Moderate (0.7 – 1.0)" };
  }
  return { cls: "afford-stretched", text: "Stretched (< 0.7)" };
}

function getMetricOption(id) {
  return METRIC_OPTIONS.find((m) => m.id === id);
}

function updateSubtitle(metricId) {
  const opt = getMetricOption(metricId);
  const name = opt.docName;
  if (metricId === "affordability") {
    mapSubtitle.textContent = `Color shows ${name} (Local Purchasing Power ÷ Cost of Living + Rent). Higher means local wages cover local costs better. Hover for details.`;
  } else {
    mapSubtitle.textContent = `Color shows ${name} relative to NYC = 100. Hover over a country for details.`;
  }
}

function updateRemoteCallout(metricId) {
  const show = metricId === "affordability";
  remoteCallout.hidden = !show;
}

function updateTop10(metricId) {
  if (metricId !== "affordability") {
    top10Block.hidden = true;
    return;
  }
  top10Block.hidden = false;
  const scored = cleanedRows
    .map((row) => ({
      name: row[COL.COUNTRY],
      score: affordabilityValue(row),
    }))
    .filter((x) => x.score !== null)
    .sort((a, b) => b.score - a.score)
    .slice(0, 10);
  top10List.innerHTML = scored
    .map((x, idx) => `<li> ${x.name} - ${x.score.toFixed(2)}</li>`)
    .join("");
}

function updateLegend(metricId, binRangeStrings) {
  const isAfford = metricId === "affordability";
  legendCaption.textContent = isAfford
    ? "Affordability uses equal-frequency bins (quintiles): greener = money goes further."
    : "Bins use equal-frequency quantiles (quintiles) so outliers do not wash out variation.";
  legendBar.style.background = isAfford
    ? "linear-gradient(90deg, #b91c1c, #f97316, #eab308, #22c55e, #14532d)"
    : "linear-gradient(90deg, #e8f4fc, #93c5fd, #3b82f6, #fb923c, #c2410c)";
  legendLabels.innerHTML = BIN_LABELS.map(
    (label, i) => `<li><strong>${label}:</strong> ${binRangeStrings[i]}</li>`
  ).join("");
}

function buildHoverText(row, metricId) {
  const opt = getMetricOption(metricId);
  const aff = affordabilityValue(row);
  const affTag = aff !== null ? affordCategory(aff) : null;
  const lines = [
    `<b>${row[COL.COUNTRY]}</b>`,
    `Rank: ${row[COL.RANK]}`,
    `<br><b>All indices (NYC = 100)</b>`,
    `Cost of Living: ${toNumber(row[COL.COL]).toFixed(1)}`,
    `Rent: ${toNumber(row[COL.RENT]).toFixed(1)}`,
    `Cost of Living + Rent: ${toNumber(row[COL.COL_RENT]).toFixed(1)}`,
    `Groceries: ${toNumber(row[COL.GROCERY]).toFixed(1)}`,
    `Restaurant prices: ${toNumber(row[COL.REST]).toFixed(1)}`,
    `Local purchasing power: ${toNumber(row[COL.PPP]).toFixed(1)}`,
  ];
  if (aff !== null) {
    lines.push(
      `<br><b>Affordability Score:</b> ${aff.toFixed(2)}`,
      affTag ? `<span style="color:${affTag.cls === "afford-comfortable" ? "#166534" : affTag.cls === "afford-moderate" ? "#854d0e" : "#991b1b"}">${affTag.text}</span>` : ""
    );
  }
  lines.push(`<br><b>Map metric (${opt.label}):</b> ${metricValueForRow(row, metricId).toFixed(metricId === "affordability" ? 2 : 1)}`);
  return lines.join("<br>");
}

function renderHoverSidebar(row, metricId) {
  hoverPlaceholder.hidden = true;
  hoverDetail.hidden = false;
  const opt = getMetricOption(metricId);
  const aff = affordabilityValue(row);
  const affHtml =
    aff !== null
      ? `<p><strong>Affordability Score:</strong> ${aff.toFixed(2)} <span class="afford-tag ${affordCategory(aff).cls}">${affordCategory(aff).text}</span></p>`
      : "";
  const rowsHtml = [
    [COL.COL, "Cost of Living"],
    [COL.RENT, "Rent"],
    [COL.COL_RENT, "Cost of Living + Rent"],
    [COL.GROCERY, "Groceries"],
    [COL.REST, "Restaurant prices"],
    [COL.PPP, "Local purchasing power"],
  ]
    .map(([key, label]) => {
      const highlight =
        !opt.computed && opt.key === key;
      const cls = highlight ? ' class="highlight"' : "";
      return `<tr${cls}><td>${label}</td><td>${toNumber(row[key]).toFixed(1)}</td></tr>`;
    })
    .join("");
  const affordRow =
    opt.computed && aff !== null
      ? `<tr class="highlight"><td>Affordability (PP ÷ Living+Rent)</td><td>${aff.toFixed(2)}</td></tr>`
      : "";
  hoverDetail.innerHTML = `
    <p><strong>${row[COL.COUNTRY]}</strong> (Rank ${row[COL.RANK]})</p>
    ${affHtml}
    <table>
      <thead><tr><th>Metric</th><th>Value</th></tr></thead>
      <tbody>${rowsHtml}${affordRow}</tbody>
    </table>
    <p><strong>Selected for map coloring:</strong> ${opt.label} → ${metricValueForRow(row, metricId).toFixed(metricId === "affordability" ? 2 : 1)}</p>
  `;
}

function clearHoverSidebar() {
  hoverPlaceholder.hidden = false;
  hoverDetail.hidden = true;
  hoverDetail.innerHTML = "";
}

function findRowByMapLocation(location) {
  return cleanedRows.find((r) => normalizeCountry(r[COL.COUNTRY]) === location);
}

function renderMap(metricId) {
  const opt = getMetricOption(metricId);
  const values = cleanedRows.map((row) => metricValueForRow(row, metricId));
  const { bins, binRanges } = quantileBins(values);
  updateLegend(metricId, binRanges);

  const locations = cleanedRows.map((r) => normalizeCountry(r[COL.COUNTRY]));
  const hoverTexts = cleanedRows.map((r) => buildHoverText(r, metricId));
  const colorscale = metricId === "affordability" ? AFFORD_COLORSCALE : COST_COLORSCALE;

  const trace = {
    type: "choropleth",
    locationmode: "country names",
    locations,
    z: bins,
    text: hoverTexts,
    hoverinfo: "text",
    zmin: 0,
    zmax: 4,
    colorscale,
    marker: {
      line: { color: "#ffffff", width: 0.35 },
    },
    colorbar: {
      title: opt.label,
      tickmode: "array",
      tickvals: [0, 1, 2, 3, 4],
      ticktext: BIN_LABELS,
      len: 0.55,
    },
  };

  const layout = {
    title: `${opt.label} by country (quantile-colored)`,
    margin: { l: 0, r: 10, t: 40, b: 0 },
    paper_bgcolor: "#ffffff",
    geo: {
      projection: { type: "natural earth" },
      showframe: false,
      showcoastlines: true,
      coastlinecolor: "#94a3b8",
      bgcolor: "#f1f5f9",
      showland: true,
      landcolor: "#e2e8f0",
      showocean: true,
      oceancolor: "#e8f4fc",
    },
  };

  const config = { responsive: true, displayModeBar: false };

  if (!mapBuilt) {
    Plotly.newPlot(mapEl, [trace], layout, config);
    mapBuilt = true;
  } else {
    Plotly.react(mapEl, [trace], layout, {
      ...config,
      transition: { duration: 300, easing: "cubic-in-out" },
    });
  }
}

function narrativeSummary(row) {
  const col = toNumber(row[COL.COL]);
  const ppp = toNumber(row[COL.PPP]);
  const aff = affordabilityValue(row);
  const vsCol = col < globalMeans[COL.COL] ? "below-average" : "above-average";
  const pppWord = ppp >= globalMeans[COL.PPP] ? "stronger" : "weaker";
  return `${row[COL.COUNTRY]} shows ${vsCol} headline costs with ${pppWord} local purchasing power versus the dataset average. Affordability score ${aff !== null ? aff.toFixed(2) : "n/a"} compares local wages to local living plus rent costs.`;
}

function openDetailForRow(row) {
  detailTitle.textContent = row[COL.COUNTRY];
  detailSummary.textContent = narrativeSummary(row);
  const keys = [
    [COL.COL, "Cost of Living"],
    [COL.RENT, "Rent"],
    [COL.COL_RENT, "Cost of Living + Rent"],
    [COL.GROCERY, "Groceries"],
    [COL.REST, "Restaurant prices"],
    [COL.PPP, "Local purchasing power"],
  ];
  const maxVal = Math.max(
    ...keys.map(([k]) => toNumber(row[k])),
    ...keys.map(([k]) => globalMeans[k] || 0),
    1
  );
  detailBars.innerHTML = keys
    .map(([key, label]) => {
      const v = toNumber(row[key]);
      const m = globalMeans[key] || 0;
      const pct = (v / maxVal) * 100;
      const meanPct = (m / maxVal) * 100;
      return `
      <div class="bar-row">
        <div class="bar-label"><span>${label}</span><span>${v.toFixed(1)} vs avg ${m.toFixed(1)}</span></div>
        <div class="bar-track">
          <div class="bar-fill-country" style="width:${pct}%"></div>
          <div class="bar-fill-mean" style="left:${meanPct}%"></div>
        </div>
      </div>`;
    })
    .join("");
  detailPanel.hidden = false;
  detailPanel.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function closeDetail() {
  detailPanel.hidden = true;
}

function wireMapEvents() {
  mapEl.on("plotly_hover", (data) => {
    const pt = data.points[0];
    if (!pt || !pt.location) {
      return;
    }
    const row = findRowByMapLocation(pt.location);
    if (row) {
      renderHoverSidebar(row, currentMetricId);
    }
  });
  mapEl.on("plotly_unhover", () => {
    clearHoverSidebar();
  });
  mapEl.on("plotly_click", (data) => {
    const pt = data.points[0];
    if (!pt || !pt.location) {
      return;
    }
    const row = findRowByMapLocation(pt.location);
    if (row) {
      openDetailForRow(row);
    }
  });
}

function setAudience(audience) {
  document.querySelectorAll(".audience-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.audience === audience);
  });
  if (audience === "student") {
    metricSelect.value = "rent";
  } else if (audience === "professional") {
    metricSelect.value = "col";
  } else if (audience === "remote") {
    metricSelect.value = "affordability";
  }
  metricSelect.dispatchEvent(new Event("change"));
}

function populateMetricSelect() {
  METRIC_OPTIONS.forEach((opt) => {
    const option = document.createElement("option");
    option.value = opt.id;
    option.textContent = opt.label;
    metricSelect.appendChild(option);
  });
  metricSelect.value = "col";
}

function main() {
  populateMetricSelect();

  fetch(DATA_PATH)
    .then((res) => {
      if (!res.ok) {
        throw new Error(`Could not load CSV (${res.status})`);
      }
      return res.text();
    })
    .then((text) => {
      const rows = parseCsv(text);
      cleanedRows = rows.filter(isRowComplete);
      globalMeans = computeGlobalMeans(cleanedRows);

      metricSelect.addEventListener("change", () => {
        currentMetricId = metricSelect.value;
        updateSubtitle(currentMetricId);
        updateRemoteCallout(currentMetricId);
        updateTop10(currentMetricId);
        renderMap(currentMetricId);
      });

      document.querySelectorAll(".audience-btn").forEach((btn) => {
        btn.addEventListener("click", () => setAudience(btn.dataset.audience));
      });

      detailClose.addEventListener("click", closeDetail);
      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && detailPanel && !detailPanel.hidden) {
          closeDetail();
        }
      });

      updateSubtitle(currentMetricId);
      updateRemoteCallout(currentMetricId);
      updateTop10(currentMetricId);
      renderMap(currentMetricId);
      wireMapEvents();
      const profBtn = document.querySelector('.audience-btn[data-audience="professional"]');
      if (profBtn) {
        profBtn.classList.add("active");
      }
    })
    .catch((err) => {
      hoverPlaceholder.textContent = err.message;
    });
}

main();
