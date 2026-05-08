const API = "https://api.dse.co.tz/api/market-data?isBond=false";
const POSITION_KEY = "dse_ticker_position";
const HIDDEN_KEY = "dse_ticker_hidden";
const SPEED_KEY = "dse_ticker_speed";
const PINNED_KEY = "dse_pinned_symbols";
const MAX_PINNED = 3;

let latestMarketData = [];
let pinnedSymbols = [];

function renderStockList(data) {
  const list = document.getElementById("stock-list");
  list.innerHTML = data.map(item => {
    const sym = item.company?.symbol || "?";
    const price = item.marketPrice;
    const chg = item.change;
    const cls = chg > 0 ? "up" : chg < 0 ? "down" : "flat";
    const arrow = chg > 0 ? "▲" : chg < 0 ? "▼" : "●";
    const isPinned = pinnedSymbols.includes(sym);
    return `<div class="row">
      <span>${sym}</span>
      <span>${price != null ? price.toLocaleString() : "—"}</span>
      <span class="${cls}">${arrow} ${chg}</span>
      <button class="pin-btn ${isPinned ? "pinned" : ""}" data-symbol="${sym}">
        ${isPinned ? "Pinned" : "Pin"}
      </button>
    </div>`;
  }).join("");
}

async function loadPinnedSymbols() {
  const data = await chrome.storage.local.get([PINNED_KEY]);
  pinnedSymbols = Array.isArray(data[PINNED_KEY]) ? data[PINNED_KEY].slice(0, MAX_PINNED) : [];
}

async function doFetch() {
  document.getElementById("status").textContent = "Fetching...";
  document.getElementById("error").textContent = "";
  document.getElementById("stock-list").innerHTML = "";

  try {
    const res = await fetch(API);
    document.getElementById("status").textContent = "HTTP " + res.status;

    if (!res.ok) {
      const txt = await res.text();
      document.getElementById("error").textContent = "Error body: " + txt;
      return;
    }

    const data = await res.json();
    document.getElementById("status").textContent =
      "✓ " + data.length + " stocks · " + new Date().toLocaleTimeString();

    latestMarketData = data;
    renderStockList(data);

    chrome.storage.local.set({
      dse_stock_data: data.map(item => ({
        companyId: item.company?.id ?? null,
        symbol: item.company?.symbol,
        price: item.marketPrice,
        change: item.change,
        high: item.high,
        low: item.low,
        volume: item.volume,
        openingPrice: item.openingPrice
      })),
      dse_last_updated: new Date().toLocaleTimeString()
    });

  } catch (e) {
    document.getElementById("status").textContent = "FAILED";
    document.getElementById("error").textContent = e.message;
  }
}

async function applyTickerSettings({ hidden, position }) {
  await chrome.storage.local.set({
    [HIDDEN_KEY]: hidden,
    [POSITION_KEY]: position
  });

  const data = await chrome.storage.local.get(["dse_stock_data", SPEED_KEY, PINNED_KEY]);
  const stocks = data.dse_stock_data || [];
  const speed = data[SPEED_KEY] || 60;
  const pinned = Array.isArray(data[PINNED_KEY]) ? data[PINNED_KEY].slice(0, MAX_PINNED) : [];

  // First, force the currently active tab (the one user expects to see).
  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (activeTab?.id && activeTab.url && !activeTab.url.startsWith("chrome://")) {
    try {
      await chrome.scripting.insertCSS({
        target: { tabId: activeTab.id },
        files: ["ticker.css"]
      });
    } catch (_) {
      // CSS may already be present or restricted.
    }

    try {
      await chrome.scripting.executeScript({
        target: { tabId: activeTab.id },
        files: ["content.js"]
      });
    } catch (_) {
      // Script may already be present or restricted.
    }

    try {
      await chrome.tabs.sendMessage(activeTab.id, {
        type: "FORCE_RENDER",
        hidden,
        position,
        speed,
        stocks,
        pinnedSymbols: pinned
      });
    } catch (_) {
      // Ignore restricted tabs.
    }
  }

  // Then notify all other tabs that already have content script.
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (!tab.id || tab.id === activeTab?.id || !tab.url || tab.url.startsWith("chrome://")) continue;
    try {
      await chrome.tabs.sendMessage(tab.id, { type: "SETTINGS_CHANGED" });
    } catch (_) {
      // Ignore tabs without content script access.
    }
  }
}

async function togglePin(symbol) {
  const idx = pinnedSymbols.indexOf(symbol);
  if (idx >= 0) {
    pinnedSymbols.splice(idx, 1);
  } else {
    if (pinnedSymbols.length >= MAX_PINNED) {
      document.getElementById("error").textContent = `You can pin max ${MAX_PINNED} symbols.`;
      return;
    }
    pinnedSymbols.push(symbol);
  }

  document.getElementById("error").textContent = "";
  await chrome.storage.local.set({ [PINNED_KEY]: pinnedSymbols });
  renderStockList(latestMarketData);

  const current = await chrome.storage.local.get([POSITION_KEY, HIDDEN_KEY]);
  await applyTickerSettings({
    hidden: !!current[HIDDEN_KEY],
    position: current[POSITION_KEY] || "bottom"
  });
}

function setupControls() {
  const positionEl = document.getElementById("position");
  const showBtn = document.getElementById("show-btn");
  const hideBtn = document.getElementById("hide-btn");

  chrome.storage.local.get([POSITION_KEY, HIDDEN_KEY, SPEED_KEY], data => {
    positionEl.value = data[POSITION_KEY] || "bottom";
  });

  positionEl.addEventListener("change", () => {
    applyTickerSettings({ hidden: false, position: positionEl.value });
  });

  showBtn.addEventListener("click", () => {
    applyTickerSettings({ hidden: false, position: positionEl.value });
  });

  hideBtn.addEventListener("click", () => {
    applyTickerSettings({ hidden: true, position: positionEl.value });
  });

  document.getElementById("stock-list").addEventListener("click", event => {
    const btn = event.target.closest(".pin-btn");
    if (!btn) return;
    const symbol = btn.dataset.symbol;
    if (symbol) togglePin(symbol);
  });
}

document.getElementById("refresh-btn").addEventListener("click", doFetch);
loadPinnedSymbols().then(() => {
  setupControls();
  doFetch();
});
