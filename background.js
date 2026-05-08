const API_URL = "https://api.dse.co.tz/api/market-data?isBond=false";
const CACHE_KEY = "dse_stock_data";
const FETCH_INTERVAL_MINUTES = 5;
const ORDERBOOK_TTL_MS = FETCH_INTERVAL_MINUTES * 60 * 1000;
const orderbookCache = new Map();

function toNum(value) {
  return typeof value === "number" ? value : Number(value) || 0;
}

async function fetchStockData() {
  try {
    const response = await fetch(API_URL);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();

    if (!Array.isArray(data)) throw new Error("Response is not an array");

    const stocks = data.map(item => ({
      companyId: item.company?.id ?? null,
      symbol: item.company?.symbol || item.security?.symbol || "???",
      price: item.marketPrice,
      change: item.change,
      high: item.high,
      low: item.low,
      volume: item.volume,
      openingPrice: item.openingPrice,
    }));

    const now = new Date().toLocaleTimeString("en-TZ", { hour: "2-digit", minute: "2-digit" });
    await chrome.storage.local.set({ [CACHE_KEY]: stocks, dse_last_updated: now });

    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      try { await chrome.tabs.sendMessage(tab.id, { type: "STOCKS_UPDATED", stocks }); } catch (_) {}
    }

    return stocks;
  } catch (err) {
    console.error("[DSE Ticker] Fetch error:", err.message);
    return [];
  }
}

async function fetchOrderBook(companyId) {
  const id = Number(companyId);
  if (!Number.isFinite(id) || id <= 0) {
    throw new Error("Invalid company id");
  }

  const cached = orderbookCache.get(id);
  if (cached && Date.now() - cached.fetchedAt < ORDERBOOK_TTL_MS) {
    return cached.data;
  }

  const response = await fetch(`https://api.dse.co.tz/api/market-orders/companies/${id}`);
  if (!response.ok) throw new Error(`Orderbook HTTP ${response.status}`);
  const raw = await response.json();

  const normalized = {
    bestSellPrice: toNum(raw.bestSellPrice),
    bestBuyPrice: toNum(raw.bestBuyPrice),
    orders: Array.isArray(raw.orders)
      ? raw.orders.map(order => ({
          buyPrice: toNum(order.buyPrice),
          buyQuantity: toNum(order.buyQuantity),
          sellPrice: toNum(order.sellPrice),
          sellQuantity: toNum(order.sellQuantity)
        }))
      : []
  };

  orderbookCache.set(id, { fetchedAt: Date.now(), data: normalized });
  return normalized;
}

async function refreshAllApis() {
  const stocks = await fetchStockData();
  const companyIds = [...new Set(
    stocks
      .map(stock => Number(stock.companyId))
      .filter(id => Number.isFinite(id) && id > 0)
  )];

  if (!companyIds.length) return;

  await Promise.allSettled(companyIds.map(id => fetchOrderBook(id)));
}

chrome.runtime.onInstalled.addListener(() => {
  refreshAllApis();
  chrome.alarms.create("dse_refresh", { periodInMinutes: FETCH_INTERVAL_MINUTES });
});

chrome.runtime.onStartup.addListener(() => {
  refreshAllApis();
});

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === "dse_refresh") refreshAllApis();
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "FETCH_NOW") {
    refreshAllApis().then(() => sendResponse({ ok: true }));
    return true;
  }

  if (msg.type === "FETCH_ORDERBOOK") {
    fetchOrderBook(msg.companyId)
      .then(data => sendResponse({ ok: true, data }))
      .catch(err => sendResponse({ ok: false, error: err.message }));
    return true;
  }
});
