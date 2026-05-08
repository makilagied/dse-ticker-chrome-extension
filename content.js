(() => {
  // Prevent double injection
  if (document.getElementById("dse-ticker-root")) return;

  const STORAGE_KEY = "dse_stock_data";
  const POSITION_KEY = "dse_ticker_position"; // 'top' | 'bottom' | 'both'
  const HIDDEN_KEY = "dse_ticker_hidden";
  const SPEED_KEY = "dse_ticker_speed"; // seconds for full scroll
  const PINNED_KEY = "dse_pinned_symbols";

  let tooltip = null;
  let originalBodyMarginTop = "";
  let originalBodyMarginBottom = "";
  let orderBookRequestToken = 0;

  function formatPrice(p) {
    return p != null ? p.toLocaleString("en-TZ") : "—";
  }

  function buildTickerHTML(stocks) {
    if (!stocks.length) {
      return `
        <span class="dse-stock-item dse-stock-placeholder">
          <span class="dse-stock-symbol">DSE</span>
          <span class="dse-stock-price">Loading prices...</span>
          <span class="dse-stock-change dse-flat">● waiting</span>
        </span>
        <span class="dse-stock-item dse-stock-placeholder">
          <span class="dse-stock-symbol">DSE</span>
          <span class="dse-stock-price">Loading prices...</span>
          <span class="dse-stock-change dse-flat">● waiting</span>
        </span>
      `;
    }

    // Double the list for seamless loop
    const items = [...stocks, ...stocks]
      .map(s => {
        const dir = s.change > 0 ? "up" : s.change < 0 ? "down" : "flat";
        const arrow = s.change > 0 ? "▲" : s.change < 0 ? "▼" : "●";
        const changeStr = s.change > 0 ? `+${s.change}` : `${s.change}`;
        return `
        <span class="dse-stock-item"
          data-symbol="${s.symbol}"
          data-company-id="${s.companyId ?? ""}"
          data-price="${s.price}"
          data-change="${s.change}"
          data-high="${s.high}"
          data-low="${s.low}"
          data-open="${s.openingPrice}"
          data-vol="${s.volume}">
          <span class="dse-stock-symbol">${s.symbol}</span>
          <span class="dse-stock-price">${formatPrice(s.price)}</span>
          <span class="dse-stock-change dse-${dir}">${arrow} ${changeStr}</span>
        </span>`;
      })
      .join("");
    return items;
  }

  function buildPinnedHTML(stocks, pinnedSymbols) {
    if (!Array.isArray(pinnedSymbols) || !pinnedSymbols.length) return "";
    const pinnedSet = new Set(pinnedSymbols.slice(0, 3));
    const pinned = stocks.filter(s => pinnedSet.has(s.symbol)).slice(0, 3);
    if (!pinned.length) return "";

    return pinned
      .map(s => {
        const dir = s.change > 0 ? "up" : s.change < 0 ? "down" : "flat";
        const arrow = s.change > 0 ? "▲" : s.change < 0 ? "▼" : "●";
        const changeStr = s.change > 0 ? `+${s.change}` : `${s.change}`;
        return `
          <span class="dse-pinned-item dse-stock-item"
            data-symbol="${s.symbol}"
            data-company-id="${s.companyId ?? ""}"
            data-price="${s.price}"
            data-change="${s.change}"
            data-high="${s.high}"
            data-low="${s.low}"
            data-open="${s.openingPrice}"
            data-vol="${s.volume}">
            <span class="dse-stock-symbol">${s.symbol}</span>
            <span class="dse-stock-price">${formatPrice(s.price)}</span>
            <span class="dse-stock-change dse-${dir}">${arrow} ${changeStr}</span>
          </span>`;
      })
      .join("");
  }

  function removeTicker() {
    const root = document.getElementById("dse-ticker-root");
    if (root) root.remove();
    if (tooltip) {
      tooltip.remove();
      tooltip = null;
    }
    if (document.body) {
      document.body.style.marginTop = originalBodyMarginTop;
      document.body.style.marginBottom = originalBodyMarginBottom;
    }
  }

  function renderOrderBook(content = "") {
    const container = document.getElementById("dse-tt-orderbook");
    if (container) container.innerHTML = content;
  }

  function buildOrderBookHTML(data) {
    const bestBid = data.bestBuyPrice > 0 ? formatPrice(data.bestBuyPrice) : "—";
    const bestAsk = data.bestSellPrice > 0 ? formatPrice(data.bestSellPrice) : "—";
    const rows = (data.orders || []).slice(0, 8);

    const rowsHtml = rows.length
      ? rows
          .map(
            row => `
              <div class="dse-ob-row">
                <span>${row.buyQuantity || 0}</span>
                <span>${row.buyPrice > 0 ? formatPrice(row.buyPrice) : "—"}</span>
                <span>${row.sellPrice > 0 ? formatPrice(row.sellPrice) : "—"}</span>
                <span>${row.sellQuantity || 0}</span>
              </div>`
          )
          .join("")
      : `<div class="dse-ob-empty">No orderbook rows</div>`;

    return `
      <div class="dse-ob-head">
        <span>Best Bid: ${bestBid}</span>
        <span>Best Ask: ${bestAsk}</span>
      </div>
      <div class="dse-ob-grid">
        <div class="dse-ob-row dse-ob-title">
          <span>Buy Qty</span><span>Buy</span><span>Sell</span><span>Sell Qty</span>
        </div>
        ${rowsHtml}
      </div>
    `;
  }

  async function loadOrderBook(companyId) {
    const token = ++orderBookRequestToken;
    renderOrderBook(`<div class="dse-ob-empty">Loading orderbook...</div>`);

    try {
      const response = await chrome.runtime.sendMessage({
        type: "FETCH_ORDERBOOK",
        companyId
      });

      if (token !== orderBookRequestToken) return;
      if (!response?.ok || !response.data) {
        renderOrderBook(`<div class="dse-ob-empty">Orderbook unavailable</div>`);
        return;
      }

      renderOrderBook(buildOrderBookHTML(response.data));
    } catch (_) {
      if (token === orderBookRequestToken) {
        renderOrderBook(`<div class="dse-ob-empty">Orderbook request failed</div>`);
      }
    }
  }

  function injectTicker(stocks, position = "bottom", speed = 60, pinnedSymbols = []) {
    removeTicker();

    const root = document.createElement("div");
    root.id = "dse-ticker-root";
    root.className = `dse-${position}`;

    root.innerHTML = `
      <div id="dse-ticker-bar">
        <div id="dse-ticker-label">
          <span class="dse-dot"></span>
          DSE LIVE
        </div>
        <div id="dse-ticker-pinned">
          ${buildPinnedHTML(stocks, pinnedSymbols)}
        </div>
        <div id="dse-ticker-scroll-wrap">
          <div id="dse-ticker-track" style="animation-duration:${speed}s">
            ${buildTickerHTML(stocks)}
          </div>
        </div>
        <div id="dse-ticker-close" title="Hide ticker">✕</div>
      </div>
    `;

    // Tooltip element
    tooltip = document.createElement("div");
    tooltip.className = "dse-tooltip";
    tooltip.innerHTML = `
      <span class="dse-tooltip-symbol" id="dse-tt-symbol"></span>
      <div class="dse-tooltip-row">
        <span class="dse-tooltip-label">Price</span>
        <span class="dse-tooltip-value" id="dse-tt-price"></span>
      </div>
      <div class="dse-tooltip-row">
        <span class="dse-tooltip-label">POP</span>
        <span class="dse-tooltip-value" id="dse-tt-pop"></span>
      </div>
      <div class="dse-tooltip-row">
        <span class="dse-tooltip-label">Change</span>
        <span class="dse-tooltip-value" id="dse-tt-change"></span>
      </div>
      <div class="dse-tooltip-row">
        <span class="dse-tooltip-label">Open</span>
        <span class="dse-tooltip-value" id="dse-tt-open"></span>
      </div>
      <div class="dse-tooltip-row">
        <span class="dse-tooltip-label">High</span>
        <span class="dse-tooltip-value" id="dse-tt-high"></span>
      </div>
      <div class="dse-tooltip-row">
        <span class="dse-tooltip-label">Low</span>
        <span class="dse-tooltip-value" id="dse-tt-low"></span>
      </div>
      <div class="dse-tooltip-row">
        <span class="dse-tooltip-label">Volume</span>
        <span class="dse-tooltip-value" id="dse-tt-vol"></span>
      </div>
      <div class="dse-orderbook-wrap">
        <div class="dse-orderbook-title">Orderbook</div>
        <div id="dse-tt-orderbook"></div>
      </div>
    `;
    document.body.appendChild(root);
    document.body.appendChild(tooltip);

    // Preserve existing layout margins before applying ticker offset
    originalBodyMarginTop = document.body.style.marginTop || "";
    originalBodyMarginBottom = document.body.style.marginBottom || "";

    // Push body content to keep ticker visible
    if (position === "top") {
      document.body.style.marginTop = "32px";
      document.body.style.marginBottom = originalBodyMarginBottom;
    } else {
      document.body.style.marginTop = originalBodyMarginTop;
      document.body.style.marginBottom = "32px";
    }

    // Pause on hover
    const track = root.querySelector("#dse-ticker-track");
    const wrap = root.querySelector("#dse-ticker-scroll-wrap");

    wrap.addEventListener("mouseenter", () => track.classList.add("dse-paused"));
    wrap.addEventListener("mouseleave", () => {
      track.classList.remove("dse-paused");
      tooltip.classList.remove("dse-visible");
    });

    // Tooltip on stock item hover
    root.addEventListener("mouseover", e => {
      const item = e.target.closest(".dse-stock-item");
      if (!item || item.classList.contains("dse-stock-placeholder")) return;
      document.getElementById("dse-tt-symbol").textContent = item.dataset.symbol;
      const currentPrice = formatPrice(parseFloat(item.dataset.price));
      document.getElementById("dse-tt-price").textContent = currentPrice;
      document.getElementById("dse-tt-pop").textContent = currentPrice;
      const chg = parseFloat(item.dataset.change);
      const chgEl = document.getElementById("dse-tt-change");
      chgEl.textContent = (chg > 0 ? "+" : "") + chg;
      chgEl.style.color = chg > 0 ? "#00ff9d" : chg < 0 ? "#ff4d6d" : "#8899aa";
      document.getElementById("dse-tt-open").textContent = formatPrice(parseFloat(item.dataset.open));
      document.getElementById("dse-tt-high").textContent = formatPrice(parseFloat(item.dataset.high));
      document.getElementById("dse-tt-low").textContent = formatPrice(parseFloat(item.dataset.low));
      document.getElementById("dse-tt-vol").textContent = parseInt(item.dataset.vol).toLocaleString();
      const companyId = Number(item.dataset.companyId);
      if (Number.isFinite(companyId) && companyId > 0) {
        loadOrderBook(companyId);
      } else {
        renderOrderBook(`<div class="dse-ob-empty">No company id for orderbook</div>`);
      }
      tooltip.classList.add("dse-visible");
    });

    root.addEventListener("mousemove", e => {
      const item = e.target.closest(".dse-stock-item");
      if (!item || item.classList.contains("dse-stock-placeholder")) {
        tooltip.classList.remove("dse-visible");
        return;
      }
      const ttH = tooltip.offsetHeight || 140;
      const ttW = tooltip.offsetWidth || 210;
      let top = e.clientY - ttH - 10;
      let left = e.clientX + 10;
      if (top < 4) top = e.clientY + 20;
      if (left + ttW > window.innerWidth - 8) left = e.clientX - ttW - 10;
      tooltip.style.top = top + "px";
      tooltip.style.left = left + "px";
    });

    // Close button
    root.querySelector("#dse-ticker-close").addEventListener("click", () => {
      removeTicker();
      chrome.storage.local.set({ [HIDDEN_KEY]: true });
    });
  }

  function updateTicker(stocks) {
    const track = document.getElementById("dse-ticker-track");
    if (!track) return;
    const duration = track.style.animationDuration;
    track.style.animationDuration = "0s";
    track.innerHTML = buildTickerHTML(stocks);
    // Re-trigger animation
    void track.offsetWidth;
    track.style.animationDuration = duration;
  }

  function loadAndRenderTicker() {
    chrome.storage.local.get(
      [STORAGE_KEY, HIDDEN_KEY, POSITION_KEY, SPEED_KEY, PINNED_KEY, "dse_last_updated"],
      result => {
        if (result[HIDDEN_KEY]) {
          removeTicker();
          return;
        }

        const stocks = result[STORAGE_KEY] || [];
        const position = result[POSITION_KEY] || "bottom";
        const speed = result[SPEED_KEY] || 60;
        const pinned = Array.isArray(result[PINNED_KEY]) ? result[PINNED_KEY] : [];

        if (stocks.length === 0) {
          injectTicker([], position, speed, pinned);
          chrome.runtime.sendMessage({ type: "FETCH_NOW" });
          return;
        }

        injectTicker(stocks, position, speed, pinned);
      }
    );
  }

  // Load settings and data then inject
  loadAndRenderTicker();

  // Listen for live updates from background
  chrome.runtime.onMessage.addListener(msg => {
    if (msg.type === "STOCKS_UPDATED" && msg.stocks) {
      const root = document.getElementById("dse-ticker-root");
      if (root) {
        updateTicker(msg.stocks);
      } else {
        // Re-inject if removed or first load
        chrome.storage.local.get([HIDDEN_KEY, POSITION_KEY, SPEED_KEY, PINNED_KEY], r => {
          if (!r[HIDDEN_KEY]) {
            injectTicker(
              msg.stocks,
              r[POSITION_KEY] || "bottom",
              r[SPEED_KEY] || 60,
              Array.isArray(r[PINNED_KEY]) ? r[PINNED_KEY] : []
            );
          }
        });
      }
    }

    if (msg.type === "SETTINGS_CHANGED") {
      loadAndRenderTicker();
    }

    if (msg.type === "FORCE_RENDER") {
      if (msg.hidden) {
        removeTicker();
      } else {
        injectTicker(msg.stocks || [], msg.position || "bottom", msg.speed || 60, msg.pinnedSymbols || []);
      }
    }
  });
})();
