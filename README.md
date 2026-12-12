# FxTra

A trading terminal with a simulated account, categorized markets, separate MT5 and Deriv Options tickets, and three bot workflows. The paper account starts with $10,000 in simulated funds; it does not need a broker login.

## Run locally

Requires Node.js 22.12+ and npm.

```sh
npm ci
npm run dev
npm test
npm run build
```

Browse markets from the sidebar or the instrument picker. Use **Signals** to inspect a setup, **Semi-auto** to review and approve an eligible entry, or **Bots** to configure and start an Auto session. **Portfolio** shows positions and history. Paper prices, fills, and payouts are illustrative, not historical backtests or broker quotes.

## Connect a demo account first

- **Deriv Options:** Choose **Connect Deriv → Options**. Use a Deriv app ID and a personal access token with the `trade` scope, then select an eligible Options account. The app requests an authenticated WebSocket URL via Deriv's OTP endpoint. The token is not persisted. The **Market data** connection is read-only. The connected account determines the instrument catalogue and contract availability. The ticket asks for contract-specific inputs such as stake, duration, barriers, selected tick, or multiplier, and Deriv validates the final proposal. Early sale is available only when Deriv permits it.
- **MT5 Standard:** On the Windows machine running the logged-in MT5 terminal, install the Python `MetaTrader5` package (`py -m pip install MetaTrader5`). Build FxTra there with `npm ci` and `npm run build`, then run `py bridge/mt5_server.py`. Open `http://127.0.0.1:8128` on that machine, select **Connect Deriv → MT5**, and enter the pairing key printed by the bridge. Use market, limit, or stop orders with lots and optional SL/TP; positions do not have Options-style expiry. The bridge is local-only and blocks real accounts by default. Do not expose it to the internet.

The hosted preview is for practice; it cannot reach the local Windows bridge. Regional, account, and instrument restrictions may change what can be traded. Live broker execution has not been verified against a connected account.

## Deriv OAuth 2.0

Register an OAuth application with Deriv and enable the `trade` scope. Register the exact redirect URL shown under **Connect Deriv → Options → OAuth 2.0** (`<app origin>/oauth/deriv/callback`). Open the app directly in a browser tab, enter the OAuth app ID, select **Sign in with Deriv**, and choose an Options account after returning. No client secret or manually copied token is needed. Real accounts still require explicit acknowledgment.

The authorization code uses PKCE and is exchanged by the Vite server; the browser keeps the resulting access token in memory during account selection. The exchange endpoint requires outbound HTTPS to `auth.deriv.com` from the server. Arena's restricted server egress may block that exchange. For end-to-end sign-in, run the app on a host with that access. `npm run dev` and `npm run preview` include the exchange endpoint; static-only hosting and the Windows MT5 bridge do not. The **Personal token** option remains available as a fallback.

## Strategy and guardrails

Scalping combines 9/21 EMA alignment and slope, a 50-period trend filter, RSI(14), and pullbacks. The SMC rules check for breaks of structure, liquidity sweeps, and fair value gaps. Both use closed candles. SMC here describes price patterns, not observed institutional activity, especially on synthetic indices. Signal strength measures rule agreement, not win probability.

Auto evaluates the selected instrument, not the whole catalogue. It caps planned risk per entry and enforces a session loss limit, trade count, and cooldown. It stops on a stale feed, disconnect, hidden tab, or after one hour. **Stop bot** blocks new entries; it does not close existing positions or undo orders already submitted. Stops can slip, and risk limits cannot guarantee a maximum realized loss. No strategy guarantees fast or consistent profit; paper execution tests do not establish profitability.

References: [Deriv developer index](https://developers.deriv.com/llms.txt), [MT5 Python order execution](https://www.mql5.com/en/docs/python_metatrader5/mt5ordersend_py), [EMA scalping overview](https://kenyaforexfirm.com/trading-strategies/scalping-ema-strategy/), [SMC overview](https://research.titanfx.com/technical-analysis/candlestick-chart/what-is-smart-money-concepts).
